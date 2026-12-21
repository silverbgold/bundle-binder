-- Seller registration link (/seller/?join): anyone can apply to run a store; the owner approves or declines.
-- Run after stores.sql.

create table if not exists seller_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique,
  name text not null default '', email text not null default '', store_name text not null default '', about text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  seller_id uuid references sellers(id) on delete set null,
  created_at timestamptz not null default now(), decided_at timestamptz
);
alter table seller_applications add column if not exists notified_at timestamptz;
alter table seller_applications enable row level security;

-- Which owner logins see and review applications, and which get the alert emails. Private: no API access at all;
-- change it only in the Supabase SQL editor, e.g.
--   update private_settings set applications_reviewers = array['<user id>', '<user id>']::uuid[], alert_users = array['<user id>']::uuid[] where id = 1;
-- (an empty reviewer list = every owner login; an empty alert list = every reviewer)
create table if not exists private_settings (id int primary key default 1 check (id = 1));
alter table private_settings add column if not exists applications_reviewers uuid[] not null default '{}';
alter table private_settings add column if not exists alert_users uuid[] not null default '{}';
insert into private_settings (id) values (1) on conflict (id) do nothing;
alter table private_settings enable row level security;   -- no policies: only the functions below read it
revoke all on table private_settings from anon, authenticated;
create or replace function can_review_apps() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() and coalesce((select cardinality(applications_reviewers) = 0 or auth.uid() = any(applications_reviewers) from private_settings where id = 1), true);
$$;

drop policy if exists "own or owner reads applications" on seller_applications;
create policy "own or owner reads applications" on seller_applications for select to authenticated using (user_id = auth.uid() or can_review_apps());
-- all writes go through the functions below

-- the signed-in person applies (or updates a pending / declined application)
drop function if exists apply_seller(text, text, text);
create or replace function apply_seller(p_name text, p_store_name text, p_about text default '')
returns json language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cl jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb); a seller_applications;
begin
  if me is null or coalesce((cl->>'is_anonymous')::boolean, false) then raise exception 'Create an account or sign in first.'; end if;
  if exists (select 1 from admins where user_id = me) then raise exception 'This account can already use the seller dashboard.'; end if;
  if coalesce(trim(p_store_name), '') = '' then raise exception 'Give your store a name.'; end if;
  select * into a from seller_applications where user_id = me;
  if found and a.status = 'approved' then return to_json(a); end if;
  insert into seller_applications (user_id, name, email, store_name, about)
  values (me, left(trim(coalesce(p_name, '')), 60), lower(coalesce(cl->>'email', '')), left(trim(p_store_name), 60), left(trim(coalesce(p_about, '')), 600))
  on conflict (user_id) do update set name = excluded.name, email = excluded.email, store_name = excluded.store_name, about = excluded.about,
    status = 'pending', created_at = case when seller_applications.status = 'declined' then now() else seller_applications.created_at end, decided_at = null
  returning * into a;
  return to_json(a);
end $$;

-- owner: approve (makes the store and the dashboard login) or decline
drop function if exists review_seller_application(uuid, boolean);
create or replace function review_seller_application(p_id uuid, p_approve boolean)
returns json language plpgsql security definer set search_path = public as $$
declare a seller_applications; sid uuid;
begin
  if not can_review_apps() then raise exception 'Only the owner can review applications.'; end if;
  select * into a from seller_applications where id = p_id for update;
  if not found then raise exception 'Application not found.'; end if;
  if a.status = 'approved' then return to_json(a); end if;
  if not p_approve then
    update seller_applications set status = 'declined', decided_at = now() where id = p_id returning * into a; return to_json(a);
  end if;
  if exists (select 1 from admins where user_id = a.user_id) then raise exception 'That account can already use the seller dashboard.'; end if;
  insert into sellers (name, slug) values (coalesce(nullif(a.store_name, ''), nullif(a.name, ''), 'New store'), make_store_slug(coalesce(nullif(a.store_name, ''), nullif(a.name, ''), 'New store')))
  returning id into sid;
  insert into admins (user_id, seller_id) values (a.user_id, sid);
  update seller_applications set status = 'approved', decided_at = now(), seller_id = sid where id = p_id returning * into a;
  return to_json(a);
end $$;

-- email the owner when someone applies (or re-applies after a decline): the database calls the
-- notify-seller-application edge function, which looks the application up itself and emails only once.
create or replace function seller_application_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or old.status is distinct from 'pending') and to_regproc('net.http_post') is not null then
    begin
      execute 'select net.http_post(url := $1, body := $2, headers := $3)'
        using 'https://emvggzohvtokuvwzizdr.supabase.co/functions/v1/notify-seller-application',
              jsonb_build_object('id', new.id), '{"Content-Type": "application/json"}'::jsonb;
    exception when others then null;   -- an alert must never stop someone applying
    end;
  end if;
  return new;
end $$;
drop trigger if exists seller_application_alert on seller_applications;
create trigger seller_application_alert after insert or update of status on seller_applications for each row execute function seller_application_alert();

revoke all on table seller_applications from anon, authenticated;
grant select on table seller_applications to authenticated;
revoke all on function public.apply_seller(text, text, text), public.review_seller_application(uuid, boolean), public.can_review_apps() from public, anon;
grant execute on function public.apply_seller(text, text, text), public.review_seller_application(uuid, boolean), public.can_review_apps() to authenticated;
revoke all on function public.seller_application_alert() from public, anon, authenticated;   -- trigger-only
