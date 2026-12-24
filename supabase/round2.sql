-- Tester feedback, round 2. Run after own_claims.sql. Safe to run more than once.
--   claim styles: full · ab (A, B) · abc (A, B, C) · abck (A, B, C and cleanup). C is one card; K is the cleanup.
--   'split' is the old A/B/C/D style (C = cleanup, D = one card). It stays so finished sales keep their results.
--   claims lock right away (no countdown), stacks carry by days instead of by sales, paid-ahead items, and buyer alerts.
alter table sales add column if not exists price_k_cents int not null default 15 check (price_k_cents >= 0);
alter table sales drop constraint if exists sales_format_check;
alter table sales add constraint sales_format_check check (format in ('full','ab','abc','abck','split'));
alter table claims drop constraint if exists claims_letter_check;
alter table claims add constraint claims_letter_check check (letter in ('F','A','B','C','D','K'));
alter table settings add column if not exists carry_days int not null default 90 check (carry_days between 1 and 3650);
alter table imported_stacks add column if not exists paid boolean not null default false;   -- the buyer already paid for these on X
alter table stack_items add column if not exists paid boolean not null default false;       -- counts toward free shipping, never invoiced
alter table profiles add column if not exists alert_token uuid not null default gen_random_uuid();   -- for the unsubscribe link

-- ───────────────────────────── letters ─────────────────────────────
create or replace function letter_rank(l text) returns int language sql immutable set search_path = public as $$
  select case l when 'F' then 1 when 'A' then 1 when 'B' then 2 when 'C' then 3 when 'D' then 4 when 'K' then 5 else 9 end $$;
create or replace function letter_cents(s sales, l text) returns int language sql immutable set search_path = public as $$
  select case l when 'F' then s.price_full_cents when 'A' then s.price_a_cents when 'B' then s.price_b_cents
                when 'C' then s.price_c_cents when 'D' then s.price_d_cents when 'K' then s.price_k_cents end $$;
create or replace function format_letters(f text) returns text[] language sql immutable set search_path = public as $$
  select case f when 'full' then array['F'] when 'ab' then array['A','B'] when 'abc' then array['A','B','C']
                when 'abck' then array['A','B','C','K'] else array['A','B','C','D'] end $$;
-- the claim that covers a whole board
create or replace function is_cleanup(f text, l text) returns boolean language sql immutable set search_path = public as $$
  select l = 'K' or (l = 'C' and f = 'split') $$;

-- the claim currently winning a card: the best claim on the card itself, else the board's first cleanup, else (old style) the first D
create or replace function card_leader(p_card uuid) returns claims
language sql stable security definer set search_path = public as $$
  with c as (select sc.id, sc.board_id, s.format from sale_cards sc join sales s on s.id = sc.sale_id where sc.id = p_card)
  select x.id, x.sale_id, x.board_id, x.card_id, x.user_id, x.letter, x.cents, x.confirmed_at, x.locks_at, x.status from (
    (select k.*, 1 as tier from claims k, c where k.card_id = c.id and k.status in ('active','won') and k.letter in ('F','A','B','C') and not is_cleanup(c.format, k.letter)
      order by letter_rank(k.letter), k.confirmed_at limit 1)
    union all
    (select k.*, 2 from claims k, c where k.board_id = c.board_id and k.status in ('active','won') and is_cleanup(c.format, k.letter)
      order by k.confirmed_at limit 1)
    union all
    (select k.*, 3 from claims k, c where k.card_id = c.id and k.status in ('active','won') and k.letter = 'D'
      order by k.confirmed_at limit 1)
  ) x order by x.tier limit 1
$$;

-- ───────────────────────────── alerts ─────────────────────────────
-- Every alert shows on the site's Alerts tab. It is also emailed when the buyer has ticked that kind (profiles.prefs.alerts).
create table if not exists buyer_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  kind text not null check (kind in ('new_sale','soon','invoice','won','outbid')),
  ref uuid not null,                       -- the sale, invoice or claim it's about: never the same alert twice
  sale_id uuid references sales(id) on delete cascade, card_id uuid references sale_cards(id) on delete cascade,
  title text not null, body text not null default '',
  created_at timestamptz not null default now(), read_at timestamptz, emailed_at timestamptz,
  unique (user_id, kind, ref)
);
create index if not exists buyer_alerts_user on buyer_alerts (user_id, created_at desc);
create index if not exists buyer_alerts_unsent on buyer_alerts (created_at) where emailed_at is null;
-- sales already announced, and one row per email sent (for the limits)
create table if not exists alert_events (kind text not null, ref uuid not null, seen_at timestamptz not null default now(), done boolean not null default false, primary key (kind, ref));
create table if not exists alert_emails (id bigint generated always as identity primary key, user_id uuid not null, sent_at timestamptz not null default now());
create index if not exists alert_emails_at on alert_emails (sent_at);
alter table buyer_alerts enable row level security; alter table alert_events enable row level security; alter table alert_emails enable row level security;   -- no policies: reached only through the functions below
revoke all on table buyer_alerts, alert_events, alert_emails from anon, authenticated;

