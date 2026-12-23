-- Brick Builder rules, checked as different buyers. Run after stubs.sql, schema.sql and brick.sql.
\set ON_ERROR_STOP on
-- like Supabase: the API roles can reach every table; row-level security decides what they see
grant all on all tables in schema public to anon, authenticated;
grant usage on all sequences in schema public to anon, authenticated;

create or replace function pg_temp.as_user(u text, extra jsonb default '{}'::jsonb) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false), set_config('request.jwt.claim.role', 'authenticated', false),
         set_config('request.jwt.claims', (jsonb_build_object('sub', u, 'email', substr(u, 1, 4) || '@example.com', 'is_anonymous', false) || extra)::text, false);
$$;
create or replace function pg_temp.expect_error(q text, want text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAIL: expected error % from: %', want, q;
exception when others then
  if sqlerrm not like want || '%' then raise exception 'FAIL: expected % but got % (%)', want, sqlerrm, q; end if;
  raise notice 'ok  error %', want;
end $$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok  %', label;
end $$;
create or replace function pg_temp.cid(n int) returns uuid language sql as $$ select ('c0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

-- fixtures: an admin, a $2 box sale (A $2 / B $1 / C 50¢ / D 50¢) with board 1 (cards 1–9) and board 2 (cards 10–12)
insert into admins values ('00000000-0000-0000-0000-00000000000a') on conflict do nothing;
insert into sales (id, name, format, per_board, opens_at, closes_at, published)
  values ('5a1e0000-0000-0000-0000-000000000001', '$2 box', 'split', 9, now() - interval '1 hour', now() + interval '3 days', true);
insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-000000000001', '5a1e0000-0000-0000-0000-000000000001', 1),
                                             ('b0a20000-0000-0000-0000-000000000002', '5a1e0000-0000-0000-0000-000000000001', 2);
insert into sale_cards (id, sale_id, board_id, spot, num, title)
  select pg_temp.cid(n), '5a1e0000-0000-0000-0000-000000000001',
         case when n <= 9 then 'b0a20000-0000-0000-0000-000000000001'::uuid else 'b0a20000-0000-0000-0000-000000000002'::uuid end,
         case when n <= 9 then n else n - 9 end, n, 'Card ' || n
    from generate_series(1, 12) n;
-- a sale that hasn't opened yet
insert into sales (id, name, opens_at, closes_at, published) values ('5a1e0000-0000-0000-0000-000000000002', 'Friday drop', now() + interval '1 day', now() + interval '4 days', true);
insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-000000000003', '5a1e0000-0000-0000-0000-000000000002', 1);
insert into sale_cards (id, sale_id, board_id, spot, num) values (pg_temp.cid(50), '5a1e0000-0000-0000-0000-000000000002', 'b0a20000-0000-0000-0000-000000000003', 1, 1);

\set ann  '''aaaaaaaa-0000-0000-0000-00000000000a'''
\set bob  '''bbbbbbbb-0000-0000-0000-00000000000b'''
\set cat  '''cccccccc-0000-0000-0000-00000000000c'''
\set adm  '''00000000-0000-0000-0000-00000000000a'''

-- 1. accounts
select pg_temp.as_user(:ann); select ensure_profile();
select pg_temp.as_user(:bob); select ensure_profile();
select pg_temp.as_user(:cat); select ensure_profile();
update profiles set is_vip = true where user_id = :cat;
select pg_temp.check((select count(*) from profiles) = 3 and (select spot from profiles where user_id = :ann) is null, 'profiles made on sign-in; no stacking spot until the first claim');
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d', '{"is_anonymous": true}');
select pg_temp.expect_error($q$select ensure_profile()$q$, 'account_required');

-- 2. letters: higher beats lower, same letter → first confirm wins
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(1), 'A');
select pg_temp.as_user(:bob);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(1), 'B')$q$, 'not_enough:A');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(1), 'A')$q$, 'not_enough:A');
select pg_temp.as_user(:ann);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(1), 'A')$q$, 'already_leading');
select pg_temp.check((select lead_letter from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 1) = 'A'
                 and (select lead_handle from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 1) = 'aaaa', 'card 1 shows A and the leader''s handle');
select pg_temp.check((select spot from profiles where user_id = :ann) = 'A1', 'first claimer gets stacking spot A1');

