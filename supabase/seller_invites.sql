-- Bundle Binder · seller logins by invite link
-- A seller makes a one-time link in Settings → Seller logins and sends it to the new seller.
-- The new seller opens it, creates an account (or signs in), and becomes a seller.
-- No service key needed: the link's code is the secret. Run after schema.sql.

create table if not exists public.seller_invites (
  code       text primary key,
  name       text not null default '',          -- who it's for (a note for the sellers)
  email      text not null default '',          -- optional: only this email can use it
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_by    uuid,
  used_at    timestamptz
);
alter table public.seller_invites enable row level security;
drop policy if exists seller_invites_admin on public.seller_invites;
create policy seller_invites_admin on public.seller_invites for select using (public.is_admin());

create or replace function public.create_seller_invite(p_name text default '', p_email text default '')
returns text language plpgsql security definer set search_path = public as $$
declare c text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not is_admin() then raise exception 'Only sellers can invite sellers.'; end if;
  insert into seller_invites (code, name, email, created_by) values (c, left(trim(coalesce(p_name, '')), 80), lower(trim(coalesce(p_email, ''))), auth.uid());
  return c;
end $$;

create or replace function public.cancel_seller_invite(p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only sellers can do this.'; end if;
  delete from seller_invites where code = p_code and used_at is null;
end $$;

-- the signed-in person uses an invite code and becomes a seller
create or replace function public.claim_seller_invite(p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cl jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); inv seller_invites;
begin
  if me is null or coalesce((cl->>'is_anonymous')::boolean, false) then raise exception 'Create an account or sign in first.'; end if;
  select * into inv from seller_invites where code = p_code for update;
  if not found or inv.used_at is not null or inv.expires_at < now() then
    if exists (select 1 from admins where user_id = me) then return true; end if;
    raise exception 'This invite link has already been used or has expired. Ask for a new one.';
  end if;
  if inv.email <> '' and inv.email <> lower(coalesce(cl->>'email', '')) then
    raise exception 'This invite is for %. Sign in with that email.', inv.email;
  end if;
  insert into admins (user_id) values (me) on conflict do nothing;
  update seller_invites set used_by = me, used_at = now() where code = p_code;
  return true;
end $$;

-- everyone who can sign in to the seller dashboard, and the open invites
create or replace function public.seller_logins()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only sellers can see this.'; end if;
  return json_build_object(
    'sellers', coalesce((select json_agg(json_build_object('user_id', a.user_id, 'email', u.email, 'me', a.user_id = auth.uid(),
                 'name', (select i.name from seller_invites i where i.used_by = a.user_id order by i.used_at desc limit 1)) order by u.email nulls last)
               from admins a left join auth.users u on u.id = a.user_id), '[]'::json),
    'invites', coalesce((select json_agg(json_build_object('code', i.code, 'name', i.name, 'email', i.email, 'created_at', i.created_at, 'expires_at', i.expires_at) order by i.created_at desc)
               from seller_invites i where i.used_at is null and i.expires_at > now()), '[]'::json));
end $$;

create or replace function public.remove_seller(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only sellers can do this.'; end if;
  if p_user = auth.uid() then raise exception 'You can’t remove yourself.'; end if;
  if (select count(*) from admins) <= 1 then raise exception 'Keep at least one seller.'; end if;
  delete from admins where user_id = p_user;
end $$;

revoke all on function public.create_seller_invite(text, text), public.cancel_seller_invite(text), public.claim_seller_invite(text), public.seller_logins(), public.remove_seller(uuid) from public, anon;
grant execute on function public.create_seller_invite(text, text), public.cancel_seller_invite(text), public.claim_seller_invite(text), public.seller_logins(), public.remove_seller(uuid) to authenticated;