create or replace function add_alert(p_user uuid, p_kind text, p_ref uuid, p_sale uuid, p_card uuid, p_title text, p_body text) returns void
language sql volatile security definer set search_path = public as $$
  insert into buyer_alerts (user_id, kind, ref, sale_id, card_id, title, body) values (p_user, p_kind, p_ref, p_sale, p_card, p_title, p_body)
  on conflict (user_id, kind, ref) do nothing $$;

create or replace function my_alerts() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.created_at desc), '[]'::json) from (
    select id, kind, sale_id, card_id, title, body, created_at, read_at from buyer_alerts where user_id = auth.uid() order by created_at desc limit 50) x $$;
create or replace function read_alerts() returns void
language sql volatile security definer set search_path = public as $$
  update buyer_alerts set read_at = now() where user_id = auth.uid() and read_at is null $$;
-- the link at the bottom of every alert email: no sign-in needed
create or replace function stop_alert_emails(p_token uuid) returns boolean
language sql volatile security definer set search_path = public as $$
  with u as (update profiles set prefs = prefs || '{"alerts": {}}'::jsonb where alert_token = p_token returning 1) select exists (select 1 from u) $$;

-- an invoice the buyer can now see
create or replace function invoice_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status is distinct from 'sent') then
    perform add_alert(new.user_id, 'invoice', new.id, new.sale_id, null, 'Invoice ' || new.number || ' is ready',
      'Your total is $' || to_char(new.total_cents / 100.0, 'FM999990.00') || coalesce(', due ' || to_char(new.due_at at time zone 'America/New_York', 'FMMon FMDD'), '') || '. Pay it from your Account.');
  end if;
  return new;
end $$;
revoke all on function invoice_alert() from public, anon, authenticated;
drop trigger if exists invoices_alert on invoices;
create trigger invoices_alert after insert or update of status on invoices for each row execute function invoice_alert();

-- which alerts a buyer wants by email
create or replace function wants_email(p_prefs jsonb, p_kind text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_prefs->'alerts'->>(case when p_kind in ('won','outbid') then 'claims' else p_kind end), '') = 'true' $$;

-- hands the waiting emails to the buyer-alerts edge function, once each. One email per buyer with everything new in it,
-- at most one every 10 minutes per buyer and 60 a day for everyone, so sign-up and password emails always have room.
create or replace function take_alert_emails() returns json
language plpgsql volatile security definer set search_path = public as $$
declare r record; out jsonb := '[]'::jsonb; room int; ids uuid[]; items jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('take_alert_emails'));
  room := 60 - (select count(*) from alert_emails where sent_at > now() - interval '1 day');
  for r in select p.user_id, p.email, p.handle, p.prefs, p.alert_token from profiles p
            where p.email <> '' and not p.blocked
              and exists (select 1 from buyer_alerts a where a.user_id = p.user_id and a.emailed_at is null and a.created_at > now() - interval '3 hours' and wants_email(p.prefs, a.kind))
              and not exists (select 1 from alert_emails e where e.user_id = p.user_id and e.sent_at > now() - interval '10 minutes')
            order by (select min(a.created_at) from buyer_alerts a where a.user_id = p.user_id and a.emailed_at is null) limit 20
  loop
    exit when room <= 0;
    select array_agg(a.id), jsonb_agg(jsonb_build_object('kind', a.kind, 'title', a.title, 'body', a.body) order by a.created_at) into ids, items
      from buyer_alerts a where a.user_id = r.user_id and a.emailed_at is null and a.created_at > now() - interval '3 hours' and wants_email(r.prefs, a.kind);
    update buyer_alerts set emailed_at = now() where id = any(ids);
    insert into alert_emails (user_id) values (r.user_id);
    out := out || jsonb_build_object('key', ids[1] || '-' || array_length(ids, 1), 'ids', to_jsonb(ids), 'email', r.email, 'handle', r.handle, 'token', r.alert_token, 'alerts', items);
    room := room - 1;
  end loop;
  return out::json;