-- 3. raising: Bob takes card 2 with B, Ann tops it with A, Bob is bumped
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(2), 'B');
select pg_temp.check((select spot from profiles where user_id = :bob) = 'A2', 'second claimer gets A2');
select pg_temp.as_user(:ann); select claim_card(pg_temp.cid(2), 'A');
select pg_temp.as_user(:bob);
select pg_temp.check((select my_bumped from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 2), 'Bob sees he was bumped on card 2');
select pg_temp.check((select state from json_to_recordset((my_brick())->'claims') as x(state text, num int) where num = 2) = 'bumped', 'My Stack lists card 2 as bumped');
select pg_temp.check((select lead_letter = 'A' and not lead_mine from json_to_recordset((my_brick())->'claims') as x(lead_letter text, lead_mine boolean, num int) where num = 2), 'and says an A holds it, not Bob''s own claim');
select pg_temp.check((select being_claimed from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 2), 'others see "being claimed" during Ann''s countdown');

-- 4. the 3-2-1 undo, and the next in line
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(3), 'D');
select pg_temp.as_user(:cat);
select cancel_claim(((select claim_card(pg_temp.cid(3), 'B'))->>'claim_id')::uuid);
select pg_temp.check((select lead_letter from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 3) = 'D', 'after Cat cancels in the countdown, Bob''s D leads again');
select claim_card(pg_temp.cid(3), 'B');
select pg_temp.check((select lead_letter from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 3) = 'B', 'Cat''s B beats Bob''s D');
reset role; update claims set locks_at = now() - interval '1 second' where card_id = pg_temp.cid(3) and letter = 'B' and status = 'active';
select pg_temp.as_user(:cat);
select pg_temp.expect_error(format($q$select cancel_claim('%s')$q$, (select id from claims where card_id = pg_temp.cid(3) and letter = 'B' and status = 'active')), 'locked');

-- 5. C cleanup covers the board; only one C; D doesn't count once there's a C
select pg_temp.as_user(:bob); select claim_card(pg_temp.cid(4), 'C');
select pg_temp.as_user(:ann);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(6), 'C')$q$, 'c_taken');
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(7), 'D')$q$, 'c_taken');
select pg_temp.check((select lead_letter from brick_board('5a1e0000-0000-0000-0000-000000000001') where num = 8) = 'C', 'unclaimed cards on board 1 show Bob''s C cleanup');

-- 6. D: first D on a card wins (board 2 has no C)
select claim_card(pg_temp.cid(10), 'D');
select pg_temp.as_user(:bob);
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(10), 'D')$q$, 'not_enough:D');

-- 7. scheduled drop: nothing to claim (or see) before it opens
select pg_temp.expect_error(format($q$select claim_card('%s', 'A')$q$, pg_temp.cid(50)), 'not_open_yet');
select pg_temp.check((select count(*) from brick_board('5a1e0000-0000-0000-0000-000000000002')) = 0, 'cards stay hidden until the drop opens');
select pg_temp.check((select state from brick_sales() where name = 'Friday drop') = 'upcoming' and (select cards_posted from brick_sales() where name = 'Friday drop') = 1, 'Upcoming Releases lists the drop with its card count');

-- 8. VIP credit limit
update profiles set vip_limit_cents = 300 where user_id = :cat;
select pg_temp.as_user(:cat); select claim_card(pg_temp.cid(5), 'A');   -- 100 (card 3) + 200 = 300
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(6), 'B')$q$, 'vip_limit:300');

-- 9. close: winners, C cleanup, D, leftovers to the archive, draft invoices
reset role;
update claims set confirmed_at = confirmed_at - interval '1 minute', locks_at = locks_at - interval '1 minute';
update sales set closes_at = now() - interval '1 second' where id = '5a1e0000-0000-0000-0000-000000000001';
select close_due_sales();
select pg_temp.check((select string_agg(num || ':' || coalesce(p.handle, '-') || ':' || coalesce(win_letter, status), ',' order by num) from sale_cards c left join profiles p on p.user_id = c.winner where sale_id = '5a1e0000-0000-0000-0000-000000000001')
  = '1:aaaa:A,2:aaaa:A,3:cccc:B,4:bbbb:C,5:cccc:A,6:bbbb:C,7:bbbb:C,8:bbbb:C,9:bbbb:C,10:aaaa:D,11:-:archive,12:-:archive', 'close gives every card to the right buyer (C sweeps board 1, D wins card 10, 11–12 go to the archive)');
