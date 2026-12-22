-- Stores: each store login runs only its own store; the owner runs everything; Brick Room takes its fee.
-- Run after stubs.sql, schema.sql, brick.sql, seller_invites.sql and stores.sql.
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

-- the owner (no store), two stores, each with a login; a buyer
insert into admins (user_id) values ('0000000a-0000-0000-0000-000000000000');
insert into sellers (id, name, slug) values ('5e110000-0000-0000-0000-0000000000a1', 'Jordan''s Cards', 'jordan'), ('5e110000-0000-0000-0000-0000000000b2', 'Kai Breaks', 'kai');
insert into admins (user_id, seller_id) values ('0000000b-0000-0000-0000-000000000000', '5e110000-0000-0000-0000-0000000000a1'), ('0000000c-0000-0000-0000-000000000000', '5e110000-0000-0000-0000-0000000000b2');
insert into auth.users values ('0000000a-0000-0000-0000-000000000000', 'owner@example.com'), ('0000000b-0000-0000-0000-000000000000', 'jordan@example.com'), ('0000000c-0000-0000-0000-000000000000', 'kai@example.com');
insert into sales (id, seller_id, name, opens_at, closes_at, published) values
  ('5a1e0000-0000-0000-0000-0000000000a1', '5e110000-0000-0000-0000-0000000000a1', 'Jordan drop', now() - interval '1 hour', now() + interval '1 day', true),
  ('5a1e0000-0000-0000-0000-0000000000a2', '5e110000-0000-0000-0000-0000000000a1', 'Jordan draft', now() + interval '1 day', now() + interval '2 days', false),
  ('5a1e0000-0000-0000-0000-0000000000b1', '5e110000-0000-0000-0000-0000000000b2', 'Kai draft', now() + interval '1 day', now() + interval '2 days', false),
  ('5a1e0000-0000-0000-0000-0000000000c1', null, 'House drop', now() - interval '1 hour', now() + interval '1 day', true);
insert into boards (id, sale_id, num) values ('b0a20000-0000-0000-0000-0000000000a1', '5a1e0000-0000-0000-0000-0000000000a1', 1), ('b0a20000-0000-0000-0000-0000000000b1', '5a1e0000-0000-0000-0000-0000000000b1', 1);
insert into sale_cards (sale_id, board_id, spot, num, title) select '5a1e0000-0000-0000-0000-0000000000a1', 'b0a20000-0000-0000-0000-0000000000a1', n, n, 'J' || n from generate_series(1, 3) n;
insert into profiles (user_id, handle, email) values ('bbbbbbbb-0000-0000-0000-00000000000b', 'bob', 'bob@example.com'), ('cccccccc-0000-0000-0000-00000000000c', 'cat', 'cat@example.com');
insert into stacks (id, user_id, seller_id, code) values ('57ac0000-0000-0000-0000-0000000000a1', 'bbbbbbbb-0000-0000-0000-00000000000b', '5e110000-0000-0000-0000-0000000000a1', 'A1'),
                                                        ('57ac0000-0000-0000-0000-0000000000c1', 'cccccccc-0000-0000-0000-00000000000c', null, 'A2');
update sale_cards set status = 'won', winner = 'bbbbbbbb-0000-0000-0000-00000000000b', win_letter = 'A', win_cents = 1000, stack_id = '57ac0000-0000-0000-0000-0000000000a1' where sale_id = '5a1e0000-0000-0000-0000-0000000000a1';
select build_invoice('57ac0000-0000-0000-0000-0000000000a1', null, 'manual', false);
select build_invoice('57ac0000-0000-0000-0000-0000000000c1', null, 'manual', false);
insert into stack_items (stack_id, label, cents) values ('57ac0000-0000-0000-0000-0000000000c1', 'House card', 2000);
select build_invoice('57ac0000-0000-0000-0000-0000000000c1', null, 'manual', false);
update invoices set status = 'sent' where stack_id = '57ac0000-0000-0000-0000-0000000000a1';