end $$;
-- an email that didn't go out waits for the next try
create or replace function untake_alert_emails(p_ids uuid[]) returns void
language sql volatile security definer set search_path = public as $$
  update buyer_alerts set emailed_at = null where id = any(p_ids) $$;

-- every minute: announce new sales (5 minutes after they're published, in case that was a mistake) and sales about to open, then send emails
create or replace function queue_alerts() returns void
language plpgsql volatile security definer set search_path = public as $$
declare r record;
begin
  insert into alert_events (kind, ref)
    select 'new_sale', s.id from sales s where s.published and s.removed_at is null and sale_state(s) in ('upcoming','open') and exists (select 1 from sale_cards c where c.sale_id = s.id)
    union all
    select 'soon', s.id from sales s where s.published and s.removed_at is null and sale_state(s) = 'upcoming' and s.opens_at <= now() + interval '1 hour' and exists (select 1 from sale_cards c where c.sale_id = s.id)
  on conflict do nothing;
  for r in select e.kind, s.* , (select count(*) from sale_cards c where c.sale_id = s.id) as n from alert_events e join sales s on s.id = e.ref
            where not e.done and s.published and s.removed_at is null and sale_state(s) in ('upcoming','open') and (e.kind = 'soon' or e.seen_at <= now() - interval '5 minutes') loop
    insert into buyer_alerts (user_id, kind, ref, sale_id, title, body)
      select p.user_id, r.kind, r.id, r.id,
             case when r.kind = 'soon' then r.name || ' opens soon' else 'New sale: ' || r.name end,
             r.n || ' card' || case when r.n = 1 then '' else 's' end || case when r.opens_at > now() then '. Opens ' else '. Open now, closes ' end
               || to_char((case when r.opens_at > now() then r.opens_at else r.closes_at end) at time zone 'America/New_York', 'FMDy, FMMon FMDD, FMHH12:MI AM') || ' ET.'
        from profiles p where not p.blocked
    on conflict (user_id, kind, ref) do nothing;
    update alert_events set done = true where kind = r.kind and ref = r.id;
  end loop;
  delete from buyer_alerts where created_at < now() - interval '90 days';
  delete from alert_emails where sent_at < now() - interval '7 days';
  if to_regproc('net.http_post') is not null and exists (select 1 from buyer_alerts a join profiles p using (user_id) where a.emailed_at is null and a.created_at > now() - interval '3 hours' and wants_email(p.prefs, a.kind)) then
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 20000)'
      using 'https://emvggzohvtokuvwzizdr.supabase.co/functions/v1/buyer-alerts', '{}'::jsonb, '{"Content-Type": "application/json"}'::jsonb;
  end if;
end $$;
-- sales that already exist are not news
insert into alert_events (kind, ref, done) select k, s.id, true from sales s, unnest(array['new_sale','soon']) k on conflict do nothing;