select pg_temp.check((select archive_cents from sale_cards where num = 11 and sale_id = '5a1e0000-0000-0000-0000-000000000001') = 200, 'leftovers keep the box price');
select pg_temp.check((select total_cents from invoices where user_id = :ann) = 450 + 1000 and (select deposit_cents from invoices where user_id = :ann) = 1000, 'Ann''s invoice: $4.50 of cards + $10 deposit');
select pg_temp.check((select total_cents from invoices where user_id = :bob) = 250 + 1000, 'Bob''s invoice: 5 cleanup cards at 50¢ + $10 deposit');
select pg_temp.check((select total_cents from invoices where user_id = :cat) = 300 and (select shipping_cents from invoices where user_id = :cat) = 0, 'Cat (VIP): no deposit, no shipping after one sale');
select pg_temp.check((select status from invoices where user_id = :ann) = 'draft', 'invoices start as drafts for review');
select pg_temp.as_user(:ann);
set role authenticated;
select pg_temp.check((select count(*) from invoices) = 0, 'buyers can''t see draft invoices');
reset role;
select pg_temp.expect_error($q$select claim_card(pg_temp.cid(11), 'A')$q$, 'closed');

-- 10. sent invoices: unpaid blocks non-VIPs from the next sale; paying unblocks
insert into sales (id, name, format, price_full_cents, per_board, opens_at, closes_at, published)
  values ('5a1e0000-0000-0000-0000-000000000003', '$30 singles', 'full', 3000, 1, now() - interval '1 hour', now() + interval '3 days', true);
