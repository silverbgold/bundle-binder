-- Bounty cards. Run after every other SQL file.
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
create or replace function pg_temp.b(n int) returns bounties language sql as $$ select * from bounties where card_id = pg_temp.cid(n) $$;
insert into sellers (id, name) values ('5e110000-0000-0000-0000-000000000001', 'Other store');
insert into admins (user_id, seller_id) values ('ee000000-0000-0000-0000-00000000000e', '5e110000-0000-0000-0000-000000000001');

-- 1. setting them
select pg_temp.boss();
select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(201)], null, 'Mystery pack', 0, false), admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(202)], null, '', 150, true);
select pg_temp.check((pg_temp.b(202)).prize = '$1.50 stack credit' and (pg_temp.b(201)).shown = false, 'by hand: a prize, and a credit that names itself');
create temp table rnd as select admin_set_bounties(pg_temp.sid(3), null, 3, 'Graded card', 0, true)::jsonb j;
select pg_temp.check((select jsonb_array_length(j) from rnd) = 3 and (select count(*) from bounties where sale_id = pg_temp.sid(3)) = 3, 'at random: three different cards');
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(3), null, 6, 'X', 0, true)$q$, 'not_enough_cards:5');
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(3), null, 1, 'X', 0, null)$q$, 'choose_shown');
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(3), null, 1, ' ', 0, true)$q$, 'bad_prize');
select pg_temp.expect_error($q$select admin_remove_bounty((pg_temp.b(202)).id)$q$, 'buyers_saw_it');
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(202)], null, 'Less', 0, true)$q$, 'buyers_saw_it');
select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(208)], null, 'Oops', 0, false); select admin_remove_bounty((pg_temp.b(208)).id);
select pg_temp.check((pg_temp.b(208)).id is null, 'a hidden one can be removed');
select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(203), pg_temp.cid(204)], null, 'Pack', 0, false);
select pg_temp.as_user(:ann);
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(2), null, 1, 'X', 0, true)$q$, 'not_allowed'); select pg_temp.expect_error('select admin_bounties()', 'not_allowed');
select pg_temp.as_user('ee000000-0000-0000-0000-00000000000e');
select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(2), null, 1, 'X', 0, true)$q$, 'not_allowed'); select pg_temp.expect_error($q$select admin_remove_bounty((pg_temp.b(203)).id)$q$, 'not_allowed'); select pg_temp.expect_error($q$select admin_bounties(pg_temp.sid(2))$q$, 'not_allowed');
select pg_temp.as_user(:ann);
set role authenticated;
select pg_temp.check((select count(*) from bounties) = 0 and json_array_length(sale_bounties(pg_temp.sid(2))) = 1, 'buyers see only the ones the seller shows');
select pg_temp.expect_error($q$select award_bounty(gen_random_uuid(), gen_random_uuid(), 'full')$q$, 'permission denied');
reset role;

-- 2. winning them
select claim_card(pg_temp.cid(201), 'B');
select pg_temp.check((pg_temp.b(201)).winner is null, 'a claim someone can beat doesn''t win it yet');
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(201), 'A');
select pg_temp.check((pg_temp.b(201)).winner = :bob and (pg_temp.b(201)).won_by = 'full' and (select count(*) from buyer_alerts where kind = 'bounty' and user_id = :bob and title = 'You won a bounty: Mystery pack') = 1, 'a full price claim wins it right away, with an alert');
select pg_temp.check((select count(*) from buyer_alerts where kind = 'outbid' and user_id = :ann) = 1 and not exists (select 1 from buyer_alerts where kind = 'bounty' and user_id = :ann), 'the buyer who was outbid is told that, and nothing about the bounty');
select pg_temp.boss(); select pg_temp.expect_error($q$select admin_remove_bounty((pg_temp.b(201)).id)$q$, 'already_won'); select pg_temp.expect_error($q$select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(201)], null, 'X', 0, false)$q$, 'already_taken');
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(202), 'B'); select claim_card(pg_temp.cid(203), 'B');
select pg_temp.check((select count(*) from bounties where winner is not null) = 1, 'nothing else is won before the close');
select pg_temp.fin(2);
select pg_temp.check((pg_temp.b(202)).winner = :ann and (pg_temp.b(202)).won_by = 'close' and (pg_temp.b(203)).winner = :ann and (pg_temp.b(204)).winner is null, 'at the close each goes to whoever won the card; an unclaimed one goes to nobody');
select pg_temp.check((select count(*) from buyer_alerts where kind = 'bounty') = 3, 'one alert per bounty');
select pg_temp.check(json_array_length(my_bounties()) = 2, 'My Stack lists them');

-- 3. credit on invoices
select pg_temp.check((select total_cents = cards_cents + deposit_cents - 150 and adjust_cents = -150 and note like '%$1.50 bounty credit%' from invoices where user_id = :ann), 'credit comes off the invoice the close drafts');
select pg_temp.check((select adjust_cents = 0 from invoices where user_id = :bob), 'and off nobody else''s');
select pg_temp.check(bounty_left((pg_temp.b(202)).id) = 0, 'used up');
update invoices set status = 'void' where user_id = :ann;
select pg_temp.check(bounty_left((pg_temp.b(202)).id) = 150, 'voiding the invoice gives it back');
select pg_temp.boss(); select admin_close_stacks(array(select id from stacks where user_id = :ann));
select pg_temp.check((select total_cents = 50 and adjust_cents = -150 and deposit_cents = 0 and status = 'paid' from invoices where user_id = :ann and status <> 'void'), 'closing out keeps the credit');
-- a credit bigger than the invoice carries over
select admin_set_bounties(pg_temp.sid(1), array[pg_temp.cid(101)], null, '', 500, false);
select pg_temp.as_user(:cat); select claim_card(pg_temp.cid(101), 'F'); select pg_temp.fin(1);
select pg_temp.check((select total_cents from invoices where user_id = :cat) = 0 and bounty_left((pg_temp.b(101)).id) > 0, 'what an invoice can''t use stays for the next one');
-- 4. handing over
select pg_temp.boss();
select pg_temp.check((select count(*) from json_array_elements(admin_bounties()) x) = 2, 'prizes to hand over: not credits, not unclaimed cards');
select admin_bounty_given((pg_temp.b(201)).id, true);
select pg_temp.check((select count(*) from json_array_elements(admin_bounties()) x) = 1 and json_array_length(admin_bounties(pg_temp.sid(2))) = 4, 'a prize marked given drops off, and stays in the sale''s list');
-- 5. cleanup wins count at the close
select admin_set_bounties(pg_temp.sid(4), array[pg_temp.cid(402)], null, 'Hat', 0, false);
select pg_temp.as_user(:cat); select claim_card(pg_temp.cid(401), 'K'); select pg_temp.fin(4);
select pg_temp.check((pg_temp.b(402)).winner = :cat, 'a cleanup win counts');
do $$ begin raise notice 'ALL ROUND 4 TESTS PASSED'; end $$;