-- ───────────────────────────── claiming ─────────────────────────────
-- Picking a letter claims the card: no countdown, no undo.
create or replace function claim_card(p_card uuid, p_letter text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); c sale_cards; s sales; p profiles; cfg settings := settings_row();
        lead claims; bc claims; cents int; k claims; lim int; unpaid int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where user_id = me;
  if not found then raise exception 'account_required'; end if;
  if p.blocked then raise exception 'blocked'; end if;
  select * into c from sale_cards where id = p_card;
  if not found then raise exception 'not_found'; end if;
  select * into s from sales where id = c.sale_id for update;           -- one claim at a time per sale: fair order
  if not s.published or now() < s.opens_at then raise exception 'not_open_yet'; end if;
  if s.status = 'closed' or now() >= s.closes_at then raise exception 'closed'; end if;
  if c.status <> 'open' then raise exception 'not_available'; end if;
  p_letter := upper(coalesce(p_letter, ''));
  if not p_letter = any(format_letters(s.format)) then raise exception 'bad_letter'; end if;
  cents := letter_cents(s, p_letter);

  -- must beat what's there now
  lead := card_leader(c.id);
  if is_cleanup(s.format, p_letter) then
    select * into bc from claims where board_id = c.board_id and status = 'active' and letter = p_letter order by confirmed_at limit 1;
    if found then raise exception '%', case when bc.user_id = me then 'already_leading' else 'cleanup_taken' end; end if;
    if lead.id is not null and lead.letter <> 'D' then raise exception 'cleanup_open_card'; end if;   -- start it from a card it would get
  elsif p_letter = 'D' then   -- old style only
    if lead.id is not null then
      raise exception '%', case when lead.user_id = me then 'already_leading' when lead.letter = 'C' then 'cleanup_taken' else 'not_enough:' || lead.letter end;
    end if;
  elsif lead.id is not null and lead.letter <> 'D' and not is_cleanup(s.format, lead.letter) and letter_rank(lead.letter) <= letter_rank(p_letter) then
    raise exception '%', case when lead.user_id = me then 'already_leading' else 'not_enough:' || lead.letter end;
  end if;

  -- who may claim: unpaid invoices block non-VIPs; VIPs have a credit limit
  if p.is_vip then
    lim := coalesce(p.vip_limit_cents, cfg.vip_limit_cents);
    if buyer_exposure(me) + cents > lim then raise exception 'vip_limit:%', lim; end if;
  else
    select count(*) into unpaid from invoices where user_id = me and status = 'sent';
    if unpaid > 0 then raise exception 'unpaid_invoice'; end if;
  end if;

  perform open_stack_for(me, s.seller_id);
  insert into claims (sale_id, board_id, card_id, user_id, letter, cents, confirmed_at, locks_at)
  values (s.id, c.board_id, c.id, me, p_letter, cents, clock_timestamp(), clock_timestamp())
  returning * into k;
  -- tell whoever just lost the card (a cleanup losing one card of many isn't an alert)
  if lead.id is not null and lead.user_id <> me and not is_cleanup(s.format, lead.letter) and not is_cleanup(s.format, p_letter) then
    perform add_alert(lead.user_id, 'outbid', k.id, s.id, c.id, 'You were outbid on card #' || c.num,
      case when p_letter in ('F','A') then 'Someone took the top claim in ' || s.name || ', so this card can''t be raised.'
           else 'Someone topped your ' || lead.letter || ' in ' || s.name || '. You still have a chance: raise your claim before the sale closes.' end);
  end if;
  return json_build_object('claim_id', k.id, 'letter', k.letter, 'cents', k.cents, 'locks_at', k.locks_at, 'server_now', clock_timestamp());
end $$;

-- ───────────────────────────── what buyers see ─────────────────────────────
drop function if exists brick_sales();
create or replace function brick_sales() returns table (
  id uuid, name text, format text, per_board int, opens_at timestamptz, closes_at timestamptz, state text,
  price_full_cents int, price_a_cents int, price_b_cents int, price_c_cents int, price_d_cents int, price_k_cents int,
  created_at timestamptz, cards_posted int, cards_sold int, cards_left int, boards int,
  seller_id uuid, seller_name text, event_id uuid, event_name text, event_tag text, cover text, server_now timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.format, s.per_board, s.opens_at, s.closes_at, sale_state(s),
         s.price_full_cents, s.price_a_cents, s.price_b_cents, s.price_c_cents, s.price_d_cents, s.price_k_cents, s.created_at,
         (select count(*) from sale_cards c where c.sale_id = s.id)::int,
         (select count(*) from sale_cards c where c.sale_id = s.id and (c.status in ('won','archive_sold')
             or (c.status = 'open' and exists (select 1 from claims k where k.card_id = c.id and k.status = 'active'))))::int,
         (select count(*) from sale_cards c where c.sale_id = s.id and c.status in ('open','archive')
             and not exists (select 1 from claims k where k.card_id = c.id and k.status = 'active'))::int,
         (select count(*) from boards b where b.sale_id = s.id)::int,
         s.seller_id, sl.name, s.event_id, e.name, e.tag,
         case when now() >= s.opens_at then (select c.front_path from sale_cards c where c.sale_id = s.id order by c.num limit 1) end,
         clock_timestamp()
    from sales s left join sellers sl on sl.id = s.seller_id left join events e on e.id = s.event_id
   where s.removed_at is null and (s.published or can_store(s.seller_id))
   order by s.opens_at desc
$$;
revoke all on function brick_sales() from public;
grant execute on function brick_sales() to anon, authenticated;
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
  led as (select cards.id as cid, card_leader(cards.id) as l from cards),
  bc as (select distinct on (k.board_id) k.board_id, k.user_id from claims k where k.sale_id = p_sale and is_cleanup(s.format, k.letter) and k.status in ('active','won') order by k.board_id, k.confirmed_at),
  my as (select distinct on (k.card_id) k.card_id, k.id, k.letter, k.locks_at from claims k
          where k.sale_id = p_sale and k.user_id = me and k.status in ('active','won') and not is_cleanup(s.format, k.letter)
          order by k.card_id, letter_rank(k.letter), k.confirmed_at)
  select c.id, c.board_id, c.bnum, c.spot, c.num, c.front_path, c.back_path, c.title,
         (led.l).letter, lp.handle, (led.l).user_id = me, coalesce((led.l).locks_at > clock_timestamp() and (led.l).status = 'active', false), (led.l).locks_at,
         my.letter, my.id, my.locks_at, (my.id is not null and (led.l).id is distinct from my.id),
         bp.handle, bc.user_id = me,
         c.status, c.win_letter, wp.handle, clock_timestamp()
    from cards c join led on led.cid = c.id
    left join profiles lp on lp.user_id = (led.l).user_id
    left join bc on bc.board_id = c.board_id left join profiles bp on bp.user_id = bc.user_id
    left join my on my.card_id = c.id
    left join profiles wp on wp.user_id = c.winner
   order by c.num;
end $$;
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
               case when (card_leader(k.card_id)).id = k.id then 'leading' else 'bumped' end as state,
               (card_leader(k.card_id)).letter as lead_letter, (card_leader(k.card_id)).user_id = me as lead_mine,
               (select count(*) from sale_cards c2 where c2.board_id = k.board_id and c2.status = 'open'
                  and not exists (select 1 from claims k2 where k2.card_id = c2.id and k2.status = 'active' and not is_cleanup(s.format, k2.letter) and k2.letter <> 'D'))::int as c_cards
          from claims k join sale_cards c on c.id = k.card_id join boards b on b.id = k.board_id join sales s on s.id = k.sale_id
         where k.user_id = me and k.status = 'active' and s.status = 'active') x), '[]'::json),
    'invoices', coalesce((select json_agg(i order by i.created_at desc) from (select * from invoices where user_id = me and status <> 'draft') i), '[]'::json),
    'server_now', clock_timestamp()
  ) into r;
  return r;
