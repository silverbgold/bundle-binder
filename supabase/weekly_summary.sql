-- Weekly summary email: the week's numbers next to the week before, plus open feedback grouped by request
-- (most people first). Also gives feedback a topic. Run after seller_applications.sql (it uses private_settings.alert_users) and page_views.sql.

alter table feedback add column if not exists topic text not null default '';

create or replace function submit_feedback(p_message text, p_topic text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce((jwt_claims()->>'is_anonymous')::boolean, false) then raise exception 'account_required'; end if;
  if coalesce(trim(p_message), '') = '' then raise exception 'empty'; end if;
  insert into feedback (user_id, handle, message, topic)
  values (auth.uid(), coalesce((select handle from profiles where user_id = auth.uid()), ''), left(trim(p_message), 4000), left(coalesce(p_topic, ''), 40));
end $$;

-- the words that say what a message is about (stemmed, without filler), so "Please add PayPal" matches "can you take paypal?"
create or replace function feedback_words(p_text text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(w), '{}') from unnest(tsvector_to_array(to_tsvector('pg_catalog.english', coalesce(p_text, '')))) w
  where w not in ('pleas','add','want','need','like','would','could','can','get','make','site','websit','app','page','realli','love','great','good','nice','thank','hi','hey','also','much','way','see','let','us','use','take','accept','wish','hope','option','allow','abl','think','one','know','im','id','ive','dont');
$$;

-- open feedback (last 90 days), grouped by request; counts people, not messages. Mark one Done in the dashboard to drop it.
create or replace function feedback_groups(p_from timestamptz, p_to timestamptz) returns json
language plpgsql stable security definer set search_path = public as $$
declare f record; g jsonb := '[]'::jsonb; w text[]; i int; best int; score numeric; top numeric; m jsonb; mw text[]; shared int; small int;
begin
  for f in select * from feedback where not done and created_at < p_to and created_at > p_to - interval '90 days' order by created_at, id limit 1000 loop
    w := feedback_words(f.message); best := null; top := 0;
    for i in 0 .. jsonb_array_length(g) - 1 loop
      for m in select * from jsonb_array_elements(g->i->'msgs') loop
        mw := array(select jsonb_array_elements_text(m->'words'));
        shared := (select count(*) from unnest(w) x where x = any(mw)); small := least(cardinality(w), cardinality(mw));
        if lower(trim(m->>'message')) = lower(trim(f.message)) then score := 2;
        elsif small > 0 and shared >= least(2, small) then score := shared::numeric / small;
        else score := 0; end if;
        if score >= 0.5 and score > top then top := score; best := i; end if;
      end loop;
    end loop;
    m := jsonb_build_object('message', f.message, 'handle', f.handle, 'who', coalesce(f.user_id::text, f.id::text), 'topic', f.topic, 'at', f.created_at, 'words', to_jsonb(w));
    if best is null then g := g || jsonb_build_array(jsonb_build_object('msgs', jsonb_build_array(m)));
    else g := jsonb_set(g, array[best::text, 'msgs'], (g->best->'msgs') || jsonb_build_array(m)); end if;
  end loop;
  return coalesce((select json_agg(x order by x.people desc, x.new_this_week desc, x.latest desc) from (
    select (select count(distinct y->>'who') from jsonb_array_elements(e->'msgs') y)::int as people,
           jsonb_array_length(e->'msgs') as messages,
           (select count(*) from jsonb_array_elements(e->'msgs') y where (y->>'at')::timestamptz >= p_from)::int as new_this_week,
           (select max((y->>'at')::timestamptz) from jsonb_array_elements(e->'msgs') y) as latest,
           coalesce((select y->>'topic' from jsonb_array_elements(e->'msgs') y where y->>'topic' <> '' group by 1 order by count(*) desc, 1 limit 1), '') as topic,
           e->'msgs'->0->>'message' as message,
           (select jsonb_agg(distinct y->>'handle') from jsonb_array_elements(e->'msgs') y where y->>'handle' <> '') as handles
      from jsonb_array_elements(g) e) x), '[]'::json);
end $$;

create or replace function week_kpis(p_from timestamptz, p_to timestamptz) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'new_buyers', (select count(*) from profiles p where created_at >= p_from and created_at < p_to and not exists (select 1 from admins a where a.user_id = p.user_id)),
    'active_buyers', (select count(distinct user_id) from claims where confirmed_at >= p_from and confirmed_at < p_to and status <> 'cancelled'),
    'claims', (select count(*) from claims where confirmed_at >= p_from and confirmed_at < p_to and status <> 'cancelled'),
    'sales_closed', (select count(*) from sales where published and closes_at >= p_from and closes_at < p_to),
    'cards_sold', (select count(*) from sale_cards where status in ('won', 'archive_sold') and sold_at >= p_from and sold_at < p_to),
    'invoices', (select count(*) from invoices where status in ('sent', 'paid') and sent_at >= p_from and sent_at < p_to),
    'invoiced_cents', (select coalesce(sum(total_cents), 0) from invoices where status in ('sent', 'paid') and sent_at >= p_from and sent_at < p_to),
    'paid_cents', (select coalesce(sum(total_cents), 0) from invoices where status = 'paid' and paid_at >= p_from and paid_at < p_to),
    'fee_cents', (select coalesce(sum(fee_cents), 0) from invoices where status in ('sent', 'paid') and sent_at >= p_from and sent_at < p_to),
    'applications', (select count(*) from seller_applications where created_at >= p_from and created_at < p_to),
    'feedback', (select count(*) from feedback where created_at >= p_from and created_at < p_to));
