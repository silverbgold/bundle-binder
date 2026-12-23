-- Brick Builder — stack sales with A–D claims (run after schema.sql; safe to run again).
-- Buyers build one "Brick" (stack) at card prices. Every claim, total and invoice is worked out here, on the server.

-- ───────────────────────────── settings ─────────────────────────────
alter table settings add column if not exists shop_mode        text not null default 'bundles';  -- bundles | brick | both
alter table settings add column if not exists brick_name       text not null default 'Brick Builder';
alter table settings add column if not exists deposit_cents    int  not null default 1000;      -- shipping & handling deposit
alter table settings add column if not exists free_ship_cents  int  not null default 7500;      -- free-shipping threshold
alter table settings add column if not exists pay_window_days  int  not null default 7;
alter table settings add column if not exists vip_limit_cents  int  not null default 20000;     -- default gold star VIP credit
alter table settings add column if not exists vip_after_paid   int  not null default 3;         -- paid stacks to earn VIP (0 = never automatic)
alter table settings add column if not exists countdown_seconds int not null default 3;
alter table settings add column if not exists spots_per_letter int  not null default 20;        -- A1..A20, B1..
alter table settings add column if not exists brick_faq        text not null default '';
do $$ begin
  alter table settings add constraint settings_shop_mode_chk check (shop_mode in ('bundles','brick','both'));
exception when duplicate_object then null; end $$;