end $$;
create or replace function ensure_profile() returns profiles
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); cl jsonb := jwt_claims(); md jsonb; p profiles; xh text; imp imported_stacks; st stacks; it jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if coalesce((cl->>'is_anonymous')::boolean, false) then raise exception 'account_required'; end if;
  md := coalesce(cl->'user_metadata', '{}'::jsonb);
  -- the X handle comes from the sign-in record X gave us, never from user_metadata, which people can edit themselves
  xh := coalesce((select lower(regexp_replace(coalesce(i.identity_data->>'user_name', i.identity_data->>'preferred_username', ''), '^@', ''))
                    from auth.identities i where i.user_id = me and i.provider in ('twitter', 'x') order by i.created_at desc limit 1), '');
  select * into p from profiles where user_id = me;
  if not found then
    insert into profiles (user_id, handle, email, x_handle, invoice_email)
    values (me, coalesce(nullif(md->>'user_name', ''), nullif(md->>'name', ''), split_part(coalesce(cl->>'email', ''), '@', 1), 'buyer'),
            coalesce(cl->>'email', ''), xh, coalesce(cl->>'email', ''))
    returning * into p;
  elsif xh <> '' and p.x_handle = '' then
    update profiles set x_handle = xh where user_id = me returning * into p;
  end if;
  -- an open stack from Brick's X sales waits for this handle
  if p.x_handle <> '' then
    select * into imp from imported_stacks where lower(x_handle) = p.x_handle and linked_user is null order by created_at limit 1 for update;
    if found then
      if p.spot is null and imp.spot <> '' and not exists (select 1 from profiles where spot = upper(imp.spot)) then
        update profiles set spot = upper(imp.spot) where user_id = me returning * into p;
      end if;
      select * into st from stacks where user_id = me and seller_id is null and status in ('open','ship_requested');
      if not found then
        insert into stacks (user_id, code, deposit_status, imported) values (me, coalesce(p.spot, ''), 'waived', true) returning * into st;
      end if;
      for it in select * from jsonb_array_elements(imp.cards) loop
        insert into stack_items (stack_id, label, cents, source, paid) values (st.id, coalesce(it->>'label', 'Card'), coalesce((it->>'cents')::int, 0), 'import', imp.paid);
      end loop;
      if jsonb_array_length(imp.cards) = 0 and imp.total_cents > 0 then
        insert into stack_items (stack_id, label, cents, source, paid) values (st.id, 'Cards from your X stack', imp.total_cents, 'import', imp.paid);
      end if;
      update imported_stacks set linked_user = me, linked_at = now() where id = imp.id;
    end if;
  end if;
  return p;
end $$;

