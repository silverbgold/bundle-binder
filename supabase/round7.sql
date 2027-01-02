-- Speed. Open boards asked card_leader() about every card, one at a time, for every buyer, every 3 seconds; a busy opening overloaded the database.
-- These give the same answers in one pass, and live_version() lets a page ask "did anything change?" before loading it all again.
-- No rule changes. Run after round6.sql. Safe to run more than once. card_leader() still decides single cards: keep the order here the same as there.
create index if not exists claims_sale_idx on claims (sale_id, status);

-- who leads each card of a sale (cards nobody leads are left out)
create or replace function sale_leaders(p_sale uuid) returns table (card_id uuid, claim_id uuid, user_id uuid, letter text, locks_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  with cs as (select c.id, c.board_id, s.format from sale_cards c join sales s on s.id = c.sale_id where c.sale_id = p_sale),
  own as (select distinct on (k.card_id) k.* from cs join claims k on k.card_id = cs.id
           where k.status in ('active','won') and k.letter in ('F','A','B','C') and not (k.letter = 'C' and cs.format = 'split')
           order by k.card_id, case k.letter when 'B' then 2 when 'C' then 3 else 1 end, k.confirmed_at),
  cl as (select distinct on (k.board_id) k.* from (select distinct board_id, format from cs) b join claims k on k.board_id = b.board_id
          where k.status in ('active','won') and (k.letter = 'K' or (k.letter = 'C' and b.format = 'split')) order by k.board_id, k.confirmed_at),
  d as (select distinct on (k.card_id) k.* from cs join claims k on k.card_id = cs.id where k.status in ('active','won') and k.letter = 'D' order by k.card_id, k.confirmed_at)
  select cs.id, x.id, x.user_id, x.letter, x.locks_at, x.status
    from cs left join own on own.card_id = cs.id left join cl on cl.board_id = cs.board_id left join d on d.card_id = cs.id
    cross join lateral (select own.id, own.user_id, own.letter, own.locks_at, own.status where own.id is not null
      union all select cl.id, cl.user_id, cl.letter, cl.locks_at, cl.status where own.id is null and cl.id is not null
      union all select d.id, d.user_id, d.letter, d.locks_at, d.status where own.id is null and cl.id is null and d.id is not null) x
$$;

-- who leads each card a buyer has an active claim on
create or replace function user_leaders(p_user uuid) returns table (card_id uuid, claim_id uuid, user_id uuid, letter text, locks_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  with cs as (select distinct c.id, c.board_id, s.format from claims m join sale_cards c on c.id = m.card_id join sales s on s.id = m.sale_id where m.user_id = p_user and m.status = 'active' and s.status = 'active'),
  own as (select distinct on (k.card_id) k.* from cs join claims k on k.card_id = cs.id
           where k.status in ('active','won') and k.letter in ('F','A','B','C') and not (k.letter = 'C' and cs.format = 'split')
           order by k.card_id, case k.letter when 'B' then 2 when 'C' then 3 else 1 end, k.confirmed_at),
  cl as (select distinct on (k.board_id) k.* from (select distinct board_id, format from cs) b join claims k on k.board_id = b.board_id
          where k.status in ('active','won') and (k.letter = 'K' or (k.letter = 'C' and b.format = 'split')) order by k.board_id, k.confirmed_at),
  d as (select distinct on (k.card_id) k.* from cs join claims k on k.card_id = cs.id where k.status in ('active','won') and k.letter = 'D' order by k.card_id, k.confirmed_at)
  select cs.id, x.id, x.user_id, x.letter, x.locks_at, x.status
    from cs left join own on own.card_id = cs.id left join cl on cl.board_id = cs.board_id left join d on d.card_id = cs.id
    cross join lateral (select own.id, own.user_id, own.letter, own.locks_at, own.status where own.id is not null
      union all select cl.id, cl.user_id, cl.letter, cl.locks_at, cl.status where own.id is null and cl.id is not null
      union all select d.id, d.user_id, d.letter, d.locks_at, d.status where own.id is null and cl.id is null and d.id is not null) x
$$;

-- same as round2.sql, with sale_leaders
create or replace function brick_board(p_sale uuid) returns table (
  card_id uuid, board_id uuid, board_num int, spot int, num int, front text, back text, title text,
  lead_letter text, lead_handle text, lead_mine boolean, being_claimed boolean, locks_at timestamptz,
  my_letter text, my_claim uuid, my_locks_at timestamptz, my_bumped boolean, board_c_handle text, board_c_mine boolean,
  status text, win_letter text, winner_handle text, server_now timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare s sales; me uuid := auth.uid();
begin
  select * into s from sales where id = p_sale;
  if not found or (not s.published and not can_store(s.seller_id)) then return; end if;
  if now() < s.opens_at and not can_store(s.seller_id) then return; end if;
  return query
  with cards as (select c.*, b.num as bnum from sale_cards c join boards b on b.id = c.board_id where c.sale_id = p_sale),
  led as (select * from sale_leaders(p_sale)),
  bc as (select distinct on (k.board_id) k.board_id, k.user_id from claims k where k.sale_id = p_sale and is_cleanup(s.format, k.letter) and k.status in ('active','won') order by k.board_id, k.confirmed_at),
  my as (select distinct on (k.card_id) k.card_id, k.id, k.letter, k.locks_at from claims k
          where k.sale_id = p_sale and k.user_id = me and k.status in ('active','won') and not is_cleanup(s.format, k.letter)
          order by k.card_id, letter_rank(k.letter), k.confirmed_at)
  select c.id, c.board_id, c.bnum, c.spot, c.num, c.front_path, c.back_path, c.title,
         led.letter, lp.handle, led.user_id = me, coalesce(led.locks_at > clock_timestamp() and led.status = 'active', false), led.locks_at,
         my.letter, my.id, my.locks_at, (my.id is not null and led.claim_id is distinct from my.id),
         bp.handle, bc.user_id = me,
         c.status, c.win_letter, wp.handle, clock_timestamp()
    from cards c left join led on led.card_id = c.id
    left join profiles lp on lp.user_id = led.user_id
    left join bc on bc.board_id = c.board_id left join profiles bp on bp.user_id = bc.user_id
    left join my on my.card_id = c.id
    left join profiles wp on wp.user_id = c.winner
   order by c.num;
end $$;

-- same as brick.sql, with user_leaders
create or replace function buyer_exposure(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(total_cents) from invoices where user_id = p_user and status = 'sent'), 0)
       + coalesce((select sum(k.cents) from claims k join sales s on s.id = k.sale_id join user_leaders(p_user) l on l.card_id = k.card_id
                    where k.user_id = p_user and k.status = 'active' and s.status = 'active' and l.claim_id = k.id), 0)
$$;

-- same as round2.sql, with user_leaders
create or replace function my_brick() returns json
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); p profiles; cfg settings := settings_row(); r json;
begin
  if me is null then return null; end if;
  select * into p from profiles where user_id = me;
  if not found then return null; end if;
  select json_build_object(
    'profile', to_json(p),
    'vip_limit_cents', case when p.is_vip then coalesce(p.vip_limit_cents, cfg.vip_limit_cents) end,
    'exposure_cents', buyer_exposure(me),
    'settings', json_build_object('deposit_cents', cfg.deposit_cents, 'free_ship_cents', cfg.free_ship_cents, 'pay_window_days', cfg.pay_window_days,
                                  'carry_days', cfg.carry_days, 'pay', cfg.pay, 'brick_name', cfg.brick_name),
    'alerts_unread', (select count(*) from buyer_alerts a where a.user_id = me and a.read_at is null),
    'stacks', coalesce((select json_agg(json_build_object(
        'id', st.id, 'code', st.code, 'status', st.status, 'deposit_status', st.deposit_status, 'deposit_cents', st.deposit_cents,
        'sales_done', st.sales_done, 'imported', st.imported, 'seller_id', st.seller_id, 'seller_name', sl.name, 'opened_at', st.opened_at,
        'carry_until', case when not p.is_vip then st.opened_at + make_interval(days => cfg.carry_days) end,
        'paid_ahead_cents', coalesce((select sum(cents) from stack_items i where i.stack_id = st.id and i.paid), 0),
        'won_cents', coalesce((select sum(win_cents) from sale_cards c where c.stack_id = st.id and c.status in ('won','archive_sold')), 0)
                   + coalesce((select sum(cents) from stack_items i where i.stack_id = st.id), 0),
        'items', coalesce((select json_agg(json_build_object('label', i.label, 'cents', i.cents, 'paid', i.paid) order by i.created_at) from stack_items i where i.stack_id = st.id), '[]'::json),
        'won', coalesce((select json_agg(json_build_object('card_id', c.id, 'sale', s2.name, 'post', b.num, 'num', c.num, 'letter', c.win_letter, 'cents', c.win_cents, 'front', c.front_path, 'title', c.title) order by s2.closes_at, c.num)
                  from sale_cards c join sales s2 on s2.id = c.sale_id join boards b on b.id = c.board_id where c.stack_id = st.id and c.status in ('won','archive_sold')), '[]'::json)
      ) order by st.opened_at desc) from stacks st left join sellers sl on sl.id = st.seller_id
      where st.user_id = me and (st.status in ('open','ship_requested','ready') or st.opened_at > now() - interval '120 days')), '[]'::json),
    'claims', coalesce((select json_agg(x order by x.confirmed_at desc) from (
        select k.id, k.letter, k.cents, k.confirmed_at, k.locks_at, k.card_id, c.num, b.num as post, c.front_path as front, c.title,
               s.id as sale_id, s.name as sale, s.closes_at, s.seller_id, sale_state(s) as sale_state,
               is_cleanup(s.format, k.letter) as cleanup,
               case when ld.claim_id = k.id then 'leading' else 'bumped' end as state,
               ld.letter as lead_letter, ld.user_id = me as lead_mine, coalesce(lf.n, 0) as c_cards
          from claims k join sale_cards c on c.id = k.card_id join boards b on b.id = k.board_id join sales s on s.id = k.sale_id
               left join user_leaders(me) ld on ld.card_id = k.card_id
               left join (select c2.board_id, count(*)::int as n from sale_cards c2 join sales s2 on s2.id = c2.sale_id
                           where c2.status = 'open' and c2.board_id in (select k3.board_id from claims k3 where k3.user_id = me and k3.status = 'active')
                             and not exists (select 1 from claims k2 where k2.card_id = c2.id and k2.status = 'active' and not (k2.letter in ('K','D') or (k2.letter = 'C' and s2.format = 'split')))
                           group by c2.board_id) lf on lf.board_id = k.board_id
         where k.user_id = me and k.status = 'active' and s.status = 'active') x), '[]'::json),
    'invoices', coalesce((select json_agg(i order by i.created_at desc) from (select * from invoices where user_id = me and status <> 'draft') i), '[]'::json),
    'server_now', clock_timestamp()
  ) into r;
  return r;
end $$;

-- Two short codes that change when the board, or anything in this buyer's Brick, changes.
create or replace function live_version(p_sale uuid default null) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'board', (select md5(concat_ws('|', s.status, s.closes_at, sale_state(s), (select concat_ws('|', count(*), count(*) filter (where k.status = 'active'), count(*) filter (where k.status = 'won'), max(k.confirmed_at)) from claims k where k.sale_id = s.id),
                (select count(*) from sale_cards c where c.sale_id = s.id and c.status <> 'open'))) from sales s where s.id = p_sale and s.published),
    'mine', case when auth.uid() is not null then md5(concat_ws('|',
        (select concat_ws('|', count(*), count(*) filter (where k.status = 'active'), count(*) filter (where k.status = 'won'), max(k.confirmed_at)) from claims k
          where k.board_id in (select m.board_id from claims m where m.user_id = auth.uid() and m.status = 'active')),
        (select concat_ws('|', count(*), count(*) filter (where k.status = 'active'), max(k.confirmed_at)) from claims k where k.user_id = auth.uid()),
        (select concat_ws('|', count(*), count(*) filter (where a.read_at is null), max(a.created_at)) from buyer_alerts a where a.user_id = auth.uid()),
        (select string_agg(md5(i::text), '' order by i.id) from invoices i where i.user_id = auth.uid()),
        (select string_agg(md5(t::text), '' order by t.id) from stacks t where t.user_id = auth.uid()),
        (select md5(p::text) from profiles p where p.user_id = auth.uid()))) end) $$;

revoke all on function sale_leaders(uuid), user_leaders(uuid), buyer_exposure(uuid) from public, anon, authenticated;
revoke all on function my_brick(), live_version(uuid), brick_board(uuid) from public;
revoke all on function my_brick() from anon;
grant execute on function brick_board(uuid), live_version(uuid) to anon, authenticated;
grant execute on function my_brick() to authenticated;