-- ───────────────────────────── tables ─────────────────────────────
create table if not exists sellers (
  id uuid primary key default gen_random_uuid(),
  name text not null, handle text not null default '', pay jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  name text not null, tag text not null default '', starts_at timestamptz, ends_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists profiles (
  user_id uuid primary key,
  handle text not null default '',
  email text not null default '',
  x_handle text not null default '',            -- lower case, no @
  spot text unique,                             -- permanent stacking spot: A1, A2, B1 …
  is_vip boolean not null default false,
  vip_limit_cents int,                          -- null = the default limit in settings
  blocked boolean not null default false,
  public_stack boolean not null default false,
  invoice_to text not null default 'email',
  invoice_email text not null default '',
  ship_name text not null default '', ship_address text not null default '',
  pay_methods jsonb not null default '{}'::jsonb,
  prefs jsonb not null default '{}'::jsonb,     -- view size, quick claim buttons …
  paid_stacks int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists profiles_x_idx on profiles (x_handle);

create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid references sellers(id) on delete set null,
  event_id uuid references events(id) on delete set null,
  name text not null,
  format text not null default 'split' check (format in ('split','full')),
  price_full_cents int not null default 200 check (price_full_cents >= 0),
  price_a_cents int not null default 200 check (price_a_cents >= 0),
  price_b_cents int not null default 100 check (price_b_cents >= 0),
  price_c_cents int not null default 50  check (price_c_cents >= 0),
  price_d_cents int not null default 50  check (price_d_cents >= 0),
  per_board int not null default 9 check (per_board between 1 and 36),
  opens_at timestamptz not null,
  closes_at timestamptz not null,
  published boolean not null default false,
  status text not null default 'active' check (status in ('active','closed')),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (closes_at > opens_at)
);
create table if not exists boards (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  num int not null,
  unique (sale_id, num)
);
create table if not exists stacks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  seller_id uuid references sellers(id) on delete set null,
  code text not null default '',
  status text not null default 'open' check (status in ('open','ship_requested','ready','shipped','closed')),
  deposit_status text not null default 'owed' check (deposit_status in ('owed','paid','waived','credited','forfeited')),
  deposit_cents int not null default 0,
  sales_done int not null default 0,
  imported boolean not null default false,
  note text not null default '',
  opened_at timestamptz not null default now(),
  shipped_at timestamptz
);
create unique index if not exists stacks_one_open on stacks (user_id, coalesce(seller_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status in ('open','ship_requested');
create table if not exists sale_cards (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  board_id uuid not null references boards(id) on delete cascade,
  spot int not null,                 -- position on its board (1..per_board)
  num int not null,                  -- card number within the sale
  front_path text not null default '', back_path text not null default '',
  title text not null default '', details text not null default '',   -- searchable (archive)
  location text not null default '',                                  -- admin only
  status text not null default 'open' check (status in ('open','won','archive','archive_sold','void')),
  winner uuid, win_letter text, win_cents int, archive_cents int,
  stack_id uuid references stacks(id) on delete set null,
  sold_at timestamptz,
  unique (sale_id, num)
);
create index if not exists sale_cards_board_idx on sale_cards (board_id);
create index if not exists sale_cards_stack_idx on sale_cards (stack_id);
create table if not exists claims (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  board_id uuid not null references boards(id) on delete cascade,
  card_id uuid not null references sale_cards(id) on delete cascade,  -- for C: the card tapped (C covers the board)
  user_id uuid not null,
  letter text not null check (letter in ('F','A','B','C','D')),
  cents int not null,
  confirmed_at timestamptz not null default clock_timestamp(),
  locks_at timestamptz not null,
  status text not null default 'active' check (status in ('active','cancelled','won','lost'))
);
create index if not exists claims_card_idx on claims (card_id, status);
create index if not exists claims_board_idx on claims (board_id, letter, status);
create index if not exists claims_user_idx on claims (user_id, status);
create table if not exists stack_items (                 -- cards that didn't come from a sale (imported X stacks, manual adds)
  id uuid primary key default gen_random_uuid(),
  stack_id uuid not null references stacks(id) on delete cascade,
  label text not null, cents int not null default 0, source text not null default 'manual',
  created_at timestamptz not null default now()
);
create sequence if not exists invoice_no start 1001;
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('INV-' || nextval('invoice_no')),
  stack_id uuid references stacks(id) on delete set null,
  user_id uuid not null,
  sale_id uuid references sales(id) on delete set null,
  kind text not null default 'sale' check (kind in ('sale','archive','manual')),
  cards jsonb not null default '[]'::jsonb,         -- [{post, num, letter, cents, title}]
  cards_cents int not null default 0,
  deposit_cents int not null default 0,             -- deposit charged on this invoice
  credit_cents int not null default 0,              -- deposit credited back
  shipping_cents int not null default 0,
  adjust_cents int not null default 0,              -- seller's manual change (+/-)
  total_cents int not null default 0,
  note text not null default '',
  status text not null default 'draft' check (status in ('draft','sent','paid','void')),
  contacted boolean not null default false,          -- buyer messaged about paying late
  created_at timestamptz not null default now(), sent_at timestamptz, due_at timestamptz, paid_at timestamptz
);
create index if not exists invoices_user_idx on invoices (user_id, status);
create table if not exists imported_stacks (
  id uuid primary key default gen_random_uuid(),
  x_handle text not null, spot text not null default '', total_cents int not null default 0,
  cards jsonb not null default '[]'::jsonb,          -- [{label, cents}]
  linked_user uuid, linked_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid, handle text not null default '', message text not null,
  done boolean not null default false, created_at timestamptz not null default now()
);

-- ───────────────────────────── helpers ─────────────────────────────
create or replace function letter_rank(l text) returns int language sql immutable set search_path = public as $$
  select case l when 'F' then 1 when 'A' then 1 when 'B' then 2 when 'C' then 3 when 'D' then 4 else 9 end $$;

create or replace function jwt_claims() returns jsonb language sql stable set search_path = public as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;

create or replace function letter_cents(s sales, l text) returns int language sql immutable set search_path = public as $$
  select case l when 'F' then s.price_full_cents when 'A' then s.price_a_cents when 'B' then s.price_b_cents
                when 'C' then s.price_c_cents when 'D' then s.price_d_cents end $$;

-- the claim currently winning a card (A/B/F on the card, else the board's first C, else the card's first D)
create or replace function card_leader(p_card uuid) returns claims
language sql stable security definer set search_path = public as $$
  with c as (select * from sale_cards where id = p_card)
  select x.id, x.sale_id, x.board_id, x.card_id, x.user_id, x.letter, x.cents, x.confirmed_at, x.locks_at, x.status from (
    (select k.*, 1 as tier from claims k, c where k.card_id = c.id and k.status in ('active','won') and k.letter in ('F','A','B')
      order by letter_rank(k.letter), k.confirmed_at limit 1)
    union all
    (select k.*, 2 from claims k, c where k.board_id = c.board_id and k.status in ('active','won') and k.letter = 'C'
      order by k.confirmed_at limit 1)
    union all
    (select k.*, 3 from claims k, c where k.card_id = c.id and k.status in ('active','won') and k.letter = 'D'
      order by k.confirmed_at limit 1)
  ) x order by x.tier limit 1
$$;

create or replace function settings_row() returns settings language sql stable security definer set search_path = public as $$
  select * from settings where id = 1 $$;

create or replace function next_spot() returns text language plpgsql volatile security definer set search_path = public as $$
declare n int; per int := greatest(1, (select spots_per_letter from settings where id = 1)); code text; i int := 0;
begin
  select count(*) into n from profiles where spot is not null;
  loop
    code := chr(65 + ((n + i) / per) % 26) || (((n + i) % per) + 1)::text;
    exit when not exists (select 1 from profiles where spot = code) and not exists (select 1 from imported_stacks where upper(spot) = code and linked_user is null);
    i := i + 1;
  end loop;
  return code;
end $$;

-- ───────────────────────────── accounts ─────────────────────────────
-- called after every sign-in: makes the profile, reads the X handle, links an imported X stack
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
        insert into stack_items (stack_id, label, cents, source) values (st.id, coalesce(it->>'label', 'Card'), coalesce((it->>'cents')::int, 0), 'import');
      end loop;
      if jsonb_array_length(imp.cards) = 0 and imp.total_cents > 0 then
        insert into stack_items (stack_id, label, cents, source) values (st.id, 'Cards from your X stack', imp.total_cents, 'import');
      end if;
      update imported_stacks set linked_user = me, linked_at = now() where id = imp.id;
    end if;
  end if;
  return p;
end $$;

create or replace function update_profile(p jsonb) returns profiles
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); r profiles;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  update profiles set
    handle = coalesce(left(nullif(trim(p->>'handle'), ''), 40), handle),
    public_stack = coalesce((p->>'public_stack')::boolean, public_stack),
    invoice_to = coalesce(nullif(p->>'invoice_to', ''), invoice_to),
    invoice_email = coalesce(left(p->>'invoice_email', 200), invoice_email),
    ship_name = coalesce(left(p->>'ship_name', 120), ship_name),
    ship_address = coalesce(left(p->>'ship_address', 500), ship_address),
    pay_methods = coalesce(p->'pay_methods', pay_methods),
    prefs = coalesce(prefs || (p->'prefs'), prefs)
  where user_id = me returning * into r;
  return r;