-- ───────────────────────────── invoices and stacks ─────────────────────────────
create or replace function build_invoice(p_stack uuid, p_sale uuid, p_kind text default 'sale', p_ship_now boolean default false) returns invoices
language plpgsql volatile security definer set search_path = public as $$
declare st stacks; p profiles; cfg settings := settings_row(); cards jsonb; cc int; tot int; dep int := 0; cred int := 0; ship int := 0; inv invoices;
begin
  select * into st from stacks where id = p_stack for update;
  select * into p from profiles where user_id = st.user_id;
  -- every card in the stack that no invoice covers yet
  select coalesce(jsonb_agg(jsonb_build_object('card_id', c.id, 'post', b.num, 'num', c.num, 'letter', c.win_letter, 'cents', c.win_cents, 'title', c.title, 'sale', s.name) order by s.closes_at, b.num, c.num), '[]'::jsonb),
         coalesce(sum(c.win_cents), 0)
    into cards, cc
    from sale_cards c join boards b on b.id = c.board_id join sales s on s.id = c.sale_id
   where c.stack_id = p_stack and c.status in ('won','archive_sold')
     and not exists (select 1 from invoices i, jsonb_array_elements(i.cards) e where i.stack_id = p_stack and i.status <> 'void' and e->>'card_id' = c.id::text);
  -- imported / manual items not invoiced yet
  select cards || coalesce(jsonb_agg(jsonb_build_object('title', i.label, 'cents', i.cents, 'item_id', i.id)), '[]'::jsonb), cc + coalesce(sum(i.cents), 0)
    into cards, cc from stack_items i
   where i.stack_id = p_stack and not i.paid and not exists (select 1 from invoices v, jsonb_array_elements(v.cards) e where v.stack_id = p_stack and v.status <> 'void' and e->>'item_id' = i.id::text);
  tot := stack_total(p_stack);
  if p.is_vip then
    if (p_ship_now or st.status in ('ship_requested','ready')) and tot < cfg.free_ship_cents   -- VIPs pay shipping once, when the stack ships
       and not exists (select 1 from invoices i where i.stack_id = st.id and i.status <> 'void' and i.shipping_cents > 0) then ship := cfg.deposit_cents; end if;
  else
    if st.deposit_status = 'owed' then
      if tot >= cfg.free_ship_cents then
        update stacks set deposit_status = 'credited' where id = st.id;          -- reached the threshold before paying it: nothing to charge
      else
        dep := st.deposit_cents; update stacks set deposit_status = 'paid' where id = st.id;   -- charged on this invoice
      end if;
    elsif st.deposit_status = 'paid' and tot >= cfg.free_ship_cents then
      cred := st.deposit_cents; update stacks set deposit_status = 'credited' where id = st.id;
    end if;
  end if;
  if cc = 0 and dep = 0 and cred = 0 and ship = 0 then return null; end if;
  insert into invoices (stack_id, user_id, sale_id, kind, cards, cards_cents, deposit_cents, credit_cents, shipping_cents, total_cents)
  values (st.id, st.user_id, p_sale, p_kind, cards, cc, dep, cred, ship, greatest(0, cc + dep - cred + ship))
  returning * into inv;
  return inv;
end $$;
create or replace function close_sale(p_sale uuid) returns int
language plpgsql volatile security definer set search_path = public as $$
declare s sales; c record; l claims; boardc claims; st stacks; n int := 0; arch int; u record;
begin
  select * into s from sales where id = p_sale for update;
  if not found or s.status = 'closed' then return 0; end if;
  -- claims confirmed after close never count
  update claims set status = 'cancelled' where sale_id = s.id and status = 'active' and confirmed_at >= s.closes_at;
  for c in select sc.* from sale_cards sc where sc.sale_id = s.id and sc.status = 'open' order by sc.num loop
    l := card_leader(c.id);
    if l.id is not null then
      st := open_stack_for(l.user_id, s.seller_id);
      update sale_cards set status = 'won', winner = l.user_id, win_letter = l.letter, win_cents = l.cents, stack_id = st.id, sold_at = s.closes_at where id = c.id;
      if not is_cleanup(s.format, l.letter) then update claims set status = 'won' where id = l.id; end if;
      n := n + 1;
    else
      arch := case when s.format = 'full' then s.price_full_cents else s.price_a_cents end;
      update sale_cards set status = 'archive', archive_cents = arch where id = c.id;
    end if;
  end loop;
  update claims k set status = case when exists (select 1 from sale_cards x where x.winner = k.user_id and x.board_id = k.board_id and x.win_letter = k.letter) and is_cleanup(s.format, k.letter) then 'won' else 'lost' end
   where k.sale_id = s.id and k.status = 'active';
  update sales set status = 'closed', closed_at = now() where id = s.id;
  -- every winning stack: count the sale, draft its invoice
  for u in select distinct stack_id from sale_cards where sale_id = s.id and status = 'won' and stack_id is not null loop
    update stacks set sales_done = sales_done + 1 where id = u.stack_id;
    perform build_invoice(u.stack_id, s.id);
  end loop;
  for u in select winner, count(*) as cards, sum(win_cents) as cents from sale_cards where sale_id = s.id and status = 'won' group by winner loop
    perform add_alert(u.winner, 'won', s.id, s.id, null, 'You won ' || u.cards || ' card' || case when u.cards = 1 then '' else 's' end || ' in ' || s.name,
      'They come to $' || to_char(u.cents / 100.0, 'FM999990.00') || '. See them in My Stack.');
  end loop;
  return n;
