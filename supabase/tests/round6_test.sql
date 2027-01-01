-- Canceling a claim and card details. Run after every other SQL file.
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
create or replace function pg_temp.kid(n int, l text) returns uuid language sql as $$ select id from claims where card_id = pg_temp.cid(n) and letter = l order by confirmed_at desc limit 1 $$;
create or replace function pg_temp.lead(n int) returns claims language sql as $$ select card_leader(pg_temp.cid(n)) $$;
insert into sellers (id, name) values ('5e110000-0000-0000-0000-000000000001', 'Other store');
insert into admins (user_id, seller_id) values ('ee000000-0000-0000-0000-00000000000e', '5e110000-0000-0000-0000-000000000001');

-- 1. canceling puts the card back the way it was
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(401), 'C');
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(401), 'B');
select pg_temp.check((select count(*) from buyer_alerts where kind = 'outbid' and user_id = :ann) = 1, 'ann is told she was outbid');
select pg_temp.check((my_cancels()->>'used')::int = 0 and json_array_length(my_cancels()->'recent') = 1 and (my_cancels()->'recent'->0->>'left_ms')::int between 20000 and 30000, 'a new claim can be canceled for 30 seconds');
select pg_temp.as_user(:ann); select pg_temp.expect_error($q$select undo_claim(pg_temp.kid(401, 'B'))$q$, 'not_found');
select pg_temp.as_user(:bob); select undo_claim(pg_temp.kid(401, 'B')); select undo_claim(pg_temp.kid(401, 'B'));
select pg_temp.check((pg_temp.lead(401)).user_id = :ann and (pg_temp.lead(401)).letter = 'C', 'the buyer before leads again');
select pg_temp.check((my_cancels()->>'used')::int = 1 and json_array_length(my_cancels()->'recent') = 0, 'a double tap counts as one cancel');
select pg_temp.check(not exists (select 1 from buyer_alerts where kind = 'outbid' and user_id = :ann), 'and the outbid alert is taken back');
select claim_card(pg_temp.cid(401), 'B'); update buyer_alerts set emailed_at = now() where user_id = :ann; select undo_claim(pg_temp.kid(401, 'B'));
select pg_temp.check((select array_agg(title) from buyer_alerts where user_id = :ann and kind = 'outbid') = array['You’re leading card #1 again'], 'if the outbid email already went out, they hear they lead again');
select claim_card(pg_temp.cid(402), 'B'); select claim_card(pg_temp.cid(402), 'A'); select undo_claim(pg_temp.kid(402, 'A'));
select pg_temp.check((pg_temp.lead(402)).letter = 'B' and (pg_temp.lead(402)).user_id = :bob, 'canceling a raise keeps the claim under it');
select claim_card(pg_temp.cid(405), 'K'); select pg_temp.check((pg_temp.lead(408)).letter = 'K', 'a cleanup covers the board'); select undo_claim(pg_temp.kid(405, 'K'));
select pg_temp.check((pg_temp.lead(405)).id is null and (pg_temp.lead(408)).id is null, 'canceling a cleanup frees the whole board');

-- 2. too late, closed, and the limit of 10
select claim_card(pg_temp.cid(403), 'B'); update claims set confirmed_at = confirmed_at - interval '40 seconds' where id = pg_temp.kid(403, 'B');
select pg_temp.expect_error($q$select undo_claim(pg_temp.kid(403, 'B'))$q$, 'cancel_late');
select claim_card(pg_temp.cid(101), 'F'); update sales set closes_at = now() where id = pg_temp.sid(1); select pg_temp.expect_error($q$select undo_claim(pg_temp.kid(101, 'F'))$q$, 'closed');
do $$ begin for n in 1..6 loop perform claim_card(pg_temp.cid(404), 'B'); perform undo_claim(pg_temp.kid(404, 'B')); end loop; end $$;
select claim_card(pg_temp.cid(404), 'B'); select pg_temp.check((my_cancels()->>'used')::int = 10 and json_array_length(my_cancels()->'recent') = 0, 'at 10 there is nothing left to cancel');
select pg_temp.expect_error($q$select undo_claim(pg_temp.kid(404, 'B'))$q$, 'cancel_limit');
select pg_temp.expect_error('select admin_cancels()', 'not_allowed'); select pg_temp.expect_error($q$select admin_reset_cancels(auth.uid())$q$, 'not_allowed');
set role authenticated; select pg_temp.expect_error('select * from claim_cancels', 'permission denied'); select pg_temp.expect_error('select award_due_bounties()', 'permission denied'); select my_cancels(); reset role;
select pg_temp.as_user('ee000000-0000-0000-0000-00000000000e');
select pg_temp.check(json_array_length(admin_cancels()) = 0, 'another store doesn''t see buyers who never bought there'); select pg_temp.expect_error($q$select admin_reset_cancels('bbbbbbbb-0000-0000-0000-00000000000b')$q$, 'not_allowed');
select pg_temp.boss();
select pg_temp.check(admin_cancels()->0->>'handle' = (select handle from profiles where user_id = :bob) and (admin_cancels()->0->>'used')::int = 10 and json_array_length(admin_cancels()->0->'last') = 10, 'the seller sees who is at 10 and what they canceled');
select admin_reset_cancels(:bob); select pg_temp.check((admin_cancels()->0->>'used')::int = 0 and (admin_cancels()->0->>'total')::int = 10, 'an owner can start the count over; the history stays');
select pg_temp.as_user(:bob); select undo_claim(pg_temp.kid(404, 'B')); select pg_temp.check((my_cancels()->>'used')::int = 1, 'and the buyer can cancel again');