end $$;

-- the buyer's open stack (made on first claim) for a seller
create or replace function open_stack_for(p_user uuid, p_seller uuid) returns stacks
language plpgsql volatile security definer set search_path = public as $$
declare st stacks; p profiles; s settings := settings_row();
begin
  select * into st from stacks where user_id = p_user and seller_id is not distinct from p_seller and status in ('open','ship_requested') for update;
  if found then return st; end if;
  select * into p from profiles where user_id = p_user for update;
  if p.spot is null then update profiles set spot = next_spot() where user_id = p_user returning * into p; end if;
  insert into stacks (user_id, seller_id, code, deposit_status, deposit_cents)
  values (p_user, p_seller, p.spot, case when p.is_vip then 'waived' else 'owed' end, case when p.is_vip then 0 else s.deposit_cents end)
  returning * into st;
  return st;
end $$;

-- money a buyer currently owes or is winning (for the VIP credit check)
create or replace function buyer_exposure(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(total_cents) from invoices where user_id = p_user and status = 'sent'), 0)
       + coalesce((select sum(k.cents) from claims k join sales s on s.id = k.sale_id
                    where k.user_id = p_user and k.status = 'active' and s.status = 'active'
                      and (card_leader(k.card_id)).id = k.id), 0)
$$;

-- ───────────────────────────── claiming ─────────────────────────────
create or replace function claim_card(p_card uuid, p_letter text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); c sale_cards; s sales; p profiles; cfg settings := settings_row();
        lead claims; mine claims; bc claims; cents int; k claims; lim int; unpaid int;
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
  if s.format = 'full' and p_letter <> 'F' then raise exception 'bad_letter'; end if;
  if s.format = 'split' and p_letter not in ('A','B','C','D') then raise exception 'bad_letter'; end if;
  cents := letter_cents(s, p_letter);

  -- must beat what's there now
  lead := card_leader(c.id);
  if p_letter in ('F','A','B') then
    select * into mine from claims where card_id = c.id and status = 'active' and letter in ('F','A','B') order by letter_rank(letter), confirmed_at limit 1;
    if found and letter_rank(mine.letter) <= letter_rank(p_letter) then
      raise exception '%', case when mine.user_id = me then 'already_leading' else 'not_enough:' || mine.letter end;
    end if;
  elsif p_letter = 'C' then
    select * into bc from claims where board_id = c.board_id and status = 'active' and letter = 'C' order by confirmed_at limit 1;
    if found then raise exception '%', case when bc.user_id = me then 'already_leading' else 'c_taken' end; end if;
  else -- D
    if lead.id is not null and letter_rank(lead.letter) < 4 then
      raise exception '%', case when lead.user_id = me then 'already_leading' when lead.letter = 'C' then 'c_taken' else 'not_enough:' || lead.letter end;
    end if;
    if lead.id is not null then raise exception '%', case when lead.user_id = me then 'already_leading' else 'not_enough:D' end; end if;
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
  values (s.id, c.board_id, c.id, me, p_letter, cents, clock_timestamp(), clock_timestamp() + make_interval(secs => cfg.countdown_seconds))
  returning * into k;
  return json_build_object('claim_id', k.id, 'letter', k.letter, 'cents', k.cents, 'locks_at', k.locks_at, 'server_now', clock_timestamp());
end $$;

