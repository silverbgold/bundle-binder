-- Sellers can't claim in their own sales, but can everywhere else.
\set ON_ERROR_STOP 1
insert into auth.users (id) values ('a0000000-0000-0000-0000-000000000001'), ('a0000000-0000-0000-0000-000000000002'), ('a0000000-0000-0000-0000-000000000003');
insert into sellers (id, name, slug) values ('b0000000-0000-0000-0000-000000000001', 'Sam Cards', 'sam-cards');
insert into admins (user_id, seller_id) values ('a0000000-0000-0000-0000-000000000001', null), ('a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001');
insert into sales (id, name, format, per_board, opens_at, closes_at, published, seller_id) values
  ('c0000000-0000-0000-0000-000000000001', 'House', 'split', 9, now() - interval '1 hour', now() + interval '1 day', true, null),
  ('c0000000-0000-0000-0000-000000000002', 'Sam', 'split', 9, now() - interval '1 hour', now() + interval '1 day', true, 'b0000000-0000-0000-0000-000000000001');
insert into boards (id, sale_id, num) select ('d0000000-0000-0000-0000-00000000000' || n)::uuid, ('c0000000-0000-0000-0000-00000000000' || n)::uuid, 1 from generate_series(1, 2) n;
insert into sale_cards (id, sale_id, board_id, spot, num, title)
  select ('e0000000-0000-0000-0000-0000000000' || b || n)::uuid, ('c0000000-0000-0000-0000-00000000000' || b)::uuid, ('d0000000-0000-0000-0000-00000000000' || b)::uuid, n, n, 'Card' from generate_series(1, 2) b, generate_series(1, 3) n;
insert into profiles (user_id, handle, email) select ('a0000000-0000-0000-0000-00000000000' || n)::uuid, 'u' || n, 'u' || n || '@example.com' from generate_series(1, 3) n;

create or replace function pg_temp.try(who int, card int) returns text language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000' || who, false);
  perform claim_card(('e0000000-0000-0000-0000-0000000000' || card)::uuid, 'A'); return 'ok';
exception when others then return sqlerrm; end $$;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'FAIL %', what; end if; raise notice 'ok   %', what; end $$;

select pg_temp.check(pg_temp.try(1, 11) = 'own_sale', 'an owner can''t claim in Brick Room''s own sale');
select pg_temp.check(pg_temp.try(1, 21) = 'ok', 'an owner can claim in another store''s sale');
select pg_temp.check(pg_temp.try(2, 22) = 'own_sale', 'a store seller can''t claim in their own store''s sale');
select pg_temp.check(pg_temp.try(2, 12) = 'ok', 'a store seller can claim in someone else''s sale');
select pg_temp.check(pg_temp.try(3, 13) = 'ok' and pg_temp.try(3, 23) = 'ok', 'buyers claim everywhere as before');
select pg_temp.check((select count(*) from claims) = 4 and not exists (select 1 from stacks where user_id = 'a0000000-0000-0000-0000-000000000001' and seller_id is null), 'a blocked try leaves nothing behind');
do $$ begin raise notice 'ALL OWN CLAIM TESTS PASSED'; end $$;
