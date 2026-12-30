-- run on the round 4 test database
begin;
insert into sales (id, name, format, per_board, opens_at, closes_at, published, removed_at) select ('5a1e0000-0000-0000-0000-0000000000c' || n)::uuid, 'P' || n, 'ab', 1, now() + interval '1 hour', now() + interval '1 day', n <> 2, case when n = 3 then now() end from generate_series(1, 3) n;
insert into boards (id, sale_id, num) select ('b0a20000-0000-0000-0000-0000000000c' || n)::uuid, ('5a1e0000-0000-0000-0000-0000000000c' || n)::uuid, 1 from generate_series(1, 3) n;
insert into sale_cards (sale_id, board_id, spot, num, front_path) select ('5a1e0000-0000-0000-0000-0000000000c' || n)::uuid, ('b0a20000-0000-0000-0000-0000000000c' || n)::uuid, k, k, 'cards/0000000' || n || '-0000-0000-0000-000000000000.jpg#box=0,0,1,1,1' from generate_series(1, 3) n, generate_series(1, 2) k;
set local role anon;
do $$ declare a text[] := (select array(select p from unnest(photos_to_copy()) p where p like 'cards/0000000_-0000-0000-0000-000000000000.jpg')); begin
  if a <> array['cards/00000001-0000-0000-0000-000000000000.jpg'] then raise exception 'FAIL photos_to_copy: %', a; end if;
  raise notice 'ok  upcoming published photos once each; no drafts, no removed sales'; raise notice 'ALL ROUND 5 TESTS PASSED'; end $$;
rollback;