-- the 3-2-1 undo
create or replace function cancel_claim(p_claim uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare k claims;
begin
  select * into k from claims where id = p_claim and user_id = auth.uid() for update;
  if not found then raise exception 'not_found'; end if;
  if k.status <> 'active' then return; end if;
  if clock_timestamp() >= k.locks_at then raise exception 'locked'; end if;
  update claims set status = 'cancelled' where id = p_claim;
end $$;

-- ───────────────────────────── buyer views ─────────────────────────────
create or replace function sale_state(s sales) returns text language sql stable set search_path = public as $$
  select case when not s.published then 'draft' when s.status = 'closed' or now() >= s.closes_at then 'closed'
              when now() < s.opens_at then 'upcoming' else 'open' end $$;

create or replace function brick_sales() returns table (
  id uuid, name text, format text, per_board int, opens_at timestamptz, closes_at timestamptz, state text,
  price_full_cents int, price_a_cents int, price_b_cents int, price_c_cents int, price_d_cents int,
  created_at timestamptz, cards_posted int, cards_sold int, cards_left int, boards int,
  seller_id uuid, seller_name text, event_id uuid, event_name text, event_tag text, cover text, server_now timestamptz)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.format, s.per_board, s.opens_at, s.closes_at, sale_state(s),
         s.price_full_cents, s.price_a_cents, s.price_b_cents, s.price_c_cents, s.price_d_cents, s.created_at,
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
   where s.published or is_admin()
   order by s.opens_at desc
$$;

-- every card on a sale's boards, with who leads it (cards appear only once the sale opens)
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
  if not found or (not s.published and not is_admin()) then return; end if;
  if now() < s.opens_at and not is_admin() then return; end if;
  return query
  with cards as (select c.*, b.num as bnum from sale_cards c join boards b on b.id = c.board_id where c.sale_id = p_sale),
  led as (select cards.id as cid, card_leader(cards.id) as l from cards),
  bc as (select distinct on (k.board_id) k.board_id, k.user_id from claims k where k.sale_id = p_sale and k.letter = 'C' and k.status in ('active','won') order by k.board_id, k.confirmed_at),
  my as (select distinct on (k.card_id) k.card_id, k.id, k.letter, k.locks_at from claims k
          where k.sale_id = p_sale and k.user_id = me and k.status in ('active','won') and k.letter <> 'C'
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

-- the buyer's Brick: what they're leading, what got bumped, what they won, totals, invoices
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
                                  'countdown_seconds', cfg.countdown_seconds, 'pay', cfg.pay, 'brick_name', cfg.brick_name),
    'stacks', coalesce((select json_agg(json_build_object(
        'id', st.id, 'code', st.code, 'status', st.status, 'deposit_status', st.deposit_status, 'deposit_cents', st.deposit_cents,
        'sales_done', st.sales_done, 'imported', st.imported, 'seller_id', st.seller_id, 'seller_name', sl.name,
        'won_cents', coalesce((select sum(win_cents) from sale_cards c where c.stack_id = st.id and c.status in ('won','archive_sold')), 0)
                   + coalesce((select sum(cents) from stack_items i where i.stack_id = st.id), 0),
        'items', coalesce((select json_agg(json_build_object('label', i.label, 'cents', i.cents) order by i.created_at) from stack_items i where i.stack_id = st.id), '[]'::json),
        'won', coalesce((select json_agg(json_build_object('card_id', c.id, 'sale', s2.name, 'post', b.num, 'num', c.num, 'letter', c.win_letter, 'cents', c.win_cents, 'front', c.front_path, 'title', c.title) order by s2.closes_at, c.num)
                  from sale_cards c join sales s2 on s2.id = c.sale_id join boards b on b.id = c.board_id where c.stack_id = st.id and c.status in ('won','archive_sold')), '[]'::json)
      ) order by st.opened_at desc) from stacks st left join sellers sl on sl.id = st.seller_id
      where st.user_id = me and (st.status in ('open','ship_requested','ready') or st.opened_at > now() - interval '120 days')), '[]'::json),
    'claims', coalesce((select json_agg(x order by x.confirmed_at desc) from (
        select k.id, k.letter, k.cents, k.confirmed_at, k.locks_at, k.card_id, c.num, b.num as post, c.front_path as front, c.title,
               s.id as sale_id, s.name as sale, s.closes_at, s.seller_id, sale_state(s) as sale_state,
               case when (card_leader(k.card_id)).id = k.id then 'leading' else 'bumped' end as state,
               (card_leader(k.card_id)).letter as lead_letter, (card_leader(k.card_id)).user_id = me as lead_mine,
               (select count(*) from sale_cards c2 where c2.board_id = k.board_id and c2.status = 'open'
                  and not exists (select 1 from claims k2 where k2.card_id = c2.id and k2.status = 'active' and k2.letter in ('F','A','B')))::int as c_cards
          from claims k join sale_cards c on c.id = k.card_id join boards b on b.id = k.board_id join sales s on s.id = k.sale_id
         where k.user_id = me and k.status = 'active' and s.status = 'active') x), '[]'::json),
    'invoices', coalesce((select json_agg(i order by i.created_at desc) from (select * from invoices where user_id = me and status <> 'draft') i), '[]'::json),
    'server_now', clock_timestamp()
  ) into r;
  return r;
end $$;

