-- Claim styles, cleanup, no countdown, carrying, paid-ahead stacks and alerts. Run after every other SQL file.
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

-- 1. each style offers only its letters
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(101), 'A')$q$, 'bad_letter');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(201), 'C')$q$, 'bad_letter');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(301), 'K')$q$, 'bad_letter');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(401), 'D')$q$, 'bad_letter');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(401), 'F')$q$, 'bad_letter');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(401), null)$q$, 'bad_letter');

-- 2. without a cleanup, C is one card
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(301), 'C');
select pg_temp.check((select lead_letter from brick_board(pg_temp.sid(3)) where num = 2) is null and (select board_c_handle from brick_board(pg_temp.sid(3)) where num = 1) is null, 'in A, B & C, a C claims one card and leaves the rest of the board alone');
select pg_temp.as_user(:bob); select pg_temp.expect_error($q$select claim_card(pg_temp.cid(301), 'C')$q$, 'not_enough:C');
select claim_card(pg_temp.cid(302), 'C'), claim_card(pg_temp.cid(301), 'B');
select pg_temp.check((select lead_letter from brick_board(pg_temp.sid(3)) where num = 1) = 'B', 'B beats C; two C claims fit on one board');

-- 3. cleanup: covers what nobody claimed, never a card with an A, B or C, and any of those beats it
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(401), 'C'), claim_card(pg_temp.cid(402), 'A');
select pg_temp.as_user(:cat);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(401), 'K')$q$, 'cleanup_open_card');
select claim_card(pg_temp.cid(403), 'K');
select pg_temp.check((select string_agg(coalesce(lead_letter, '-'), '' order by num) from brick_board(pg_temp.sid(4))) = 'CAKK----', 'the cleanup covers only the unclaimed cards on its own board');
select pg_temp.check((select bool_and(board_c_mine) from brick_board(pg_temp.sid(4)) where board_num = 1) and (select board_c_handle from brick_board(pg_temp.sid(4)) where num = 5) is null, 'the board shows a cleanup was started');
select pg_temp.check((select c_cards from json_to_recordset((my_brick())->'claims') as x(cleanup boolean, c_cards int) where cleanup) = 2, 'My Stack counts 2 cleanup cards');
select pg_temp.as_user(:bob);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(404), 'K')$q$, 'cleanup_taken');
select claim_card(pg_temp.cid(404), 'C');
select pg_temp.check((select lead_letter || lead_handle from brick_board(pg_temp.sid(4)) where num = 4) = 'Cbbbb', 'a C beats a cleanup that was there first');

-- 4. claims lock at once
update settings set countdown_seconds = 30;
select pg_temp.check((claim_card(pg_temp.cid(405), 'B')->>'locks_at')::timestamptz <= clock_timestamp(), 'no countdown, whatever the old setting says');
select pg_temp.expect_error(format($q$select cancel_claim('%s')$q$, (select id from claims where card_id = pg_temp.cid(405))), 'locked');

-- 5. outbid alerts: only the person who lost the card, with the right words
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(405), 'A');
select pg_temp.check((select count(*) from buyer_alerts where user_id = :bob and kind = 'outbid' and body like '%can''t be raised%') = 1, 'bumped by an A: told it can''t be raised');
select pg_temp.check((select count(*) from buyer_alerts where user_id = :ann and kind = 'outbid' and body like '%still have a chance%') = 1, 'bumped by a B: told there''s still a chance');
select pg_temp.check((select count(*) from buyer_alerts where user_id = :cat and kind = 'outbid') = 0, 'a cleanup losing one card is not an alert');
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(406), 'C'), claim_card(pg_temp.cid(406), 'A');
select pg_temp.check((select count(*) from buyer_alerts where user_id = :bob and card_id = pg_temp.cid(406)) = 0 and (select count(*) from json_to_recordset((my_brick())->'claims') as x(num int, state text, lead_mine boolean, sale text) where sale = 'Sale 4' and num = 6 and state = 'bumped' and not lead_mine) = 0, 'raising your own claim is not being outbid');

