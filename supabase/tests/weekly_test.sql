\set ON_ERROR_STOP on
grant all on all tables in schema public to anon, authenticated;
grant usage on all sequences in schema public to anon, authenticated;
create table if not exists auth.users (id uuid primary key, email text);

create or replace function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false), set_config('request.jwt.claim.role', 'authenticated', false),
         set_config('request.jwt.claims', jsonb_build_object('sub', u, 'email', substr(u, 1, 4) || '@example.com', 'is_anonymous', false)::text, false);
$$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok  %', label;
end $$;
create or replace function pg_temp.expect_error(q text, want text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAIL: expected error % from: %', want, q;
exception when others then
  if sqlerrm not like want || '%' then raise exception 'FAIL: expected % but got % (%)', want, sqlerrm, q; end if;
  raise notice 'ok  error %', want;
end $$;

-- fixed week: Mon Dec 7 to Mon Dec 14 (feedback, buyers, invoices)
insert into admins (user_id) values ('0000000a-0000-0000-0000-000000000000');
insert into profiles (user_id, handle, created_at) values
  ('0000000a-0000-0000-0000-000000000000', 'owner', '2026-12-08'), ('00000001-0000-0000-0000-000000000000', 'ann', '2026-12-08'),
  ('00000002-0000-0000-0000-000000000000', 'bob', '2026-12-09'), ('00000003-0000-0000-0000-000000000000', 'cat', '2026-12-01');
insert into feedback (user_id, handle, message, topic, created_at, done) values
  ('00000003-0000-0000-0000-000000000000', 'cat', 'Combined shipping between stores', 'Shipping', '2026-12-10', false),
  ('00000001-0000-0000-0000-000000000000', 'ann', 'Please add PayPal', 'Payments', '2026-12-02', false),
  ('00000002-0000-0000-0000-000000000000', 'bob', 'can you accept paypal payments?', 'Payments', '2026-12-09', false),
  ('00000003-0000-0000-0000-000000000000', 'cat', 'PayPal would be great', 'Something else', '2026-12-10', false),
  ('00000002-0000-0000-0000-000000000000', 'bob', 'Dark mode for the boards', 'Idea for the site', '2026-12-09', false),
  ('00000002-0000-0000-0000-000000000000', 'bob', 'dark mode!!', 'Idea for the site', '2026-12-10', false),
  ('00000002-0000-0000-0000-000000000000', 'bob', 'I want dark mode boards', 'Idea for the site', '2026-12-11', false),
  ('00000001-0000-0000-0000-000000000000', 'ann', 'shipping is slow', 'Shipping', '2026-12-11', false),
  ('00000001-0000-0000-0000-000000000000', 'ann', 'already handled paypal', '', '2026-12-11', true);
insert into invoices (user_id, cards_cents, total_cents, status, sent_at, paid_at) values
  ('00000001-0000-0000-0000-000000000000', 1000, 1500, 'paid', '2026-12-08', '2026-12-09'), ('00000002-0000-0000-0000-000000000000', 500, 500, 'sent', '2026-12-10', null),
  ('00000002-0000-0000-0000-000000000000', 900, 900, 'paid', '2026-12-02', '2026-12-08'), ('00000002-0000-0000-0000-000000000000', 900, 900, 'draft', null, null);
insert into site_visitors values ('2026-12-10', 12), ('2026-12-12', 9);
insert into page_views (site, day, views) values ('brickroomhq.com', '2026-12-09', 30), ('bialisboaphoto.com', '2026-12-10', 99);
create temp table r as select weekly_summary('2026-12-07 00:00-05', '2026-12-14 00:00-05')::jsonb j;
select pg_temp.check((select j->'feedback'->0->>'people' = '3' and j->'feedback'->0->>'message' = 'Please add PayPal' and j->'feedback'->0->>'topic' = 'Payments' and j->'feedback'->0->>'new_this_week' = '2' from r), 'the request most people made comes first, however they worded it');
select pg_temp.check((select count(*) from r, jsonb_array_elements(j->'feedback') f where f->>'message' = 'Dark mode for the boards' and f->>'people' = '1' and f->>'messages' = '3') = 1, 'one person asking three times counts as one person');
select pg_temp.check((select jsonb_array_length(j->'feedback') from r) = 4, 'different requests stay separate and Done ones are left out');
select pg_temp.check((select j->'week'->>'new_buyers' = '2' and j->'before'->>'new_buyers' = '1' from r), 'new buyers this week and the week before, without owners');
select pg_temp.check((select j->'week'->>'invoiced_cents' = '2000' and j->'week'->>'paid_cents' = '2400' and j->'before'->>'invoiced_cents' = '900' from r), 'invoiced and paid count sent and paid invoices by date, not drafts');
select pg_temp.check((select (select string_agg(coalesce(v->>'visitors', '-'), ',' order by v->>'day') from jsonb_array_elements(j->'visits') v) = '-,-,-,12,0,9,0' and j->'visits'->0->>'day' = '2026-12-07' and jsonb_array_length(j->'visits') = 7 from r), 'visitors for each day of the week, blank before counting began');
select pg_temp.check((select j->'visits'->1->>'home_views' is null and j->'visits'->2->>'home_views' = '30' and j->'visits'->3->>'home_views' = '0' from r), 'with this site''s home page views, not the other site''s');
create temp table q as select queue_weekly_report() a;
create temp table q2 as select queue_weekly_report() b;
select pg_temp.check((select a = b from q, q2) and (select count(*) from weekly_reports) = 1, 'a week is queued once');
select pg_temp.check((select to_at - from_at between interval '167 hours' and interval '169 hours' and to_at <= now() and extract(isodow from from_at at time zone 'America/New_York') = 1 from weekly_reports), 'it covers the last full Monday-to-Monday week');
update weekly_reports set sent_at = now();
select pg_temp.check(queue_weekly_report() is null, 'a week that was sent is not sent again');
set role authenticated; select pg_temp.as_user('00000001-0000-0000-0000-000000000000');
select count_visitor(); select count_visitor();
select pg_temp.expect_error($$select visits_by_day(now(), now())$$, 'permission denied');
select pg_temp.check((select count(*) from site_visitors) = 0, 'the visitor count is hidden from buyers');
select pg_temp.expect_error($$select weekly_summary(now(), now())$$, 'permission denied');
select pg_temp.expect_error($$select queue_weekly_report(true)$$, 'permission denied');
select pg_temp.check((select count(*) from weekly_reports) = 0 and (select count(*) from feedback) = 0, 'buyers cannot read reports or other people''s feedback');
select submit_feedback('  hello there  ', 'Payments');
select pg_temp.expect_error($$select submit_feedback('  ')$$, 'empty');
reset role;
select pg_temp.check((select topic || '|' || handle from feedback where message = 'hello there') = 'Payments|ann', 'feedback saves its topic and who sent it');
select pg_temp.check((select visitors from site_visitors where day = (now() at time zone 'America/New_York')::date) = 2, 'each new visitor adds one to today');
do $$ begin raise notice 'ALL WEEKLY TESTS PASSED'; end $$;