-- a buyer's public Brick (only if they made it public)
create or replace function public_brick(p_handle text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('handle', p.handle, 'spot', p.spot,
    'cards', coalesce((select json_agg(json_build_object('front', c.front_path, 'num', c.num, 'post', b.num, 'letter', c.win_letter, 'sale', s.name))
      from sale_cards c join boards b on b.id = c.board_id join sales s on s.id = c.sale_id
      join stacks st on st.id = c.stack_id where st.user_id = p.user_id and st.status in ('open','ship_requested','ready')), '[]'::json))
  from profiles p where lower(p.handle) = lower(p_handle) and p.public_stack limit 1
$$;

-- leftovers: search the archive (location stays private)
create or replace function brick_archive(p_q text default '') returns table (
  card_id uuid, sale text, num int, front text, back text, title text, details text, cents int)
language sql stable security definer set search_path = public as $$
  select c.id, s.name, c.num, c.front_path, c.back_path, c.title, c.details, c.archive_cents
    from sale_cards c join sales s on s.id = c.sale_id
   where c.status = 'archive' and s.published
     and (coalesce(p_q, '') = '' or (c.title || ' ' || c.details || ' ' || s.name) ilike '%' || replace(p_q, ' ', '%') || '%')
   order by s.closes_at desc, c.num limit 200
$$;

create or replace function request_shipping(p_stack uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update stacks set status = 'ship_requested' where id = p_stack and user_id = auth.uid() and status in ('open','ready');
end $$;

create or replace function send_feedback(p_message text) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if coalesce(trim(p_message), '') = '' then raise exception 'empty'; end if;
  insert into feedback (user_id, handle, message) values (auth.uid(), coalesce((select handle from profiles where user_id = auth.uid()), ''), left(p_message, 4000));
end $$;

-- ───────────────────────────── invoices ─────────────────────────────
create or replace function stack_total(p_stack uuid) returns int language sql stable security definer set search_path = public as $$
  select coalesce((select sum(win_cents) from sale_cards where stack_id = p_stack and status in ('won','archive_sold')), 0)
       + coalesce((select sum(cents) from stack_items where stack_id = p_stack), 0) $$;

-- draft invoice for one stack after one sale: cards won, deposit, credit back at the threshold, VIP shipping after two sales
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
   where i.stack_id = p_stack and not exists (select 1 from invoices v, jsonb_array_elements(v.cards) e where v.stack_id = p_stack and v.status <> 'void' and e->>'item_id' = i.id::text);
  tot := stack_total(p_stack);
  if p.is_vip then
    if (st.sales_done >= 2 or p_ship_now) and tot < cfg.free_ship_cents then ship := cfg.deposit_cents; end if;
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

-- ───────────────────────────── closing a sale ─────────────────────────────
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
      if l.letter <> 'C' then update claims set status = 'won' where id = l.id; end if;
      n := n + 1;
    else
      arch := case when s.format = 'full' then s.price_full_cents else s.price_a_cents end;
      update sale_cards set status = 'archive', archive_cents = arch where id = c.id;
    end if;
  end loop;
  update claims k set status = case when exists (select 1 from sale_cards x where x.winner = k.user_id and x.board_id = k.board_id and x.win_letter = 'C') and k.letter = 'C' then 'won' else 'lost' end
   where k.sale_id = s.id and k.status = 'active';
  update sales set status = 'closed', closed_at = now() where id = s.id;
  -- every winning stack: count the sale, draft its invoice
  for u in select distinct stack_id from sale_cards where sale_id = s.id and status = 'won' and stack_id is not null loop
    update stacks set sales_done = sales_done + 1 where id = u.stack_id;
    perform build_invoice(u.stack_id, s.id);
    update stacks set status = 'ready' where id = u.stack_id and status = 'open' and sales_done >= 2;
  end loop;
  return n;
end $$;

-- close every sale whose time is up (called by the pages, and by a schedule if one is set up)
create or replace function close_due_sales() returns int
language plpgsql volatile security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from sales where status = 'active' and published and closes_at <= now() loop
    n := n + close_sale(r.id);
  end loop;
  return n;
end $$;

-- ───────────────────────────── archive purchase ─────────────────────────────
create or replace function buy_leftover(p_card uuid, p_ship_now boolean default false) returns json
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); c sale_cards; s sales; p profiles; st stacks; inv invoices; cfg settings := settings_row(); unpaid int; lim int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into p from profiles where user_id = me;
  if not found then raise exception 'account_required'; end if;
  if p.blocked then raise exception 'blocked'; end if;
  select * into c from sale_cards where id = p_card for update;
  if not found or c.status <> 'archive' then raise exception 'not_available'; end if;
  select * into s from sales where id = c.sale_id;
  if p.is_vip then
    lim := coalesce(p.vip_limit_cents, cfg.vip_limit_cents);
    if buyer_exposure(me) + c.archive_cents > lim then raise exception 'vip_limit:%', lim; end if;
  else
    select count(*) into unpaid from invoices where user_id = me and status = 'sent';
    if unpaid > 0 then raise exception 'unpaid_invoice'; end if;
  end if;
  st := open_stack_for(me, s.seller_id);
  update sale_cards set status = 'archive_sold', winner = me, win_letter = 'L', win_cents = c.archive_cents, stack_id = st.id, sold_at = now() where id = c.id;
  if p_ship_now then
    update stacks set status = 'ship_requested' where id = st.id;
    inv := build_invoice(st.id, null, 'archive', true);   -- non-VIP: the deposit covers shipping; VIP: shipping unless over the threshold
  end if;
  return json_build_object('ok', true, 'invoice', inv.number);
end $$;

-- ───────────────────────────── seller actions ─────────────────────────────
create or replace function admin_send_invoices(p_ids uuid[]) returns int
language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  update invoices set status = 'sent', sent_at = now(), due_at = now() + make_interval(days => (select pay_window_days from settings where id = 1))
   where id = any(p_ids) and status = 'draft';
  get diagnostics n = row_count; return n;
end $$;

create or replace function admin_mark_invoice_paid(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare inv invoices; cfg settings := settings_row(); paid int;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  update invoices set status = 'paid', paid_at = now() where id = p_id and status in ('draft','sent') returning * into inv;
  if inv.id is null then return; end if;
  -- gold star VIP is earned after enough fully paid stacks
  select count(*) into paid from stacks st where st.user_id = inv.user_id
     and exists (select 1 from invoices i where i.stack_id = st.id and i.status = 'paid')
     and not exists (select 1 from invoices i where i.stack_id = st.id and i.status in ('draft','sent'));
  update profiles set paid_stacks = paid,
         is_vip = is_vip or (cfg.vip_after_paid > 0 and paid >= cfg.vip_after_paid)
   where user_id = inv.user_id;
end $$;

-- a stack ditcher: invoices void, deposit lost, cards back to the archive, optionally block the account
create or replace function admin_forfeit_stack(p_stack uuid, p_block boolean default false) returns void
language plpgsql volatile security definer set search_path = public as $$
declare st stacks;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into st from stacks where id = p_stack for update;
  update invoices set status = 'void' where stack_id = p_stack and status in ('draft','sent');
  update sale_cards set status = 'archive', winner = null, win_letter = null, win_cents = null, stack_id = null,
         archive_cents = coalesce(archive_cents, win_cents)
   where stack_id = p_stack and status in ('won','archive_sold')
     and not exists (select 1 from invoices i, jsonb_array_elements(i.cards) e where i.stack_id = p_stack and i.status = 'paid' and e->>'card_id' = sale_cards.id::text);
  update stacks set status = 'closed', deposit_status = case when deposit_status in ('paid','owed') then 'forfeited' else deposit_status end where id = p_stack;
  if p_block then update profiles set blocked = true where user_id = st.user_id; end if;
end $$;

-- a late claim by hand, only for a card nobody won
create or replace function admin_late_claim(p_card uuid, p_user uuid, p_letter text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare c sale_cards; s sales; st stacks; cents int;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into c from sale_cards where id = p_card for update;
  if c.status not in ('archive','open') or c.winner is not null then raise exception 'already_won'; end if;
  select * into s from sales where id = c.sale_id;
  cents := letter_cents(s, upper(p_letter));
  if cents is null then raise exception 'bad_letter'; end if;
  st := open_stack_for(p_user, s.seller_id);
  update sale_cards set status = 'won', winner = p_user, win_letter = upper(p_letter), win_cents = cents, stack_id = st.id, sold_at = now() where id = c.id;
end $$;

create or replace function admin_make_invoice(p_stack uuid) returns invoices
language plpgsql volatile security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  return build_invoice(p_stack, null, 'manual', false);
end $$;

-- ───────────────────────────── seller views ─────────────────────────────
-- the stack dashboard: one row per stack
create or replace function admin_stacks() returns table (
  stack_id uuid, code text, user_id uuid, handle text, x_handle text, email text, is_vip boolean, vip_limit_cents int, blocked boolean,
  status text, deposit_status text, deposit_cents int, sales_done int, imported boolean, seller_name text,
  cards int, total_cents int, invoiced_cents int, paid_cents int, owed_cents int, drafts int, sent int, paid int,
  ship_name text, ship_address text, opened_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  return query
  select st.id, st.code, st.user_id, p.handle, p.x_handle, p.email, p.is_vip, coalesce(p.vip_limit_cents, (select vip_limit_cents from settings where id = 1)), p.blocked,
         st.status, st.deposit_status, st.deposit_cents, st.sales_done, st.imported, sl.name,
         ((select count(*) from sale_cards c where c.stack_id = st.id and c.status in ('won','archive_sold')) + (select count(*) from stack_items i where i.stack_id = st.id))::int,
         stack_total(st.id),
         coalesce((select sum(i.total_cents) from invoices i where i.stack_id = st.id and i.status in ('sent','paid')), 0)::int,
         coalesce((select sum(i.total_cents) from invoices i where i.stack_id = st.id and i.status = 'paid'), 0)::int,
         coalesce((select sum(i.total_cents) from invoices i where i.stack_id = st.id and i.status = 'sent'), 0)::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'draft')::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'sent')::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'paid')::int,
         p.ship_name, p.ship_address, st.opened_at
    from stacks st left join profiles p on p.user_id = st.user_id left join sellers sl on sl.id = st.seller_id
   order by st.status = 'closed', st.code, st.opened_at desc;
end $$;

create or replace function admin_stack_detail(p_stack uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare st stacks; r json;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into st from stacks where id = p_stack;
  select json_build_object(
    'stack', to_json(st), 'profile', (select to_json(p) from profiles p where p.user_id = st.user_id), 'total_cents', stack_total(st.id),
    'cards', coalesce((select json_agg(json_build_object('card_id', c.id, 'sale', s.name, 'post', b.num, 'num', c.num, 'letter', c.win_letter, 'cents', c.win_cents, 'title', c.title, 'location', c.location, 'front', c.front_path) order by s.closes_at, b.num, c.num)
               from sale_cards c join sales s on s.id = c.sale_id join boards b on b.id = c.board_id where c.stack_id = st.id and c.status in ('won','archive_sold')), '[]'::json),
    'items', coalesce((select json_agg(i order by i.created_at) from stack_items i where i.stack_id = st.id), '[]'::json),
    'invoices', coalesce((select json_agg(i order by i.created_at) from invoices i where i.stack_id = st.id), '[]'::json),
    'claims', coalesce((select json_agg(json_build_object('letter', k.letter, 'cents', k.cents, 'sale', s.name, 'post', b.num, 'num', c.num, 'confirmed_at', k.confirmed_at,
               'state', case when (card_leader(k.card_id)).id = k.id then 'leading' else 'bumped' end) order by k.confirmed_at desc)
               from claims k join sales s on s.id = k.sale_id join sale_cards c on c.id = k.card_id join boards b on b.id = k.board_id
              where k.user_id = st.user_id and k.status = 'active' and s.status = 'active'), '[]'::json)
  ) into r;
  return r;
end $$;

-- a sale's cards with every claim on them, best first (claims by listing)
create or replace function admin_sale_detail(p_sale uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select coalesce(json_agg(x order by x.num), '[]'::json) into r from (
    select c.id as card_id, c.num, c.spot, b.num as post, c.front_path as front, c.back_path as back, c.title, c.details, c.location, c.status,
           c.win_letter, c.win_cents, wp.handle as winner, c.archive_cents,
           coalesce((select json_agg(json_build_object('letter', k.letter, 'handle', p.handle, 'spot', p.spot, 'confirmed_at', k.confirmed_at, 'status', k.status,
                     'leading', (card_leader(c.id)).id = k.id) order by letter_rank(k.letter), k.confirmed_at)
                     from claims k join profiles p on p.user_id = k.user_id
                    where (k.card_id = c.id and k.letter <> 'C' or k.board_id = c.board_id and k.letter = 'C') and k.status in ('active','won','lost')), '[]'::json) as claims
      from sale_cards c join boards b on b.id = c.board_id left join profiles wp on wp.user_id = c.winner
     where c.sale_id = p_sale) x;
  return r;
end $$;

create or replace function admin_buyers() returns table (
  user_id uuid, handle text, x_handle text, email text, spot text, is_vip boolean, vip_limit_cents int, blocked boolean, paid_stacks int,
  unpaid_cents int, exposure_cents int, open_stack text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  return query
  select p.user_id, p.handle, p.x_handle, p.email, p.spot, p.is_vip, p.vip_limit_cents, p.blocked, p.paid_stacks,
         coalesce((select sum(i.total_cents) from invoices i where i.user_id = p.user_id and i.status = 'sent'), 0)::int,
         buyer_exposure(p.user_id),
         (select st.status from stacks st where st.user_id = p.user_id and st.status in ('open','ship_requested','ready') order by st.opened_at desc limit 1),
         p.created_at
    from profiles p order by p.spot nulls last, p.created_at;
end $$;

-- ───────────────────────────── security ─────────────────────────────
alter table sellers enable row level security;  alter table events enable row level security;
alter table profiles enable row level security; alter table sales enable row level security;
alter table boards enable row level security;   alter table sale_cards enable row level security;
alter table claims enable row level security;   alter table stacks enable row level security;
alter table stack_items enable row level security; alter table invoices enable row level security;
alter table imported_stacks enable row level security; alter table feedback enable row level security;

drop policy if exists sellers_read on sellers;   create policy sellers_read on sellers for select using (true);
drop policy if exists sellers_admin on sellers;  create policy sellers_admin on sellers for all using (is_admin()) with check (is_admin());
drop policy if exists events_read on events;     create policy events_read on events for select using (true);
drop policy if exists events_admin on events;    create policy events_admin on events for all using (is_admin()) with check (is_admin());
drop policy if exists profiles_own on profiles;  create policy profiles_own on profiles for select using (user_id = auth.uid() or is_admin());
drop policy if exists profiles_admin on profiles; create policy profiles_admin on profiles for update using (is_admin()) with check (is_admin());
drop policy if exists sales_read on sales;       create policy sales_read on sales for select using (published or is_admin());
drop policy if exists sales_admin on sales;      create policy sales_admin on sales for all using (is_admin()) with check (is_admin());
drop policy if exists boards_read on boards;     create policy boards_read on boards for select using (is_admin());
drop policy if exists boards_admin on boards;    create policy boards_admin on boards for all using (is_admin()) with check (is_admin());
drop policy if exists sale_cards_admin on sale_cards; create policy sale_cards_admin on sale_cards for all using (is_admin()) with check (is_admin());
drop policy if exists claims_own on claims;      create policy claims_own on claims for select using (user_id = auth.uid() or is_admin());
drop policy if exists stacks_own on stacks;      create policy stacks_own on stacks for select using (user_id = auth.uid() or is_admin());
drop policy if exists stacks_admin on stacks;    create policy stacks_admin on stacks for all using (is_admin()) with check (is_admin());
drop policy if exists items_own on stack_items;  create policy items_own on stack_items for select using (is_admin() or exists (select 1 from stacks s where s.id = stack_id and s.user_id = auth.uid()));
drop policy if exists items_admin on stack_items; create policy items_admin on stack_items for all using (is_admin()) with check (is_admin());
drop policy if exists invoices_own on invoices;  create policy invoices_own on invoices for select using ((user_id = auth.uid() and status <> 'draft') or is_admin());
drop policy if exists invoices_admin on invoices; create policy invoices_admin on invoices for all using (is_admin()) with check (is_admin());
drop policy if exists imported_admin on imported_stacks; create policy imported_admin on imported_stacks for all using (is_admin()) with check (is_admin());
drop policy if exists feedback_admin on feedback; create policy feedback_admin on feedback for all using (is_admin()) with check (is_admin());

revoke all on function next_spot(), open_stack_for(uuid, uuid), build_invoice(uuid, uuid, text, boolean), close_sale(uuid),
  card_leader(uuid), buyer_exposure(uuid), stack_total(uuid), settings_row() from public, anon, authenticated;
grant execute on function brick_sales(), brick_board(uuid), brick_archive(text), public_brick(text), close_due_sales() to anon, authenticated;
grant execute on function ensure_profile(), update_profile(jsonb), claim_card(uuid, text), cancel_claim(uuid), my_brick(),
  request_shipping(uuid), send_feedback(text), buy_leftover(uuid, boolean) to authenticated;
grant execute on function admin_send_invoices(uuid[]), admin_mark_invoice_paid(uuid), admin_forfeit_stack(uuid, boolean),
  admin_late_claim(uuid, uuid, text), admin_make_invoice(uuid), admin_stacks(), admin_stack_detail(uuid), admin_sale_detail(uuid), admin_buyers() to authenticated;
revoke all on function ensure_profile(), update_profile(jsonb), claim_card(uuid, text), cancel_claim(uuid), my_brick(),
  request_shipping(uuid), send_feedback(text), buy_leftover(uuid, boolean),
  admin_send_invoices(uuid[]), admin_mark_invoice_paid(uuid), admin_forfeit_stack(uuid, boolean), admin_late_claim(uuid, uuid, text), admin_make_invoice(uuid),
  admin_stacks(), admin_stack_detail(uuid), admin_sale_detail(uuid), admin_buyers() from public, anon;
-- (functions are executable by PUBLIC by default; the grants above give signed-in users back what they need)
grant execute on function ensure_profile(), update_profile(jsonb), claim_card(uuid, text), cancel_claim(uuid), my_brick(),
  request_shipping(uuid), send_feedback(text), buy_leftover(uuid, boolean),
  admin_send_invoices(uuid[]), admin_mark_invoice_paid(uuid), admin_forfeit_stack(uuid, boolean), admin_late_claim(uuid, uuid, text), admin_make_invoice(uuid),
  admin_stacks(), admin_stack_detail(uuid), admin_sale_detail(uuid), admin_buyers() to authenticated;

-- close sales on the minute even when nobody has the site open (Supabase's pg_cron; skipped where it isn't available)
do $$ begin
  create extension if not exists pg_cron;
  perform cron.unschedule(jobid) from cron.job where jobname = 'brick-close-sales';
  perform cron.schedule('brick-close-sales', '* * * * *', 'select public.close_due_sales()');
exception when others then raise notice 'pg_cron not available: sales close when the site is next opened';
end $$;
