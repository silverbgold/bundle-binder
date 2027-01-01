-- Canceling a claim tapped by mistake, and card details behind an info icon. Run after round5.sql. Safe to run more than once.

-- ───────────────────────────── canceling a claim ─────────────────────────────
-- A buyer can cancel their own claim for 30 seconds, 10 times in all. An owner can start someone's count over after talking to them.
create table if not exists claim_cancels (
  id bigint generated always as identity primary key, claim_id uuid not null unique, user_id uuid not null, sale_id uuid not null, card_id uuid not null, letter text not null,
  at timestamptz not null default now(), cleared_at timestamptz);
create index if not exists claim_cancels_user on claim_cancels (user_id) where cleared_at is null;
alter table claim_cancels enable row level security;   -- only through the functions below
revoke all on claim_cancels from public, anon, authenticated;
create or replace function cancel_rules(out secs int, out most int) language sql immutable set search_path = public as $$ select 30, 10 $$;
create or replace function cancels_used(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from claim_cancels where user_id = p_user and cleared_at is null $$;

-- the tally, plus the claims that can still be canceled right now
create or replace function my_cancels() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('used', cancels_used(auth.uid()), 'max', r.most, 'seconds', r.secs, 'recent', case when cancels_used(auth.uid()) >= r.most then '[]'::json else coalesce((
      select json_agg(json_build_object('id', k.id, 'card_id', k.card_id, 'num', c.num, 'letter', k.letter, 'cleanup', is_cleanup(s.format, k.letter), 'cents', k.cents,
               'left_ms', greatest(0, floor(extract(epoch from k.confirmed_at + make_interval(secs => r.secs) - clock_timestamp()) * 1000))) order by k.confirmed_at desc)
        from claims k join sale_cards c on c.id = k.card_id join sales s on s.id = k.sale_id
       where k.user_id = auth.uid() and k.status = 'active' and k.confirmed_at > clock_timestamp() - make_interval(secs => r.secs) and s.status <> 'closed' and now() < s.closes_at), '[]'::json) end)
    from cancel_rules() r where auth.uid() is not null $$;

create or replace function undo_claim(p_claim uuid) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); k claims; s sales; r record; old buyer_alerts; lead claims; n int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into k from claims where id = p_claim and user_id = me;
  if not found then raise exception 'not_found'; end if;
  select * into s from sales where id = k.sale_id for update;   -- the same lock a claim takes
  perform 1 from profiles where user_id = me for update;          -- one cancel at a time per buyer, so nobody gets past the limit
  select * into k from claims where id = p_claim;
  select * into r from cancel_rules();
  if k.status = 'cancelled' then return my_cancels(); end if;     -- a double tap counts once
  if k.status <> 'active' or s.status = 'closed' or clock_timestamp() >= s.closes_at then raise exception 'closed'; end if;
  if cancels_used(me) >= r.most then raise exception 'cancel_limit'; end if;
  if clock_timestamp() > k.confirmed_at + make_interval(secs => r.secs + 2) then raise exception 'cancel_late'; end if;   -- 2 extra seconds for a slow connection
  update claims set status = 'cancelled' where id = k.id;         -- whoever led before leads again by themselves
  insert into claim_cancels (claim_id, user_id, sale_id, card_id, letter) values (k.id, me, k.sale_id, k.card_id, k.letter);
  -- the buyer who was told "you were outbid": take it back, or if an email already went out, tell them they lead again
  delete from buyer_alerts where kind = 'outbid' and ref = k.id returning * into old;
  lead := card_leader(k.card_id);
  if old.emailed_at is not null and lead.user_id = old.user_id then
    select num into n from sale_cards where id = k.card_id;
    perform add_alert(old.user_id, 'outbid', k.id, s.id, k.card_id, 'You’re leading card #' || n || ' again', 'The claim that beat yours in ' || s.name || ' was canceled.');
  end if;
  return my_cancels();
end $$;

-- Bounties: a full price claim wins the prize once it can't be canceled any more. Otherwise a buyer could claim, see whether the card
-- hides a prize, and cancel. Claims still inside the 30 seconds when the sale closes win it at the close (bounty_on_win).
create or replace function bounty_on_claim() returns trigger
language plpgsql security definer set search_path = public as $$ begin return new; end $$;
create or replace function award_due_bounties() returns int
language plpgsql volatile security definer set search_path = public as $$
declare x record; n int := 0;
begin
  for x in select b.card_id, b.sale_id from bounties b where b.winner is null and exists (select 1 from claims k, cancel_rules() r where k.card_id = b.card_id and k.status = 'active' and k.letter in ('F','A') and k.confirmed_at < clock_timestamp() - make_interval(secs => r.secs + 3)) loop
    perform 1 from sales where id = x.sale_id for update;
    declare k claims; begin
      k := card_leader(x.card_id);
      if k.status = 'active' and k.letter in ('F','A') then perform award_bounty(x.card_id, k.user_id, 'full'); n := n + 1; end if;
    end;
  end loop;
  return n;
end $$;

-- what sellers see: everyone in their store who has canceled, most first, with the last few cancels
create or replace function admin_cancels() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  return coalesce((select json_agg(json_build_object('user_id', u.user_id, 'handle', p.handle, 'used', u.used, 'total', u.total, 'max', r.most, 'last', (
        select json_agg(json_build_object('num', c.num, 'sale', s.name, 'letter', l.letter, 'at', l.at) order by l.at desc) from
          (select * from claim_cancels x where x.user_id = u.user_id and can_store(store_of_sale(x.sale_id)) order by x.at desc limit 10) l join sale_cards c on c.id = l.card_id join sales s on s.id = l.sale_id)) order by u.used desc, u.total desc, p.handle)
    from (select user_id, count(*) filter (where cleared_at is null)::int used, count(*)::int total from claim_cancels group by user_id) u
    join profiles p on p.user_id = u.user_id cross join cancel_rules() r where is_admin() or buyer_in_my_store(u.user_id)), '[]'::json);
