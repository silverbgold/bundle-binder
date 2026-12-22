-- Atlas: the public /ask command in Discord. Run after discord.sql.
-- The discord-ask edge function reads only ask_facts() (public shop settings and published sales): no buyers, orders, claims or payments.
create table if not exists ask_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  model text not null default '',               -- the Claude model that answers; /ask stays off while empty
  per_user_10min int not null default 5, per_user_day int not null default 20,
  per_day int not null default 200,             -- everyone together: the ceiling on what a day can cost
  extra text not null default '',               -- anything else Atlas should know, in plain words
  app_id text not null default '', public_key text not null default '',   -- filled in by setup; neither is secret
  setup_requested boolean not null default false, setup_note text not null default ''
);
insert into ask_settings (id) values (1) on conflict (id) do nothing;
-- one row per question, for the limits only: the question itself is not kept
create table if not exists ask_uses (id bigint generated always as identity primary key, discord_user text not null, at timestamptz not null default now());
create index if not exists ask_uses_at on ask_uses (at);
create index if not exists ask_uses_user on ask_uses (discord_user, at);
alter table ask_settings enable row level security; alter table ask_uses enable row level security;   -- no policies: server only
revoke all on table ask_settings, ask_uses from anon, authenticated;

-- counts the question and says whether to answer: ok, off, slow (too many just now), user_day, or full (everyone's limit)
create or replace function ask_allow(p_user text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare s ask_settings; begin
  perform pg_advisory_xact_lock(hashtext('ask_allow'));
  select * into s from ask_settings where id = 1;
  if not s.enabled or s.model = '' then return 'off'; end if;
  delete from ask_uses where at < now() - interval '6 days';
  if (select count(*) from ask_uses where discord_user = p_user and at > now() - interval '10 minutes') >= s.per_user_10min then return 'slow'; end if;
  if (select count(*) from ask_uses where discord_user = p_user and at > now() - interval '1 day') >= s.per_user_day then return 'user_day'; end if;
  if (select count(*) from ask_uses where at > now() - interval '1 day') >= s.per_day then return 'full'; end if;
  insert into ask_uses (discord_user) values (p_user);
  return 'ok';
end $$;

-- everything Atlas may know that changes: public settings, and published sales that are open or coming up
create or replace function ask_facts() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'now', to_char(now() at time zone 'America/New_York', 'Dy, Mon FMDD, YYYY, FMHH12:MI AM') || ' ET',
    'deposit', g.deposit_cents, 'free_ship', g.free_ship_cents, 'pay_days', g.pay_window_days, 'vip_limit', g.vip_limit_cents,
    'vip_after', g.vip_after_paid, 'fee_pct', g.platform_fee_pct, 'faq', g.brick_faq, 'extra', a.extra,
    'sales', coalesce((select json_agg(json_build_object('name', left(s.name, 80), 'store', left(coalesce(sl.name, 'Brick Room'), 60), 'state', sale_state(s),
        'opens', to_char(s.opens_at at time zone 'America/New_York', 'Dy, Mon FMDD, FMHH12:MI AM') || ' ET',
        'closes', to_char(s.closes_at at time zone 'America/New_York', 'Dy, Mon FMDD, FMHH12:MI AM') || ' ET',
        'cards', (select count(*) from sale_cards c where c.sale_id = s.id), 'format', s.format,
        'full', s.price_full_cents, 'a', s.price_a_cents, 'b', s.price_b_cents, 'c', s.price_c_cents, 'd', s.price_d_cents) order by s.opens_at)
      from (select * from sales x where x.published and x.removed_at is null and sale_state(x) in ('open', 'upcoming') order by x.opens_at limit 10) s
      left join sellers sl on sl.id = s.seller_id where coalesce(sl.active, true)), '[]'::json))
  from settings g, ask_settings a where g.id = 1 and a.id = 1;
$$;

-- setup runs only when an owner asked for it, once per ask
create or replace function ask_setup_take() returns boolean
language sql volatile security definer set search_path = public as $$
  with u as (update ask_settings set setup_requested = false where id = 1 and setup_requested returning 1) select exists (select 1 from u);
$$;
revoke all on function ask_allow(text), ask_facts(), ask_setup_take() from public, anon, authenticated;
grant execute on function ask_allow(text), ask_facts(), ask_setup_take() to service_role;
grant select, update on ask_settings to service_role;

-- old rows go even if nobody asks anything
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'ask-cleanup';
  perform cron.schedule('ask-cleanup', '20 9 * * *', $c$delete from public.ask_uses where at < now() - interval '6 days'$c$);
exception when others then raise notice 'pg_cron not available: old rows are deleted when the next question is asked';
end $$;