-- 6. close
select pg_temp.fin(4), pg_temp.fin(3);
select pg_temp.check((select string_agg(num || coalesce(win_letter, '-') || coalesce(left(p.handle, 1), ''), ' ' order by num) from sale_cards c left join profiles p on p.user_id = c.winner where sale_id = pg_temp.sid(4)) = '1Ca 2Aa 3Kc 4Cb 5Aa 6Ab 7- 8-', 'winners: C and A claims keep their cards, the cleanup gets the rest of its board');
select pg_temp.check((select win_cents from sale_cards where id = pg_temp.cid(403)) = 30, 'the cleanup card is billed at the cleanup price');
select pg_temp.check((select string_agg(status, ',' order by status) from (select distinct k.letter || ':' || k.status as status from claims k where k.sale_id = pg_temp.sid(4)) x) = 'A:won,B:lost,C:lost,C:won,K:won', 'claims are settled, the cleanup too');
select pg_temp.check((select count(*) from buyer_alerts where kind = 'won' and sale_id = pg_temp.sid(4)) = 3 and (select title from buyer_alerts where kind = 'won' and user_id = :ann and sale_id = pg_temp.sid(4)) = 'You won 3 cards in Sale 4', 'each winner hears what they won, once');

-- 7. invoices alert when sent, not as drafts
select pg_temp.check((select count(*) from buyer_alerts where kind = 'invoice') = 0, 'draft invoices alert nobody');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); select admin_send_invoices(array(select id from invoices where user_id = :ann));
select pg_temp.check((select count(*) from buyer_alerts where kind = 'invoice' and user_id = :ann) = (select count(*) from invoices where user_id = :ann) and (select count(*) from buyer_alerts where kind = 'invoice') > 0, 'a sent invoice alerts its buyer');
update invoices set note = 'x', status = status; select pg_temp.check((select count(*) from buyer_alerts where kind = 'invoice') = (select count(*) from invoices where status = 'sent'), 'editing it later doesn''t alert again');

-- 8. new sale and an hour before: a new sale waits 5 minutes, old sales are not news
delete from buyer_alerts; update alert_events set done = true;
insert into alert_events (kind, ref, done) select 'new_sale', id, true from sales on conflict (kind, ref) do update set done = true;
select pg_temp.mk(5, 'abck', '50 minutes'), pg_temp.mk(6, 'abck', '1 day'); select queue_alerts();
select pg_temp.check((select count(*) from buyer_alerts where kind = 'new_sale') = 0 and (select count(*) from buyer_alerts where kind = 'soon' and sale_id = pg_temp.sid(5)) = 3, 'opening within the hour: everyone gets the reminder; the new-sale alert waits');
update alert_events set seen_at = now() - interval '6 minutes'; update sales set published = false where id = pg_temp.sid(6); select queue_alerts(); select queue_alerts();
select pg_temp.check((select count(*) from buyer_alerts where kind = 'new_sale') = 3 and (select count(*) from buyer_alerts where kind = 'soon') = 3, 'one new-sale alert each, never twice, none for a sale taken back down');

-- 9. email: only what's ticked, grouped, spaced out, capped
select pg_temp.check(take_alert_emails()::jsonb = '[]'::jsonb, 'nobody is emailed until they ask');
select pg_temp.as_user(:ann); select update_profile('{"prefs": {"alerts": {"new_sale": true, "soon": true, "claims": false}}}'), pg_temp.as_user(:bob), update_profile('{"prefs": {"alerts": {"soon": true}}}');
create temp table m as select take_alert_emails()::jsonb as j;
select pg_temp.check((select jsonb_array_length(j) = 2 and (select jsonb_array_length(e->'alerts') from jsonb_array_elements(j) e where e->>'handle' = 'aaaa') = 2 and (select jsonb_array_length(e->'alerts') from jsonb_array_elements(j) e where e->>'handle' = 'bbbb') = 1 from m), 'one email each, holding only the kinds they ticked');
select pg_temp.check(take_alert_emails()::jsonb = '[]'::jsonb, 'nothing is emailed twice');
select add_alert(:ann, 'soon', gen_random_uuid(), null, null, 'x', ''); select pg_temp.check(take_alert_emails()::jsonb = '[]'::jsonb, 'at most one email every 10 minutes');
update alert_emails set sent_at = now() - interval '11 minutes'; insert into alert_emails (user_id) select gen_random_uuid() from generate_series(1, 58);
select pg_temp.check(take_alert_emails()::jsonb = '[]'::jsonb, 'at most 60 alert emails a day'); delete from alert_emails;
select untake_alert_emails(array(select (jsonb_array_elements_text(e->'ids'))::uuid from m, jsonb_array_elements(j) e where e->>'handle' = 'bbbb'));
select pg_temp.check(jsonb_array_length(take_alert_emails()::jsonb) = 2, 'an email that failed is tried again');
select pg_temp.check(stop_alert_emails((select alert_token from profiles where user_id = :bob)) and not stop_alert_emails(gen_random_uuid()), 'the link in the email works, a made-up one doesn''t');
select pg_temp.check((select prefs->'alerts' from profiles where user_id = :bob) = '{}', 'and it turns that buyer''s emails off');
select pg_temp.as_user(:ann); select pg_temp.check(((my_brick())->>'alerts_unread')::int = 3, 'unread count'); select read_alerts(); select pg_temp.check(((my_brick())->>'alerts_unread')::int = 0 and json_array_length(my_alerts()) = 3, 'opening Alerts marks them read');
set role authenticated;
select pg_temp.expect_error('select * from buyer_alerts', 'permission denied'); select pg_temp.expect_error('select take_alert_emails()', 'permission denied');
select pg_temp.expect_error($q$select add_alert(gen_random_uuid(), 'soon', gen_random_uuid(), null, null, '', '')$q$, 'permission denied');
reset role;