-- 3. bounties wait until the claim can't be canceled
select pg_temp.boss(); select admin_set_bounties(pg_temp.sid(2), array[pg_temp.cid(201), pg_temp.cid(202)], null, 'Mystery pack', 0, false);
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(201), 'A'); select award_due_bounties();
select pg_temp.check(not exists (select 1 from bounties where winner is not null) and not exists (select 1 from buyer_alerts where kind = 'bounty'), 'a claim that can still be canceled doesn''t reveal a hidden prize');
select undo_claim(pg_temp.kid(201, 'A')); update claims set confirmed_at = confirmed_at - interval '40 seconds' where card_id = pg_temp.cid(201); select award_due_bounties();
select pg_temp.check(not exists (select 1 from bounties where winner is not null), 'a canceled claim never wins it');
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(201), 'A'); update claims set confirmed_at = confirmed_at - interval '40 seconds' where card_id = pg_temp.cid(201); select award_due_bounties(); select award_due_bounties();
select pg_temp.check((select winner = :ann and won_by = 'full' from bounties where card_id = pg_temp.cid(201)) and (select count(*) from buyer_alerts where kind = 'bounty') = 1, 'after the 30 seconds it''s won, once, with an alert');
select claim_card(pg_temp.cid(202), 'A'); update sales set closes_at = now() + interval '20 milliseconds' where id = pg_temp.sid(2); select pg_sleep(0.05); select close_due_sales();
select pg_temp.check((select winner = :ann from bounties where card_id = pg_temp.cid(202)), 'claimed seconds before the close: won at the close');

-- 4. card details
select pg_temp.mk(7, 'ab', '1 hour'); select pg_temp.boss();
select pg_temp.check(admin_set_card_info(pg_temp.sid(7), '[{"board":1,"spot":2,"player":" Mike Trout ","year":"2021","set":"Topps Chrome","number":"27","parallel":"Gold","back":"https://x.test/b.jpg"},{"board":2,"spot":1,"player":"Ohtani"},{"board":1,"spot":1}]') = 3, 'rows match by board and position');
select pg_temp.check((select info->>'player' = 'Mike Trout' and back_path = 'https://x.test/b.jpg' and title = '2021 Topps Chrome Mike Trout #27 Gold' from sale_cards where id = pg_temp.cid(702)) and (select info->>'player' = 'Ohtani' from sale_cards where id = pg_temp.cid(705)) and (select info is null and title = '' from sale_cards where id = pg_temp.cid(701)), 'details, back and a searchable title; an empty row has none');
select admin_set_card_info(pg_temp.sid(7), '[{"board":1,"spot":2,"player":"Mike Trout","year":"2022"}]');
select pg_temp.check((select title = '2022 Mike Trout' and back_path = 'https://x.test/b.jpg' and not info ? 'set' from sale_cards where id = pg_temp.cid(702)), 'a correction replaces the details and keeps the back');
update sale_cards set title = 'My own title' where id = pg_temp.cid(702); select admin_set_card_info(pg_temp.sid(7), '[{"board":1,"spot":2,"player":"Trout"}]');
select pg_temp.check((select title = 'My own title' from sale_cards where id = pg_temp.cid(702)), 'a title typed by hand stays');
select pg_temp.expect_error($q$select admin_set_card_info(pg_temp.sid(7), '[{"board":1,"spot":3,"player":"X"},{"board":1,"spot":9,"player":"Y"}]')$q$, 'no_card:1 9');
select pg_temp.check((select info is null from sale_cards where id = pg_temp.cid(703)), 'one wrong row saves nothing');
select pg_temp.expect_error($q$select admin_set_card_info(pg_temp.sid(7), '[{"board":1,"spot":1,"back":"javascript:alert(1)"}]')$q$, 'bad_back');
select pg_temp.check(sale_card_info(pg_temp.sid(7))->(pg_temp.cid(705)::text)->>'player' = 'Ohtani' and admin_sale_detail(pg_temp.sid(7))->1->'info'->>'player' = 'Trout', 'the seller sees them before the sale opens');
select pg_temp.as_user('ee000000-0000-0000-0000-00000000000e'); select pg_temp.expect_error($q$select admin_set_card_info(pg_temp.sid(7), '[]')$q$, 'not_allowed');
select pg_temp.as_user(:bob); select pg_temp.expect_error($q$select admin_set_card_info(pg_temp.sid(7), '[]')$q$, 'not_allowed');
select pg_temp.check(sale_card_info(pg_temp.sid(7))::text in ('{}', '{ }'), 'buyers don''t see them before the sale opens');
update sales set opens_at = now() - interval '1 minute' where id = pg_temp.sid(7); set role anon;
select pg_temp.check((select count(*) from json_object_keys(sale_card_info(pg_temp.sid(7)))) = 2, 'after it opens they do, signed in or not, and only for cards that have some'); reset role;
do $$ begin raise notice 'ALL ROUND 6 TESTS PASSED'; end $$;