-- fees (draft invoices don't count; sent and paid ones do)
select pg_temp.check((select fee_pct = 3 and fee_cents = 90 and seller_id = '5e110000-0000-0000-0000-0000000000a1' from invoices where stack_id = '57ac0000-0000-0000-0000-0000000000a1'), 'an invoice in Jordan''s store records the 3% fee on its $30 of cards ($0.90)');
select pg_temp.check((select bool_and(fee_cents = 0 and seller_id is null) from invoices where stack_id = '57ac0000-0000-0000-0000-0000000000c1'), 'the house store pays no fee');

-- Jordan's login sees only Jordan's store
set role authenticated; select pg_temp.as_user('0000000b-0000-0000-0000-000000000000');
select pg_temp.check(not is_admin() and is_staff() and my_store() = '5e110000-0000-0000-0000-0000000000a1', 'a store login is staff but not the owner');
select pg_temp.check((my_access()->>'owner')::boolean = false and my_access()->'store'->>'name' = 'Jordan''s Cards', 'my_access tells the dashboard which store this login runs');
select pg_temp.check((select count(*) from sales where not published) = 1 and (select count(*) from sales where name = 'Kai draft') = 0, 'Jordan sees his own draft but not Kai''s');
select pg_temp.check((select count(*) from brick_sales() where name = 'Kai draft') = 0 and (select count(*) from brick_sales() where name = 'Jordan draft') = 1, 'the sales list hides other stores'' drafts');
select pg_temp.check((select count(*) from admin_stacks()) = 1 and (select count(*) from admin_buyers()) = 1 and (select handle from admin_buyers()) = 'bob', 'Jordan''s stack dashboard and buyers list show only his store''s buyer');
select pg_temp.check((select count(*) from invoices) = 1 and (select count(*) from stacks) = 1, 'Jordan can''t read the house store''s invoices or stacks');
select pg_temp.check((select count(*) from profiles) = 1, 'Jordan can read only profiles of buyers in his store');
select pg_temp.expect_error($$ select admin_sale_detail('5a1e0000-0000-0000-0000-0000000000c1') $$, 'not_allowed');
select pg_temp.expect_error($$ select admin_stack_detail('57ac0000-0000-0000-0000-0000000000c1') $$, 'not_allowed');
select pg_temp.expect_error($$ select admin_make_invoice('57ac0000-0000-0000-0000-0000000000c1') $$, 'not_allowed');
select pg_temp.expect_error($$ select admin_mark_invoice_paid((select id from invoices where stack_id = '57ac0000-0000-0000-0000-0000000000c1' limit 1)) $$, 'not_allowed');
update sales set name = 'hacked' where id = '5a1e0000-0000-0000-0000-0000000000c1';
update sales set published = true where id = '5a1e0000-0000-0000-0000-0000000000b1';
select pg_temp.expect_error($$ insert into sales (name, opens_at, closes_at) values ('sneaky house sale', now(), now() + interval '1 day') $$, 'new row violates row-level security');
select pg_temp.expect_error($$ insert into sales (seller_id, name, opens_at, closes_at) values ('5e110000-0000-0000-0000-0000000000b2', 'in Kai''s name', now(), now() + interval '1 day') $$, 'new row violates row-level security');
select pg_temp.expect_error($$ insert into boards (sale_id, num) values ('5a1e0000-0000-0000-0000-0000000000b1', 9) $$, 'new row violates row-level security');
insert into sales (seller_id, name, opens_at, closes_at) values ('5e110000-0000-0000-0000-0000000000a1', 'Jordan new', now(), now() + interval '1 day');
update invoices set fee_pct = 0, seller_id = null where stack_id = '57ac0000-0000-0000-0000-0000000000a1';
update settings set platform_fee_pct = 0, shop_name = 'hacked' where id = 1;
update sellers set name = 'Kai hacked' where id = '5e110000-0000-0000-0000-0000000000b2';
update sellers set active = false where id = '5e110000-0000-0000-0000-0000000000a1';
select pg_temp.expect_error($$ update sellers set slug = 'brick' where id = '5e110000-0000-0000-0000-0000000000a1' $$, 'That web address is taken');
update sellers set name = 'Jordan''s Card Room', bio = 'Vintage football', slug = 'jordans-room' where id = '5e110000-0000-0000-0000-0000000000a1';
select pg_temp.expect_error($$ select record_fee_payment('5e110000-0000-0000-0000-0000000000a1', 90, 'nice try') $$, 'not_allowed');
select pg_temp.expect_error($$ select create_seller_invite('x', '', 'owner') $$, 'Only the owner');
select pg_temp.check((select count(*) = 1 and sum(owed_cents) = 90 from json_to_recordset(store_fees()) as x(owed_cents int)), 'Jordan sees only his own fee: $0.90 owed');
reset role;
select pg_temp.check((select name from sales where id = '5a1e0000-0000-0000-0000-0000000000c1') = 'House drop' and not (select published from sales where id = '5a1e0000-0000-0000-0000-0000000000b1'), 'Jordan can''t change the house store''s sale or publish Kai''s');
select pg_temp.check((select fee_pct = 3 and fee_cents = 90 and seller_id is not null from invoices where stack_id = '57ac0000-0000-0000-0000-0000000000a1'), 'a store can''t zero its own fee or move its invoice out of its store');
select pg_temp.check((select platform_fee_pct = 3 and shop_name <> 'hacked' from settings where id = 1), 'a store can''t change site settings or the fee rate');
select pg_temp.check((select name from sellers where slug = 'kai') = 'Kai Breaks' and (select name || '|' || bio || '|' || slug from sellers where id = '5e110000-0000-0000-0000-0000000000a1') = 'Jordan''s Card Room|Vintage football|jordans-room', 'a store can rename its own store and set its bio and web address, but not another store''s');
select pg_temp.check((select active from sellers where id = '5e110000-0000-0000-0000-0000000000a1'), 'a store can''t hide or un-hide itself (only the owner can)');
select pg_temp.check((select count(*) from sales where name = 'Jordan new') = 1, 'a store can create sales in its own store');

-- a store sells claims: Bob's claim on Jordan's card lands in Jordan's stack
-- buyers browse stores
set role anon; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '{}', false);
select pg_temp.check((select count(*) from sales) = 2, 'visitors see published sales only (row rules work for visitors)');
select pg_temp.check((select json_array_length(public_stores())) = 3 and (public_stores()->0->>'house')::boolean and (public_stores()->1->>'slug') = 'jordans-room' and (public_stores()->1->>'live')::int = 1,
  'the stores list has the house store first, then Jordan''s (1 live sale) and Kai''s');