-- 10. carrying: 90 days, VIPs no limit, never under a live claim
update stacks set opened_at = now() - interval '91 days';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a'); update invoices set status = 'paid';
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(201), 'B'); select close_due_sales();
select pg_temp.check((select status from stacks where user_id = :bob) = 'ready' and (select status from stacks where user_id = :cat) = 'open' and (select status from stacks where user_id = :ann) = 'open', 'after 90 days a stack is ready to ship; a VIP''s stays open, and so does one with a live claim');
select pg_temp.as_user(:cat); select pg_temp.check((my_brick())->'stacks'->0->>'carry_until' is null, 'VIPs see no end date');
select request_shipping((select id from stacks where user_id = :cat));
select pg_temp.check((select shipping_cents from invoices where user_id = :cat and kind = 'manual') = 1000 and (select status from invoices where user_id = :cat and kind = 'manual') = 'draft', 'a VIP who ships under $75 gets a draft invoice for shipping');
select admin_make_invoice(id) from (select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false)) a, stacks where user_id = :cat;
select pg_temp.check((select count(*) from invoices where user_id = :cat and shipping_cents > 0) = 1, 'shipping is charged once');

-- 11. paid ahead on X: counts toward free shipping, never billed
insert into imported_stacks (x_handle, spot, cards, total_cents, paid) values ('danx', 'B7', '[{"label": "Ryan", "cents": 500}, {"label": "Ripken", "cents": 700}]', 1200, true), ('evex', '', '[]', 900, false);
insert into auth.identities (user_id, provider, identity_data) values ('dddddddd-0000-0000-0000-00000000000d', 'x', '{"user_name": "DanX"}'), ('eeeeeeee-0000-0000-0000-00000000000e', 'x', '{"user_name": "evex"}');
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d'); select ensure_profile(); select ensure_profile();
select pg_temp.check(((my_brick())->'stacks'->0->>'paid_ahead_cents')::int = 1200 and ((my_brick())->'stacks'->0->>'won_cents')::int = 1200, 'the paid-ahead balance shows and counts toward the total');
select claim_card(pg_temp.cid(102), 'F'); select pg_temp.fin(1);
select pg_temp.check((select cards_cents from invoices where user_id = 'dddddddd-0000-0000-0000-00000000000d') = 200 and (select jsonb_array_length(cards) from invoices where user_id = 'dddddddd-0000-0000-0000-00000000000d') = 1, 'the next invoice bills only the new card');
select pg_temp.as_user('eeeeeeee-0000-0000-0000-00000000000e'); select ensure_profile(); select claim_card(pg_temp.cid(202), 'A'); select pg_temp.fin(2);
select pg_temp.check((select cards_cents from invoices where user_id = 'eeeeeeee-0000-0000-0000-00000000000e') = 900 + 200, 'an imported stack that isn''t paid is still billed');
do $$ begin raise notice 'ALL ROUND 2 TESTS PASSED'; end $$;
