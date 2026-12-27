-- Closing out stacks, spots, and importing held stacks. Run after every other SQL file.
\set ON_ERROR_STOP on
create or replace function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false), set_config('request.jwt.claims', jsonb_build_object('sub', u, 'email', substr(u, 1, 4) || '@example.com', 'is_anonymous', false)::text, false) $$;
create or replace function pg_temp.expect_error(q text, want text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL: expected error % from: %', want, q;
exception when others then if sqlerrm not like want || '%' then raise exception 'FAIL: expected % but got % (%)', want, sqlerrm, q; end if; raise notice 'ok  error %', want; end $$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
create or replace function pg_temp.mk(p_sale int, p_format text, p_opens interval default '-1 hour') returns void language sql as $$   -- a sale with two boards of 4: cards sale*100 + 1..8
  insert into sales (id, name, format, per_board, opens_at, closes_at, published, price_a_cents, price_b_cents, price_c_cents, price_k_cents)
    values (('5a1e0000-0000-0000-0000-' || lpad(p_sale::text, 12, '0'))::uuid, 'Sale ' || p_sale, p_format, 4, now() + p_opens, now() + interval '3 days', true, 200, 100, 50, 30);
  insert into boards (id, sale_id, num) select ('b0a20000-0000-0000-0000-' || lpad((p_sale * 10 + n)::text, 12, '0'))::uuid, ('5a1e0000-0000-0000-0000-' || lpad(p_sale::text, 12, '0'))::uuid, n from generate_series(1, 2) n;
  insert into sale_cards (id, sale_id, board_id, spot, num) select ('c0000000-0000-0000-0000-' || lpad((p_sale * 100 + n)::text, 12, '0'))::uuid, ('5a1e0000-0000-0000-0000-' || lpad(p_sale::text, 12, '0'))::uuid,
    ('b0a20000-0000-0000-0000-' || lpad((p_sale * 10 + (n + 3) / 4)::text, 12, '0'))::uuid, (n - 1) % 4 + 1, n from generate_series(1, 8) n $$;
create or replace function pg_temp.cid(n int) returns uuid language sql as $$ select ('c0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.sid(n int) returns uuid language sql as $$ select ('5a1e0000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.fin(n int) returns void language sql as $$ update claims set confirmed_at = confirmed_at - interval '1 minute' where sale_id = pg_temp.sid(n); update sales set closes_at = now() - interval '1 second' where id = pg_temp.sid(n); select close_due_sales() $$;
\set ann  '''aaaaaaaa-0000-0000-0000-00000000000a'''
\set bob  '''bbbbbbbb-0000-0000-0000-00000000000b'''
\set cat  '''cccccccc-0000-0000-0000-00000000000c'''
insert into admins values ('00000000-0000-0000-0000-00000000000a') on conflict do nothing;
select pg_temp.mk(1, 'full'), pg_temp.mk(2, 'ab'), pg_temp.mk(3, 'abc'), pg_temp.mk(4, 'abck');
select pg_temp.as_user(:ann); select ensure_profile(); select pg_temp.as_user(:bob); select ensure_profile(); select pg_temp.as_user(:cat); select ensure_profile();
update profiles set is_vip = true where user_id = :cat;

create or replace function pg_temp.boss() returns void language sql as $$ select pg_temp.as_user('00000000-0000-0000-0000-00000000000a') $$;
create or replace function pg_temp.imp(j text, go boolean) returns jsonb language sql as $$ select admin_import_stacks(j::jsonb, go)::jsonb $$;
create or replace function pg_temp.spot(u text) returns text language sql as $$ select spot from profiles where user_id = u::uuid $$;
create or replace function pg_temp.stk(u text) returns stacks language sql as $$ select * from stacks where user_id = u::uuid order by (status = 'closed'), opened_at desc limit 1 $$;
update profiles set x_handle = 'annx' where user_id = :ann; update profiles set x_handle = 'bobx' where user_id = :bob;

create or replace function pg_temp.held() returns json language sql as $$ select x from json_array_elements(my_brick()->'stacks') x where x->>'status' = 'open' $$;

-- 1. closing out
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(101), 'F'), claim_card(pg_temp.cid(102), 'F');
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(103), 'F');
select pg_temp.as_user(:cat); select claim_card(pg_temp.cid(104), 'F');
select pg_temp.fin(1);
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(201), 'A');
select pg_temp.expect_error($q$select admin_close_stacks(array(select id from stacks))$q$, 'not_allowed');
select pg_temp.boss();
select admin_late_claim(pg_temp.cid(105), :cat, 'F');   -- a card no invoice covers
create temp table before as select id, number, cards, cards_cents, status from invoices;
create temp table alerts as select count(*) n from buyer_alerts;
create temp table res as select admin_close_stacks(array(select id from stacks))::jsonb j;
select pg_temp.check((select (j->>'done')::int = 2 and jsonb_array_length(j->'skipped') = 1 and j->'skipped'->0->>'handle' = 'bbbb' from res), 'closing all stacks closes two and skips the buyer with a live claim');
select pg_temp.check((select bool_and(i.status = 'paid') from invoices i join stacks s on s.id = i.stack_id where s.status = 'closed'), 'drafts are marked paid without being sent first');
select pg_temp.check((select count(*) from invoices where user_id = :cat) = 2 and (select sum(cards_cents) from invoices where user_id = :cat) = 400 and (select shipping_cents + deposit_cents from invoices where user_id = :cat order by created_at desc limit 1) = 0, 'a card with no invoice gets a paid one, with no deposit or shipping added');
select pg_temp.check((select count(*) from before b join invoices i using (id) where i.number = b.number and i.cards = b.cards and i.cards_cents = b.cards_cents) = (select count(*) from before), 'every earlier invoice is still there, unchanged');
select pg_temp.check((select count(*) from sale_cards where status = 'won') = 5 and (select count(*) from sale_cards c join stacks s on s.id = c.stack_id where s.status = 'closed') = 4, 'the cards stay in the closed stacks');
select pg_temp.check((select n from alerts) = (select count(*) from buyer_alerts), 'closing out alerts nobody');
select pg_temp.check((admin_close_stacks(array(select id from stacks where status = 'closed'))::jsonb->>'done')::int = 0, 'closing again does nothing');
select pg_temp.check((admin_close_stacks(array(select id from stacks where user_id = :bob), false)::jsonb->>'done')::int = 1, 'mark paid on one stack');
select pg_temp.check((pg_temp.stk(:bob)).status = 'open' and (select bool_and(status = 'paid') from invoices where user_id = :bob), 'mark paid without closing works even with a live claim');
select admin_reopen_stack(id) from stacks where user_id = :ann;
select pg_temp.check((pg_temp.stk(:ann)).status = 'open' and (pg_temp.stk(:ann)).closed_at is null, 'a stack closed by mistake can be reopened');
select admin_close_stacks(array(select id from stacks where user_id = :ann));
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(203), 'A');
select pg_temp.check((select count(*) from stacks where user_id = :ann) = 2 and (pg_temp.stk(:ann)).status = 'open' and stack_total((pg_temp.stk(:ann)).id) = 0, 'the next claim starts a fresh stack');
select pg_temp.boss();
select pg_temp.expect_error($q$select admin_reopen_stack(id) from stacks where user_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and status = 'closed'$q$, 'has_open_stack');
select pg_temp.fin(2);
-- a store closes only its own stacks
insert into sellers (id, name) values ('5e110000-0000-0000-0000-000000000001', 'Other store');
insert into stacks (user_id, seller_id, code) values (:cat, '5e110000-0000-0000-0000-000000000001', 'Z1');