$$;

create or replace function weekly_summary(p_from timestamptz, p_to timestamptz) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('from', p_from, 'to', p_to,
    'week', week_kpis(p_from, p_to), 'before', week_kpis(p_from - (p_to - p_from), p_from),
    'now', json_build_object(
      'buyers', (select count(*) from profiles p where not exists (select 1 from admins a where a.user_id = p.user_id)),
      'stores', (select count(*) from sellers where active),
      'pending_applications', (select count(*) from seller_applications where status = 'pending'),
      'unpaid_cents', (select coalesce(sum(total_cents), 0) from invoices where status = 'sent'),
      'unpaid', (select count(*) from invoices where status = 'sent'),
      'overdue', (select count(*) from invoices where status = 'sent' and due_at < now())),
    'stores', coalesce((select json_agg(x order by x.invoiced_cents desc) from (
      select coalesce(s.name, nullif((select house_name from settings where id = 1), ''), (select brick_name from settings where id = 1)) as name,
             count(*)::int as invoices, sum(i.total_cents)::int as invoiced_cents
        from invoices i left join sellers s on s.id = i.seller_id
       where i.status in ('sent', 'paid') and i.sent_at >= p_from and i.sent_at < p_to group by s.id, s.name order by 3 desc limit 10) x), '[]'::json),
    'upcoming', coalesce((select json_agg(json_build_object('name', name, 'opens_at', opens_at, 'closes_at', closes_at) order by opens_at)
      from sales where published and closes_at > now() and opens_at < now() + interval '7 days'), '[]'::json),
    'visits', visits_by_day(p_from, p_to), 'visits_before', visits_by_day(p_from - (p_to - p_from), p_from),
    'feedback', feedback_groups(p_from, p_to));
$$;

-- one row per email. The edge function takes a row's id and sends it at most once.
create table if not exists weekly_reports (
  id uuid primary key default gen_random_uuid(), from_at timestamptz not null, to_at timestamptz not null,
  preview boolean not null default false, created_at timestamptz not null default now(), sent_at timestamptz
);
create unique index if not exists weekly_reports_week on weekly_reports (from_at) where not preview;
alter table weekly_reports enable row level security;   -- no policies: server only
revoke all on table weekly_reports from anon, authenticated;

-- last full week, Monday to Monday Eastern time. queue_weekly_report(true) sends a preview of the last 7 days (SQL editor).
create or replace function queue_weekly_report(p_preview boolean default false) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare t timestamptz := date_trunc('week', now() at time zone 'America/New_York') at time zone 'America/New_York'; f timestamptz; rid uuid;
begin
  if p_preview then
    insert into weekly_reports (from_at, to_at, preview) values (now() - interval '7 days', now(), true) returning id into rid;
  else
    f := (date_trunc('week', now() at time zone 'America/New_York') - interval '7 days') at time zone 'America/New_York';
    insert into weekly_reports (from_at, to_at) values (f, t) on conflict do nothing;
    select id into rid from weekly_reports where from_at = f and not preview and sent_at is null;
  end if;
  if rid is not null and to_regproc('net.http_post') is not null then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 20000)'
      using 'https://emvggzohvtokuvwzizdr.supabase.co/functions/v1/weekly-summary', jsonb_build_object('id', rid), '{"Content-Type": "application/json"}'::jsonb;
  end if;
  return rid;
end $$;

revoke all on function submit_feedback(text, text) from public, anon;
grant execute on function submit_feedback(text, text) to authenticated;
revoke all on function feedback_words(text), feedback_groups(timestamptz, timestamptz), week_kpis(timestamptz, timestamptz),
  weekly_summary(timestamptz, timestamptz), queue_weekly_report(boolean) from public, anon, authenticated;
grant execute on function weekly_summary(timestamptz, timestamptz) to service_role;

-- Mondays 13:00 UTC (8am Eastern in winter, 9am in summer); the later runs only retry a week that didn't send
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'weekly-summary';
  perform cron.schedule('weekly-summary', '0 13-16 * * 1', 'select public.queue_weekly_report()');
exception when others then raise notice 'pg_cron not available: the weekly summary is not scheduled';
end $$;