end $$;

-- VIPs carry a stack with no limit. Everyone else has carry_days to reach free shipping, then the stack is ready to ship
-- (never while they have a live claim that would land in it).
create or replace function age_stacks() returns void
language sql volatile security definer set search_path = public as $$
  update stacks st set status = 'ready' from profiles p, settings g
   where p.user_id = st.user_id and g.id = 1 and not p.is_vip and st.status = 'open' and st.opened_at < now() - make_interval(days => g.carry_days)
     and (exists (select 1 from sale_cards c where c.stack_id = st.id) or exists (select 1 from stack_items i where i.stack_id = st.id))
     and not exists (select 1 from claims k join sales s on s.id = k.sale_id where k.user_id = st.user_id and k.status = 'active' and s.status = 'active' and s.seller_id is not distinct from st.seller_id) $$;

create or replace function close_due_sales() returns int
language plpgsql volatile security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from sales where status = 'active' and published and closes_at <= now() loop
    n := n + close_sale(r.id);
  end loop;
  perform age_stacks();
  return n;
end $$;
-- asking to ship drafts whatever is still owed (a VIP's shipping, cards not invoiced yet) for the seller to check and send
create or replace function request_shipping(p_stack uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update stacks set status = 'ship_requested' where id = p_stack and user_id = auth.uid() and status in ('open','ready');
  if found then perform build_invoice(p_stack, null, 'manual', true); end if;
end $$;
create or replace function admin_late_claim(p_card uuid, p_user uuid, p_letter text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare c sale_cards; s sales; st stacks; cents int;
begin
  select * into c from sale_cards where id = p_card for update;
  select * into s from sales where id = c.sale_id;
  if not found or not can_store(s.seller_id) then raise exception 'not_allowed'; end if;
  if c.status not in ('archive','open') or c.winner is not null then raise exception 'already_won'; end if;
  cents := letter_cents(s, upper(p_letter));
  if cents is null or not upper(p_letter) = any(format_letters(s.format)) then raise exception 'bad_letter'; end if;
  st := open_stack_for(p_user, s.seller_id);
  update sale_cards set status = 'won', winner = p_user, win_letter = upper(p_letter), win_cents = cents, stack_id = st.id, sold_at = now() where id = c.id;
end $$;
create or replace function admin_sale_detail(p_sale uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not exists (select 1 from sales where id = p_sale) or not can_store(store_of_sale(p_sale)) then raise exception 'not_allowed'; end if;
  select coalesce(json_agg(x order by x.num), '[]'::json) into r from (
    select c.id as card_id, c.num, c.spot, b.num as post, c.front_path as front, c.back_path as back, c.title, c.details, c.location, c.status,
           c.win_letter, c.win_cents, wp.handle as winner, c.archive_cents,
           coalesce((select json_agg(json_build_object('letter', k.letter, 'handle', p.handle, 'spot', p.spot, 'confirmed_at', k.confirmed_at, 'status', k.status,
                     'leading', (card_leader(c.id)).id = k.id) order by letter_rank(k.letter), k.confirmed_at)
                     from claims k join profiles p on p.user_id = k.user_id
                    where (k.card_id = c.id and not is_cleanup(s.format, k.letter) or k.board_id = c.board_id and is_cleanup(s.format, k.letter)) and k.status in ('active','won','lost')), '[]'::json) as claims
      from sale_cards c join sales s on s.id = c.sale_id join boards b on b.id = c.board_id left join profiles wp on wp.user_id = c.winner
     where c.sale_id = p_sale) x;
  return r;
end $$;

-- ───────────────────────────── Discord and Atlas know the cleanup price ─────────────────────────────
create or replace function discord_pending() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', d.id, 'kind', d.kind, 'preview', d.preview, 'data', case
      when d.kind in ('scheduled', 'opened', 'last_call') then (
        select json_build_object('name', s.name, 'store', sl.name, 'opens_at', s.opens_at, 'closes_at', s.closes_at, 'format', s.format,
                 'full', s.price_full_cents, 'a', s.price_a_cents, 'b', s.price_b_cents, 'c', s.price_c_cents, 'd', s.price_d_cents, 'k', s.price_k_cents,
                 'photos', case when d.kind <> 'scheduled' then (select json_agg(x.p order by x.n) from (select split_part(c.front_path, '#', 1) as p, min(c.num) as n from sale_cards c where c.sale_id = s.id and c.front_path <> '' group by 1 order by 2 limit 4) x) end,
                 'cards', (select count(*) from sale_cards c where c.sale_id = s.id),
                 'left', (select count(*) from sale_cards c where c.sale_id = s.id and c.status = 'open' and not exists (select 1 from claims k where k.card_id = c.id and k.status = 'active')))
          from sales s left join sellers sl on sl.id = s.seller_id where s.id = d.ref)
      when d.kind = 'application' then (select json_build_object('name', a.name, 'store', a.store_name) from seller_applications a where a.id = d.ref)
      when d.kind = 'feedback' then (select json_build_object('handle', f.handle, 'topic', f.topic, 'message', f.message) from feedback f where f.id = d.ref)
      when d.kind = 'notice' then d.body::json
      when d.kind = 'weekly' then (select weekly_summary(w.from_at, w.to_at) from weekly_reports w where w.id = d.ref)
    end) order by d.created_at), '[]'::json)
  from (select * from discord_posts d where d.sent_at is null and d.created_at > now() - interval '30 minutes'
     and case when d.preview then true else case d.kind
       when 'scheduled' then d.created_at <= now() - interval '5 minutes' and exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'upcoming')
       when 'opened' then exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'open')
       when 'last_call' then exists (select 1 from sales s where s.id = d.ref and s.removed_at is null and sale_state(s) = 'open')
       when 'application' then exists (select 1 from seller_applications a where a.id = d.ref and a.status = 'pending')
       when 'feedback' then exists (select 1 from feedback f where f.id = d.ref)
       when 'weekly' then exists (select 1 from weekly_reports w where w.id = d.ref)
       else true end end
     order by d.created_at limit 10) d;
