create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok   %', msg; end $$;
select pg_temp.check(ask_allow('u1') = 'off', 'no answers until a model is chosen');
update ask_settings set model = 'test-model', per_user_10min = 2, per_user_day = 3, per_day = 5;
select pg_temp.check(ask_allow('u1') = 'ok', 'first question');
select pg_temp.check(ask_allow('u1') = 'ok', 'second question');
select pg_temp.check(ask_allow('u1') = 'slow', 'a third in ten minutes waits');
select pg_temp.check((select count(*) from ask_uses) = 2, 'refused questions are not counted');
update ask_uses set at = now() - interval '1 hour';
select pg_temp.check(ask_allow('u1') = 'ok', 'later it answers again');
update ask_uses set at = now() - interval '1 hour';
select pg_temp.check(ask_allow('u1') = 'user_day', 'one person has a daily limit');
select pg_temp.check(ask_allow('u2') = 'ok', 'others can still ask');
select pg_temp.check(ask_allow('u3') = 'ok', 'up to the shared limit');
select pg_temp.check(ask_allow('u4') = 'full', 'everyone together has a daily limit');
update ask_uses set at = now() - interval '8 days';
select pg_temp.check(ask_allow('u4') = 'ok', 'the limit resets');
select pg_temp.check((select count(*) from ask_uses) = 1, 'old rows are deleted');
update ask_settings set enabled = false;
select pg_temp.check(ask_allow('u5') = 'off', 'it can be switched off');
insert into sellers (name, slug, active) values ('Open Store', 'open-store', true), ('Hidden Store', 'hidden-store', false);
insert into sales (name, opens_at, closes_at, published, seller_id) values
  ('live', now() - interval '1 hour', now() + interval '1 day', true, (select id from sellers where slug = 'open-store')),
  ('soon', now() + interval '1 day', now() + interval '2 days', true, null), ('draft', now() + interval '1 day', now() + interval '2 days', false, null),
  ('over', now() - interval '3 days', now() - interval '1 day', true, null), ('hidden', now(), now() + interval '1 day', true, (select id from sellers where slug = 'hidden-store'));
insert into sales (name, opens_at, closes_at, published, removed_at) values ('removed', now(), now() + interval '1 day', true, now());
select pg_temp.check((select string_agg(e->>'name' || ':' || (e->>'state') || ':' || (e->>'store'), ',') from json_array_elements(ask_facts()->'sales') e) = 'live:open:Open Store,soon:upcoming:Brick Room', 'only published sales that are open or coming up');
select pg_temp.check((select string_agg(k, ',' order by k) from json_object_keys(ask_facts()) k) = 'carry_days,deposit,extra,faq,fee_pct,free_ship,now,pay_days,sales,vip_after,vip_limit', 'nothing else is shared with the bot');
select pg_temp.check(not ask_setup_take(), 'setup does nothing unless asked');
update ask_settings set setup_requested = true;
select pg_temp.check(ask_setup_take(), 'setup runs when asked');
select pg_temp.check(not ask_setup_take(), 'and only once');
select pg_temp.check(not has_function_privilege('anon', 'ask_allow(text)', 'execute') and not has_function_privilege('authenticated', 'ask_facts()', 'execute') and not has_function_privilege('authenticated', 'ask_setup_take()', 'execute')
  and not has_table_privilege('authenticated', 'ask_settings', 'select') and not has_table_privilege('anon', 'ask_uses', 'select'), 'visitors cannot reach any of it');
do $$ begin raise notice 'ALL ASK TESTS PASSED'; end $$;