insert into boards (id, sale_id, num) select ('b0a20000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, '5a1e0000-0000-0000-0000-000000000003', n from generate_series(1, 5) n;
insert into sale_cards (id, sale_id, board_id, spot, num, title)
  select pg_temp.cid(100 + n), '5a1e0000-0000-0000-0000-000000000003', ('b0a20000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 1, n, 'Single ' || n from generate_series(1, 5) n;
select pg_temp.as_user(:adm); select admin_send_invoices(array(select id from invoices));
select pg_temp.as_user(:ann);
select pg_temp.expect_error(format($q$select claim_card('%s', 'F')$q$, pg_temp.cid(101)), 'unpaid_invoice');
set role authenticated;
select pg_temp.check((select count(*) from invoices) = 1 and (select due_at from invoices) > now() + interval '6 days', 'Ann now sees her invoice, due in 7 days');
reset role;
select pg_temp.as_user(:adm); select admin_mark_invoice_paid((select id from invoices where user_id = :ann));
select pg_temp.as_user(:ann);
select pg_temp.expect_error(format($q$select claim_card('%s', 'A')$q$, pg_temp.cid(101)), 'bad_letter');
select claim_card(pg_temp.cid(101), 'F'); select claim_card(pg_temp.cid(102), 'F'); select claim_card(pg_temp.cid(103), 'F');
select pg_temp.as_user(:bob);
select pg_temp.expect_error(format($q$select claim_card('%s', 'F')$q$, pg_temp.cid(104)), 'unpaid_invoice');
update profiles set vip_limit_cents = 20000 where user_id = :cat;
select pg_temp.as_user(:cat); select claim_card(pg_temp.cid(104), 'F');      -- VIP: no need to pay between sales

-- 11. second sale: Ann passes $75 (deposit credited back), Cat (VIP) stays under $75 after two sales (pays $10 shipping)
reset role;
update claims set confirmed_at = confirmed_at - interval '1 minute', locks_at = locks_at - interval '1 minute';
update sales set closes_at = now() - interval '1 second' where id = '5a1e0000-0000-0000-0000-000000000003';
select close_due_sales();
select pg_temp.check((select total_cents from invoices where user_id = :ann and sale_id = '5a1e0000-0000-0000-0000-000000000003') = 9000 - 1000
                 and (select credit_cents from invoices where user_id = :ann and sale_id = '5a1e0000-0000-0000-0000-000000000003') = 1000, 'Ann reached $75: $90 of cards, $10 deposit credited back');
select pg_temp.check((select total_cents from invoices where user_id = :cat and sale_id = '5a1e0000-0000-0000-0000-000000000003') = 3000 + 1000, 'Cat (VIP) is under $75 after two sales: $30 + $10 shipping');
select pg_temp.check((select status from stacks where user_id = :ann) = 'ready' and (select sales_done from stacks where user_id = :ann) = 2, 'after two sales Ann''s stack is ready to ship');

-- 12. leftovers: Bob must pay first, then buys one into his stack
select pg_temp.as_user(:bob);
select pg_temp.expect_error(format($q$select buy_leftover('%s')$q$, pg_temp.cid(11)), 'unpaid_invoice');
select pg_temp.check((select count(*) from brick_archive('Card 11')) = 1 and (select cents from brick_archive('Card 11')) = 200, 'Card 11 is in the archive search at $2');
select pg_temp.as_user(:adm); select admin_mark_invoice_paid((select id from invoices where user_id = :bob));
select pg_temp.as_user(:bob); select buy_leftover(pg_temp.cid(11));
select pg_temp.check((select status from sale_cards where id = pg_temp.cid(11)) = 'archive_sold' and (select count(*) from brick_archive('Card 11')) = 0, 'Bob bought card 11 into his stack; it left the archive');

-- 13. imported X stack: matched by X handle, keeps its spot, no deposit
insert into imported_stacks (x_handle, spot, cards, total_cents) values ('danx', 'B7', '[{"label": "1983 Topps Nolan Ryan", "cents": 500}]', 500);
select pg_temp.as_user('eeeeeeee-0000-0000-0000-0000000000e1', '{"app_metadata": {"provider": "email"}, "user_metadata": {"user_name": "DanX"}}');
select ensure_profile();
select pg_temp.check((select x_handle from profiles where user_id = 'eeeeeeee-0000-0000-0000-0000000000e1') = '' and (select linked_user from imported_stacks where x_handle = 'danx') is null, 'an email account that calls itself DanX does not get Dan''s stack');
insert into auth.identities (user_id, provider, identity_data) values ('dddddddd-0000-0000-0000-00000000000d', 'x', '{"user_name": "DanX"}');
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d', '{"app_metadata": {"provider": "twitter"}, "user_metadata": {"user_name": "DanX"}}');
select ensure_profile();
select pg_temp.check((select x_handle from profiles where user_id = 'dddddddd-0000-0000-0000-00000000000d') = 'danx'
                 and (select spot from profiles where user_id = 'dddddddd-0000-0000-0000-00000000000d') = 'B7', 'signing in with X links the handle and keeps stacking spot B7');
select pg_temp.check(((my_brick())->'stacks'->0->>'won_cents')::int = 500 and (my_brick())->'stacks'->0->>'deposit_status' = 'waived', 'Dan''s open X stack and running total are waiting; deposit waived');

-- 14. stack ditcher: invoice void, deposit lost, cards back to the archive, account blocked
select pg_temp.as_user(:adm);
select admin_make_invoice((select id from stacks where user_id = :bob));
select admin_send_invoices(array(select id from invoices where user_id = :bob and status = 'draft'));
select admin_forfeit_stack((select id from stacks where user_id = :bob), true);
select pg_temp.check((select status from sale_cards where id = pg_temp.cid(11)) = 'archive' and (select blocked from profiles where user_id = :bob)
                 and (select deposit_status from stacks where user_id = :bob) = 'forfeited', 'forfeit puts unpaid cards back in the archive, keeps the deposit and blocks the buyer');

-- 15. late claim by hand, only for an unwon card
select admin_late_claim(pg_temp.cid(12), :ann, 'A');
select pg_temp.check((select winner from sale_cards where id = pg_temp.cid(12)) = :ann, 'seller adds a late claim on a card nobody won');
select pg_temp.expect_error(format($q$select admin_late_claim('%s', '%s', 'A')$q$, pg_temp.cid(1), 'bbbbbbbb-0000-0000-0000-00000000000b'), 'already_won');

-- 16. VIP is earned after enough paid stacks
update settings set vip_after_paid = 1;
select pg_temp.as_user(:adm); select admin_send_invoices(array(select id from invoices where user_id = :ann and status = 'draft'));
select admin_mark_invoice_paid((select id from invoices where user_id = :ann and sale_id = '5a1e0000-0000-0000-0000-000000000003'));
select pg_temp.check((select is_vip from profiles where user_id = :ann), 'Ann became a gold star VIP after a fully paid stack');

-- 17. buyers can't claim through the tables directly
select pg_temp.as_user(:cat);
set role authenticated;
select pg_temp.expect_error($q$insert into claims (sale_id, board_id, card_id, user_id, letter, cents, locks_at) values ('5a1e0000-0000-0000-0000-000000000002', 'b0a20000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000050', 'cccccccc-0000-0000-0000-00000000000c', 'A', 1, now())$q$, 'new row violates row-level security');
select pg_temp.check((select count(*) from sale_cards) = 0 and (select count(*) from stacks) = 1 and (select count(*) from claims where user_id <> 'cccccccc-0000-0000-0000-00000000000c') = 0, 'buyers can''t read card locations or other buyers'' claims and stacks');
update profiles set is_vip = true, blocked = false;
reset role;
select pg_temp.check((select is_vip from profiles where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b') = false and (select blocked from profiles where user_id = 'bbbbbbbb-0000-0000-0000-00000000000b'), 'buyers can''t make themselves VIP or unblock themselves');
set role authenticated;
reset role;

do $$ begin raise notice 'ALL BRICK TESTS PASSED'; end $$;