$$;
create or replace function ask_facts() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'now', to_char(now() at time zone 'America/New_York', 'Dy, Mon FMDD, YYYY, FMHH12:MI AM') || ' ET',
    'deposit', g.deposit_cents, 'carry_days', g.carry_days, 'free_ship', g.free_ship_cents, 'pay_days', g.pay_window_days, 'vip_limit', g.vip_limit_cents,
    'vip_after', g.vip_after_paid, 'fee_pct', g.platform_fee_pct, 'faq', g.brick_faq, 'extra', a.extra,
    'sales', coalesce((select json_agg(json_build_object('name', left(s.name, 80), 'store', left(coalesce(sl.name, 'Brick Room'), 60), 'state', sale_state(s),
        'opens', to_char(s.opens_at at time zone 'America/New_York', 'Dy, Mon FMDD, FMHH12:MI AM') || ' ET',
        'closes', to_char(s.closes_at at time zone 'America/New_York', 'Dy, Mon FMDD, FMHH12:MI AM') || ' ET',
        'cards', (select count(*) from sale_cards c where c.sale_id = s.id), 'format', s.format,
        'full', s.price_full_cents, 'a', s.price_a_cents, 'b', s.price_b_cents, 'c', s.price_c_cents, 'd', s.price_d_cents, 'k', s.price_k_cents) order by s.opens_at)
      from (select * from sales x where x.published and x.removed_at is null and sale_state(x) in ('open', 'upcoming') order by x.opens_at limit 10) s
      left join sellers sl on sl.id = s.seller_id where coalesce(sl.active, true)), '[]'::json))
  from settings g, ask_settings a where g.id = 1 and a.id = 1;
$$;

-- ───────────────────────────── who may call what ─────────────────────────────
revoke all on function add_alert(uuid, text, uuid, uuid, uuid, text, text), take_alert_emails(), untake_alert_emails(uuid[]), queue_alerts(), age_stacks(),
  wants_email(jsonb, text) from public, anon, authenticated;
grant execute on function take_alert_emails(), untake_alert_emails(uuid[]), stop_alert_emails(uuid) to service_role;
revoke all on function my_alerts(), read_alerts() from public, anon;
grant execute on function my_alerts(), read_alerts() to authenticated;
revoke all on function stop_alert_emails(uuid) from public;
grant execute on function stop_alert_emails(uuid) to anon, authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'buyer-alerts';
  perform cron.schedule('buyer-alerts', '* * * * *', 'select public.queue_alerts()');
exception when others then raise notice 'pg_cron not available: alerts are not scheduled';
end $$;