-- 2. erasing spots
create temp table olds as select user_id, spot from profiles;
select pg_temp.as_user(:bob); select pg_temp.expect_error('select admin_clear_spots()', 'not_allowed'); select pg_temp.expect_error($q$select admin_import_stacks('[]')$q$, 'not_allowed');
select pg_temp.expect_error($q$select admin_set_spot('bbbbbbbb-0000-0000-0000-00000000000b', 'Z9')$q$, 'not_allowed'); select pg_temp.boss();
create temp table closed_codes as select id, code from stacks where status = 'closed';
select pg_temp.check(admin_clear_spots() = 3, 'erase reports how many');
select pg_temp.check(not exists (select 1 from profiles where spot is not null), 'erase clears every spot');
select pg_temp.check((select bool_and(code = '') from stacks where status = 'open') and (select bool_and(s.code = c.code and c.code <> '') from stacks s join closed_codes c using (id)), 'open stacks lose the old spot, closed ones keep it');
select pg_temp.check((select count(*) from spot_log where action = 'erase' and old_spot is not null) = 3, 'the erased spots are written down');
select pg_temp.check(admin_undo_clear_spots() = 3, 'undo reports how many');
select pg_temp.check((select bool_and(p.spot = o.spot) from profiles p join olds o using (user_id)) and (pg_temp.stk(:bob)).code = pg_temp.spot(:bob), 'undo puts them all back, on the stacks too');
select admin_clear_spots();
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(301), 'A');
select pg_temp.check(pg_temp.spot(:bob) is not null and (pg_temp.stk(:bob)).code = pg_temp.spot(:bob), 'after an erase, the next claim gives an existing stack a spot again');
select pg_temp.boss();

