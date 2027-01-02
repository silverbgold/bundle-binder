-- round7.sql must give the same answers as the slower versions it replaces (kept here as old_*), on random claims in every sale format.
\set ON_ERROR_STOP on
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u::text, false), set_config('request.jwt.claims', jsonb_build_object('sub', u, 'is_anonymous', false)::text, false) $$;
select setseed(0.42);
insert into profiles (user_id, handle) select ('00000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'buyer' || g from generate_series(1, 12) g;
insert into sales (id, name, format, per_board, price_a_cents, opens_at, closes_at, published) select ('5a1e0000-0000-0000-0000-00000000000' || n)::uuid, f, f, 9, 200, now() - interval '1 hour', now() + interval '1 day', true
  from unnest(array['full','ab','abc','abck','split']) with ordinality t(f, n);
insert into boards (id, sale_id, num) select gen_random_uuid(), s.id, b from sales s, generate_series(1, 20) b;
insert into sale_cards (id, sale_id, board_id, spot, num, front_path) select gen_random_uuid(), b.sale_id, b.id, p, (b.num - 1) * 9 + p, 'cards/x.jpg' from boards b, generate_series(1, 9) p;
insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at, status)
  select c.sale_id, c.board_id, c.id, ('00000000-0000-0000-0000-0000000000' || lpad((1 + floor(random() * 12))::int::text, 2, '0'))::uuid, l.letter, 50, now() - random() * interval '50 minutes', now(),
         (array['active','active','active','won','lost','cancelled'])[1 + floor(random() * 6)::int]
    from sale_cards c join sales s on s.id = c.sale_id, lateral unnest(format_letters(s.format)) l(letter), generate_series(1, 2) where random() < case when is_cleanup(s.format, l.letter) then 0.06 else 0.3 end
  on conflict do nothing;
update sale_cards set status = 'won', winner = (select user_id from profiles order by user_id limit 1) where random() < 0.1;
select pg_temp.check((select count(*) from claims) > 800, 'random claims in every format');
select pg_temp.check(not exists (select 1 from sale_cards c left join sale_leaders(c.sale_id) l on l.card_id = c.id where l.claim_id is distinct from (card_leader(c.id)).id), 'sale_leaders agrees with card_leader on every card');
select pg_temp.check(not exists (select 1 from profiles p, claims k left join lateral (select claim_id from user_leaders(k.user_id) u where u.card_id = k.card_id) l on true where k.user_id = p.user_id and k.status = 'active' and l.claim_id is distinct from (card_leader(k.card_id)).id), 'user_leaders does too');
do $$ declare u uuid; s uuid; n int; begin
  for u in select user_id from profiles union all select null loop
    perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false), set_config('request.jwt.claims', case when u is null then '{}' else jsonb_build_object('sub', u)::text end, false);
    for s in select id from sales loop
      select count(*) into n from ((select to_jsonb(x) - 'server_now' from brick_board(s) x except select to_jsonb(x) - 'server_now' from old_brick_board(s) x) union all (select to_jsonb(x) - 'server_now' from old_brick_board(s) x except select to_jsonb(x) - 'server_now' from brick_board(s) x)) d;
      if n > 0 then raise exception 'FAIL: brick_board differs for % in %', u, s; end if;
    end loop;
    if u is not null then
      if (my_brick()::jsonb - 'server_now') is distinct from (old_my_brick()::jsonb - 'server_now') then raise exception 'FAIL: my_brick differs for %', u; end if;
      if buyer_exposure(u) <> old_buyer_exposure(u) then raise exception 'FAIL: buyer_exposure differs for %', u; end if;
    end if;
  end loop;
  raise notice 'ok  brick_board, my_brick and buyer_exposure match the old ones for every buyer and sale';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
create temp table v as select live_version('5a1e0000-0000-0000-0000-000000000004') a;
select pg_temp.check((select a::text from v) = live_version('5a1e0000-0000-0000-0000-000000000004')::text, 'the version stays the same while nothing happens');
update claims set status = 'cancelled' where id = (select id from claims where sale_id = '5a1e0000-0000-0000-0000-000000000004' and status = 'active' and user_id = '00000000-0000-0000-0000-000000000001' limit 1);
select pg_temp.check((select a->>'board' <> live_version('5a1e0000-0000-0000-0000-000000000004')->>'board' and a->>'mine' <> live_version()->>'mine' from v), 'and changes with a claim or a cancel');
select pg_temp.check(not has_function_privilege('authenticated', 'sale_leaders(uuid)', 'execute') and not has_function_privilege('authenticated', 'buyer_exposure(uuid)', 'execute') and not has_function_privilege('anon', 'my_brick()', 'execute') and has_function_privilege('anon', 'brick_board(uuid)', 'execute'), 'who may call what is unchanged');
do $$ begin raise notice 'ALL ROUND 7 TESTS PASSED'; end $$;
