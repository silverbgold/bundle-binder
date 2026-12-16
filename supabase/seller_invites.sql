-- Bundle Binder · seller logins by invite link
-- A seller makes a one-time link in Settings → Seller logins and sends it to the new seller.
-- The new seller opens it, creates an account (or signs in), and becomes a seller.
-- An invite is either for a full owner login or for a login that runs one store (kind = 'store').
-- No service key needed: the link's code is the secret. Run after schema.sql and brick.sql.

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
alter table public.seller_invites add column if not exists kind text not null default 'owner';
alter table public.seller_invites add column if not exists seller_id uuid references public.sellers(id) on delete cascade;
alter table public.seller_invites add column if not exists store_name text not null default '';


drop function if exists create_seller_invite(text, text);
create or replace function create_seller_invite(p_name text default '', p_email text default '', p_kind text default 'owner', p_seller uuid default null, p_store_name text default '')
returns text language plpgsql security definer set search_path = public as $$
declare c text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not is_admin() then raise exception 'Only the owner can invite sellers.'; end if;
  if p_kind not in ('owner', 'store') then raise exception 'bad_kind'; end if;
  insert into seller_invites (code, name, email, created_by, kind, seller_id, store_name)
  values (c, left(trim(coalesce(p_name, '')), 80), lower(trim(coalesce(p_email, ''))), auth.uid(), p_kind,
          case when p_kind = 'store' then p_seller end, case when p_kind = 'store' then left(trim(coalesce(p_store_name, '')), 60) else '' end);
  return c;
end $$;

create or replace function claim_seller_invite(p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cl jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); inv seller_invites; sid uuid; nm text;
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
  if exists (select 1 from admins where user_id = me) then raise exception 'This account can already use the seller dashboard.'; end if;
  if inv.kind = 'store' then
    sid := inv.seller_id;
    if sid is null then
      nm := coalesce(nullif(inv.store_name, ''), nullif(inv.name, ''), 'New store');
      insert into sellers (name, slug) values (nm, make_store_slug(nm)) returning id into sid;
    end if;
  end if;
  insert into admins (user_id, seller_id) values (me, sid);
  update seller_invites set used_by = me, used_at = now(), seller_id = coalesce(sid, seller_id) where code = p_code;
  return true;
end $$;

drop function if exists seller_logins();
create or replace function seller_logins()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can see this.'; end if;
  return json_build_object(
    'sellers', coalesce((select json_agg(json_build_object('user_id', a.user_id, 'email', u.email, 'me', a.user_id = auth.uid(), 'owner', a.seller_id is null,
                 'store', s.name, 'seller_id', a.seller_id,
                 'name', (select i.name from seller_invites i where i.used_by = a.user_id order by i.used_at desc limit 1)) order by a.seller_id is not null, s.name, u.email nulls last)
               from admins a left join auth.users u on u.id = a.user_id left join sellers s on s.id = a.seller_id), '[]'::json),
    'invites', coalesce((select json_agg(json_build_object('code', i.code, 'name', i.name, 'email', i.email, 'kind', i.kind,
                 'store', coalesce(s.name, nullif(i.store_name, '')), 'created_at', i.created_at, 'expires_at', i.expires_at) order by i.created_at desc)
               from seller_invites i left join sellers s on s.id = i.seller_id where i.used_at is null and i.expires_at > now()), '[]'::json));
end $$;

create or replace function remove_seller(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  if p_user = auth.uid() then raise exception 'You can’t remove yourself.'; end if;
  if (select seller_id from admins where user_id = p_user) is null and (select count(*) from admins where seller_id is null) <= 1 then raise exception 'Keep at least one owner.'; end if;
  delete from admins where user_id = p_user;
end $$;

create or replace function public.cancel_seller_invite(p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the owner can do this.'; end if;
  delete from seller_invites where code = p_code and used_at is null;
end $$;

revoke all on function public.create_seller_invite(text, text, text, uuid, text), public.cancel_seller_invite(text), public.claim_seller_invite(text), public.seller_logins(), public.remove_seller(uuid) from public, anon;
grant execute on function public.create_seller_invite(text, text, text, uuid, text), public.cancel_seller_invite(text), public.claim_seller_invite(text), public.seller_logins(), public.remove_seller(uuid) to authenticated;