-- 3. importing spots only
create temp table s1 as select id, opened_at, stack_total(id) t from stacks where status = 'open';
select pg_temp.check(jsonb_array_length(pg_temp.imp('[{"x_handle":"@AnnX","spot":"c7"},{"x_handle":"bobx","spot":"C8"},{"x_handle":"newguy","spot":"C9"}]', false)->'rows') = 3 and pg_temp.spot(:ann) is null and not exists (select 1 from imported_stacks), 'checking a list changes nothing');
select pg_temp.imp('[{"x_handle":"@AnnX","spot":"c7"},{"x_handle":"bobx","spot":"C8"},{"x_handle":"newguy","spot":"C9"}]', true);
select pg_temp.check(pg_temp.spot(:ann) = 'C7' and pg_temp.spot(:bob) = 'C8' and (pg_temp.stk(:bob)).code = 'C8', 'spots land on existing buyers, matched by X handle in any case');
select pg_temp.check((select bool_and(s.opened_at = x.opened_at and stack_total(s.id) = x.t) from stacks s join s1 x using (id)) and (select count(*) from stack_items) = 0, 'a list of spots touches no amounts and no dates');
select pg_temp.imp('[{"x_handle":"annx","spot":"C8"},{"x_handle":"bobx","spot":"C7"}]', true);
select pg_temp.check(pg_temp.spot(:ann) = 'C8' and pg_temp.spot(:bob) = 'C7', 'two buyers can swap spots');
select admin_set_spot(:cat, 'd1'); select pg_temp.expect_error($q$select admin_set_spot('cccccccc-0000-0000-0000-00000000000c', 'C8')$q$, 'spot_taken'); select pg_temp.expect_error($q$select admin_set_spot('cccccccc-0000-0000-0000-00000000000c', 'C9')$q$, 'spot_taken');
create temp table mv as select pg_temp.imp('[{"x_handle":"annx","spot":"D1"}]', false) j;
select pg_temp.check((select j->'rows'->0->'notes'->>0 like 'cccc has D1 now%' from mv), 'the check says who would have to give up a spot');
select pg_temp.imp('[{"x_handle":"annx","spot":"D1"}]', true);
select pg_temp.check(pg_temp.spot(:ann) = 'D1' and pg_temp.spot(:cat) is not null and pg_temp.spot(:cat) not in ('D1','C9'), 'and they get the next free one, never a spot someone is waiting for');
create temp table bad as select pg_temp.imp('[{"x_handle":"bobx","spot":"E1"},{"x_handle":"bobx","spot":"E2"},{"x_handle":"q1","spot":"E3"},{"x_handle":"q2","spot":"e3"},{"x_handle":"q3","spot":"E4","needed_cents":8000},{"x_handle":"q4","paid_cents":100,"started":"2999-01-01"},{"x_handle":"","spot":"E5"},{"x_handle":"q5"}]', true) j;
select pg_temp.check((select (j->>'ready')::int = 0 and not exists (select 1 from jsonb_array_elements(j->'rows') r where r->>'state' <> 'skip' or r->'notes'->>0 is null) from bad) and pg_temp.spot(:bob) = 'C7', 'repeats, impossible amounts, future dates and empty rows are skipped with a reason');

-- 4. held stacks
update stacks set status = 'closed', closed_at = now() where user_id = :bob; update profiles set is_vip = false where user_id = :bob;
select pg_temp.imp(jsonb_build_array(jsonb_build_object('x_handle', 'bobx', 'spot', 'F1', 'paid_cents', 4250, 'needed_cents', 3250, 'started', (now() - interval '30 days')::date))::text, true);
select pg_temp.as_user(:bob);
select pg_temp.check((pg_temp.held()->>'won_cents')::int = 4250 and (pg_temp.held()->>'paid_ahead_cents')::int = 4250 and pg_temp.held()->>'code' = 'F1'
  and (pg_temp.held()->>'carry_until')::timestamptz between now() + interval '58 days' and now() + interval '61 days', 'a held stack keeps its progress and start date: 60 of 90 days left');