select pg_temp.expect_error($$ select store_fees() $$, 'permission denied');
reset role;

-- the owner sees everything and records fee payments
set role authenticated; select pg_temp.as_user('0000000a-0000-0000-0000-000000000000');
select pg_temp.check(is_admin() and (my_access()->>'owner')::boolean, 'the owner login is the owner');
select pg_temp.check((select count(*) from admin_stacks()) = 2 and (select count(*) from admin_buyers()) = 2, 'the owner sees every store''s stacks and buyers');
select record_fee_payment('5e110000-0000-0000-0000-0000000000a1', 50, 'Venmo 12/16');
select pg_temp.check((select owed_cents from json_to_recordset(store_fees()) as x(seller_id uuid, owed_cents int) where seller_id = '5e110000-0000-0000-0000-0000000000a1') = 40, 'after a $0.50 fee payment Jordan owes $0.40');
-- invites for a new store
select pg_temp.check(length(create_seller_invite('Rae', '', 'store', null, 'Rae''s Rookies')) = 64, 'the owner makes an invite that creates a new store');
reset role;
select code as rae_code from seller_invites where name = 'Rae' \gset
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d');
set role authenticated;
select claim_seller_invite(:'rae_code');
reset role;
select pg_temp.check((select s.name || '|' || s.slug from admins a join sellers s on s.id = a.seller_id where a.user_id = 'dddddddd-0000-0000-0000-00000000000d') = 'Rae''s Rookies|rae-s-rookies', 'using the invite creates Rae''s store and ties her login to it');

-- removing sales
select id as sold_sale from sales s where exists (select 1 from sale_cards c where c.sale_id = s.id and c.winner is not null) limit 1 \gset
update sales set opens_at = now() - interval '2 days', closes_at = now() - interval '1 day', status = 'closed', published = true where id = :'sold_sale';
create temp table before_rm as select id, stack_id, win_cents from sale_cards where sale_id = :'sold_sale' and winner is not null;
insert into sales (name, opens_at, closes_at, published) values ('rm live', now() - interval '1 hour', now() + interval '1 hour', true), ('rm draft', now(), now() + interval '1 hour', false);
select id as live_sale from sales where name = 'rm live' \gset
select id as draft_sale from sales where name = 'rm draft' \gset
select pg_temp.as_user('dddddddd-0000-0000-0000-00000000000d');
select pg_temp.expect_error(format('select remove_sale(%L)', :'live_sale'), 'not_allowed');
select user_id as own from admins where seller_id is null limit 1 \gset
select pg_temp.as_user(:'own');
select pg_temp.expect_error(format('select remove_sale(%L)', :'live_sale'), 'still_running');
select pg_temp.check(remove_sale(:'draft_sale') = 'deleted', 'a sale nobody touched is deleted');
select pg_temp.check(remove_sale(:'sold_sale') = 'hidden', 'a sale with buyers is hidden instead');
select pg_temp.check(not exists (select 1 from brick_sales() where id = :'sold_sale') and not exists (select 1 from sale_covers() where sale_id = :'sold_sale') and not exists (select 1 from sale_cards where sale_id = :'sold_sale' and status in ('open', 'archive')), 'a removed sale and its leftovers are off the site');
select pg_temp.check((select count(*) from before_rm) > 0 and not exists (select 1 from before_rm b join sale_cards c on c.id = b.id where c.stack_id is distinct from b.stack_id or c.win_cents is distinct from b.win_cents or c.winner is null), 'buyers keep the cards they won');

do $$ begin raise notice 'ALL STORE TESTS PASSED'; end $$;