end $$;
create or replace function admin_reset_cancels(p_user uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  update claim_cancels set cleared_at = now() where user_id = p_user and cleared_at is null;
end $$;

-- ───────────────────────────── card details ─────────────────────────────
alter table sale_cards add column if not exists info jsonb;   -- {player, year, set, number, parallel}, only the ones known

create or replace function info_title(i jsonb) returns text language sql immutable set search_path = public as $$
  select coalesce(concat_ws(' ', nullif(i->>'year', ''), nullif(i->>'set', ''), nullif(i->>'player', ''), case when i->>'number' <> '' then '#' || ltrim(i->>'number', '#') end, nullif(i->>'parallel', '')), '') $$;

-- p_rows: [{board, spot, player, year, set, number, parallel, back}]. Each row replaces that card's details; a row without a back keeps the one it has,
-- and cards not listed aren't touched. Returns how many cards changed. Nothing is saved if any row is wrong.
create or replace function admin_set_card_info(p_sale uuid, p_rows jsonb) returns int
language plpgsql volatile security definer set search_path = public as $$
declare r jsonb; c sale_cards; i jsonb; bk text; f text; v text; n int := 0;
begin
  if not exists (select 1 from sales where id = p_sale) or not can_store(store_of_sale(p_sale)) then raise exception 'not_allowed'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'bad_rows'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select x.* into c from sale_cards x join boards b on b.id = x.board_id where x.sale_id = p_sale and b.num = (r->>'board')::int and x.spot = (r->>'spot')::int for update of x;
    if not found then raise exception 'no_card:% %', r->>'board', r->>'spot'; end if;
    i := '{}';
    foreach f in array array['player','year','set','number','parallel'] loop
      v := trim(coalesce(r->>f, '')); if length(v) > 120 then raise exception 'too_long:% %', r->>'board', r->>'spot'; end if;
      if v <> '' then i := i || jsonb_build_object(f, v); end if;
    end loop;
    bk := trim(coalesce(r->>'back', ''));
    if bk <> '' and (bk !~ '^(cards/[0-9a-zA-Z-]+\.jpg|https://[^\s"<>]+)$' or length(bk) > 1000) then raise exception 'bad_back:% %', r->>'board', r->>'spot'; end if;
    update sale_cards set info = nullif(i, '{}'), back_path = coalesce(nullif(bk, ''), back_path),
           title = case when coalesce(c.title, '') in ('', info_title(c.info)) then info_title(i) else c.title end where id = c.id;   -- a title typed by hand stays
    n := n + 1;
  end loop;
  return n;
end $$;

-- buyers get the details when they get the cards, not before the sale opens
create or replace function sale_card_info(p_sale uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_object_agg(c.id, c.info), '{}'::json) from sales s join sale_cards c on c.sale_id = s.id
   where s.id = p_sale and c.info is not null and s.removed_at is null and (s.published and now() >= s.opens_at or can_store(s.seller_id)) $$;

-- same as round2.sql, plus the details
create or replace function admin_sale_detail(p_sale uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not exists (select 1 from sales where id = p_sale) or not can_store(store_of_sale(p_sale)) then raise exception 'not_allowed'; end if;
  select coalesce(json_agg(x order by x.num), '[]'::json) into r from (
    select c.id as card_id, c.num, c.spot, b.num as post, c.front_path as front, c.back_path as back, c.title, c.details, c.location, c.status, c.info,
           c.win_letter, c.win_cents, wp.handle as winner, c.archive_cents,
           coalesce((select json_agg(json_build_object('letter', k.letter, 'handle', p.handle, 'spot', p.spot, 'confirmed_at', k.confirmed_at, 'status', k.status,
                     'leading', (card_leader(c.id)).id = k.id) order by letter_rank(k.letter), k.confirmed_at)
                     from claims k join profiles p on p.user_id = k.user_id
                    where (k.card_id = c.id and not is_cleanup(s.format, k.letter) or k.board_id = c.board_id and is_cleanup(s.format, k.letter)) and k.status in ('active','won','lost')), '[]'::json) as claims
      from sale_cards c join sales s on s.id = c.sale_id join boards b on b.id = c.board_id left join profiles wp on wp.user_id = c.winner
     where c.sale_id = p_sale) x;
  return r;
end $$;

-- ───────────────────────────── who may call what ─────────────────────────────
revoke all on function cancel_rules(), cancels_used(uuid), award_due_bounties(), bounty_on_claim(), info_title(jsonb) from public, anon, authenticated;
revoke all on function my_cancels(), undo_claim(uuid), admin_cancels(), admin_reset_cancels(uuid), admin_set_card_info(uuid, jsonb), admin_sale_detail(uuid), sale_card_info(uuid) from public, anon;
grant execute on function my_cancels(), undo_claim(uuid), admin_cancels(), admin_reset_cancels(uuid), admin_set_card_info(uuid, jsonb), admin_sale_detail(uuid) to authenticated;
grant execute on function sale_card_info(uuid) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.schedule('bounty-awards', '* * * * *', 'select public.award_due_bounties()'); end if;
end $$;
