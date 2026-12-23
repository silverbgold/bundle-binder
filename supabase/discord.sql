-- Discord posts: drops for everyone, alerts for the owners. Run after weekly_summary.sql.
-- queue_discord() runs every minute, notes what's new once, and calls the discord-post edge function,
-- which does nothing until its webhook secrets are saved. Anything not posted within 30 minutes is dropped, so nothing arrives late in a burst.
create table if not exists discord_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('scheduled', 'opened', 'last_call', 'application', 'feedback', 'weekly', 'notice', 'test_drops', 'test_owner')),
  ref uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(), sent_at timestamptz,
  preview boolean not null default false   -- a sample, sent to the owners' channel whatever the sale's state
);
alter table discord_posts add column if not exists preview boolean not null default false;
-- a one-off message for the public channel: insert into discord_posts (kind, body) values ('notice', '{"title": "…", "text": "…", "button": "…"}')
alter table discord_posts add column if not exists body jsonb;
alter table discord_posts drop constraint if exists discord_posts_kind_check;
alter table discord_posts add constraint discord_posts_kind_check check (kind in ('scheduled', 'opened', 'last_call', 'application', 'feedback', 'weekly', 'notice', 'test_drops', 'test_owner'));
alter table discord_posts drop constraint if exists discord_posts_kind_ref_key;
create unique index if not exists discord_posts_once on discord_posts (kind, ref) where not preview;
alter table discord_posts enable row level security;   -- no policies: server only
revoke all on table discord_posts from anon, authenticated;

-- what's waiting, with everything the message needs. A newly scheduled sale waits 5 minutes, in case it was published by mistake.
create or replace function discord_pending() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'preview', d.preview, 'data', case
      when d.kind in ('scheduled', 'opened', 'last_call') then (
        select json_build_object('name', s.name, 'store', sl.name, 'opens_at', s.opens_at, 'closes_at', s.closes_at, 'format', s.format,
                 'full', s.price_full_cents, 'a', s.price_a_cents, 'b', s.price_b_cents, 'c', s.price_c_cents, 'd', s.price_d_cents,
                 'photos', case when d.kind <> 'scheduled' then (select json_agg(x.p order by x.n) from (select split_part(c.front_path, '#', 1) as p, min(c.num) as n from sale_cards c where c.sale_id = s.id and c.front_path <> '' group by 1 order by 2 limit 4) x) end,
                 'cards', (select count(*) from sale_cards c where c.sale_id = s.id),
                 'left', (select count(*) from sale_cards c where c.sale_id = s.id and c.status = 'open' and not exists (select 1 from claims k where k.card_id = c.id and k.status = 'active')))
          from sales s left join sellers sl on sl.id = s.seller_id where s.id = d.ref)
      when d.kind = 'application' then (select json_build_object('name', a.name, 'store', a.store_name) from seller_applications a where a.id = d.ref)
      when d.kind = 'feedback' then (select json_build_object('handle', f.handle, 'topic', f.topic, 'message', f.message) from feedback f where f.id = d.ref)
      when d.kind = 'notice' then d.body::json
      when d.kind = 'weekly' then (select weekly_summary(w.from_at, w.to_at) from weekly_reports w where w.id = d.ref)
    end) order by d.created_at), '[]'::json)
  from (select * from discord_posts d where d.sent_at is null and d.created_at > now() - interval '30 minutes'
     and case when d.preview then true else case d.kind
       when 'scheduled' then d.created_at <= now() - interval '5 minutes' and exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'upcoming')
       when 'opened' then exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'open')
       when 'last_call' then exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'open')
       when 'application' then exists (select 1 from seller_applications a where a.id = d.ref and a.status = 'pending')
       when 'feedback' then exists (select 1 from feedback f where f.id = d.ref)
       when 'weekly' then exists (select 1 from weekly_reports w where w.id = d.ref)
       else true end end
     order by d.created_at limit 10) d;
$$;

create or replace function queue_discord() returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  insert into discord_posts (kind, ref)
    select 'scheduled', s.id from sales s where s.removed_at is null and sale_state(s) = 'upcoming' and s.opens_at > now() + interval '15 minutes' and exists (select 1 from sale_cards c where c.sale_id = s.id)
    union all select 'opened', s.id from sales s where s.removed_at is null and sale_state(s) = 'open' and s.opens_at > now() - interval '30 minutes' and exists (select 1 from sale_cards c where c.sale_id = s.id)
    union all select 'last_call', s.id from sales s where s.removed_at is null and sale_state(s) = 'open' and s.closes_at < now() + interval '1 hour' and s.closes_at - s.opens_at > interval '2 hours'
    union all select 'application', a.id from seller_applications a where a.status = 'pending' and a.created_at > now() - interval '30 minutes'
    union all select 'feedback', f.id from feedback f where f.created_at > now() - interval '30 minutes'
    union all select 'weekly', w.id from weekly_reports w where not w.preview and w.sent_at > now() - interval '30 minutes'
  on conflict (kind, ref) where not preview do nothing;
  if json_array_length(discord_pending()) > 0 and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 20000)'
      using 'https://emvggzohvtokuvwzizdr.supabase.co/functions/v1/discord-post', '{}'::jsonb, '{"Content-Type": "application/json"}'::jsonb;
  end if;
end $$;
revoke all on function discord_pending(), queue_discord() from public, anon, authenticated;
grant execute on function discord_pending() to service_role;

-- sales already scheduled when this is first run were not published with Discord in mind: no "new drop" post for them
insert into discord_posts (kind, ref, sent_at) select 'scheduled', id, now() from sales on conflict (kind, ref) where not preview do nothing;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'discord-posts';
  perform cron.schedule('discord-posts', '* * * * *', 'select public.queue_discord()');
exception when others then raise notice 'pg_cron not available: Discord posts are not scheduled';
end $$;