select pg_temp.check((pg_temp.held()->>'deposit_status') = 'waived', 'no deposit on a held stack');
select pg_temp.boss();
select pg_temp.check((select paid_cents = 4250 and total_cents = 4250 and owed_cents = 0 from admin_stacks() where user_id = :bob and status = 'open'), 'the dashboard counts it as paid');
select pg_temp.imp('[{"x_handle":"bobx","paid_cents":5000,"needed_cents":2500}]', true);
select pg_temp.check(stack_total((pg_temp.stk(:bob)).id) = 5000 and (pg_temp.stk(:bob)).opened_at < now() - interval '29 days' and pg_temp.spot(:bob) = 'F1' and (select count(*) from imported_stacks where x_handle = 'bobx' and total_cents > 0) = 1, 'importing again replaces the amount instead of adding, and leaves the spot and date');
select pg_temp.imp('[{"x_handle":"bobx","spot":"F2"}]', true);
select pg_temp.check(stack_total((pg_temp.stk(:bob)).id) = 5000 and (pg_temp.stk(:bob)).code = 'F2', 'a later list of spots leaves the held amount alone');
create temp table odd as select pg_temp.imp('[{"x_handle":"bobx","paid_cents":5000,"needed_cents":3000}]', false) j;
select pg_temp.check((select (j->'rows'->0->>'progress_cents')::int = 4500 and j->'rows'->0->'notes'->>0 like '%don''t add up%' from odd), 'numbers that don''t add up are pointed out');
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(302), 'A'); select pg_temp.fin(3);
select pg_temp.check((select cards_cents from invoices where stack_id = (pg_temp.stk(:bob)).id) = 400, 'new cards are billed, the held ones aren''t');
-- someone not signed up yet
select pg_temp.boss();
select pg_temp.imp(jsonb_build_array(jsonb_build_object('x_handle', 'newguy', 'paid_cents', 6000, 'needed_cents', 1500, 'started', (now() - interval '10 days')::date))::text, true);
select pg_temp.check((select count(*) from imported_stacks where x_handle = 'newguy') = 1 and (select spot from imported_stacks where x_handle = 'newguy') = 'C9', 'amounts join the waiting row and keep its spot');
insert into auth.identities (user_id, provider, identity_data) values ('dddddddd-0000-0000-0000-00000000000d', 'x', '{"user_name": "NewGuy"}');
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d'); select ensure_profile(); select ensure_profile();
select pg_temp.check((pg_temp.held()->>'won_cents')::int = 6000 and pg_temp.held()->>'code' = 'C9' and (pg_temp.held()->>'opened_at')::timestamptz < now() - interval '9 days', 'at first sign-in the spot, amount and start date are waiting');

-- 5. a store login
insert into admins (user_id, seller_id) values ('ee000000-0000-0000-0000-00000000000e', '5e110000-0000-0000-0000-000000000001');
select pg_temp.as_user('ee000000-0000-0000-0000-00000000000e');
select pg_temp.expect_error($q$select admin_close_stacks(array(select id from stacks))$q$, 'not_allowed'); select pg_temp.expect_error('select admin_clear_spots()', 'not_allowed'); select pg_temp.expect_error($q$select admin_import_stacks('[]')$q$, 'not_allowed');
select pg_temp.check((admin_close_stacks(array(select id from stacks where code = 'Z1' or seller_id = my_store()))::jsonb->>'done')::int = 1, 'a store login closes out its own stacks and nobody else''s');
select pg_temp.as_user(:cat);
set role authenticated;
select pg_temp.expect_error($q$select link_import(gen_random_uuid(), gen_random_uuid())$q$, 'permission denied');
select pg_temp.expect_error($q$insert into spot_log (batch, action, user_id) values (gen_random_uuid(), 'edit', gen_random_uuid())$q$, 'permission denied');
select pg_temp.check((select count(*) from spot_log) = 0, 'buyers can''t read the spot history');
reset role;
do $$ begin raise notice 'ALL ROUND 3 TESTS PASSED'; end $$;
