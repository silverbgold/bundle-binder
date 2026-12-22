-- Brick Room · stores: every seller runs their own store inside the one site.
-- Run after schema.sql, brick.sql and seller_invites.sql. Safe to run again.
-- (Store logins come from invite links: see seller_invites.sql.)
--
-- Who can do what:
--   owner        a login in admins with no store (seller_id is null): sees and runs everything,
--                including the house store (sales with no seller), site settings and fees.
--   store seller a login in admins tied to one store (seller_id): sees and runs only that store's
--                sales, stacks, invoices and buyers, and edits that store's profile.
-- is_admin() means owner. is_staff() means any dashboard login. can_store(x) decides per store.
-- Brick Room takes a fee (settings.platform_fee_pct, 3%) on every card sold in other sellers' stores.

-- ───────────────────────────── tables ─────────────────────────────
alter table admins add column if not exists seller_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'admins_seller_fk') then
    alter table admins add constraint admins_seller_fk foreign key (seller_id) references sellers(id) on delete cascade;
  end if;
end $$;

alter table sellers add column if not exists slug text not null default '';
alter table sellers add column if not exists bio text not null default '';
alter table sellers add column if not exists logo_path text not null default '';
alter table sellers add column if not exists active boolean not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'sellers_slug_ok') then
    alter table sellers add constraint sellers_slug_ok check (slug = '' or (slug ~ '^[a-z0-9][a-z0-9-]{1,29}$' and slug not in ('house', 'admin', 'seller', 'sellers', 'store', 'stores')));
  end if;
end $$;
create unique index if not exists sellers_slug_key on sellers (slug) where slug <> '';

-- the house store: Brick's own sales (no seller)
alter table settings add column if not exists house_name text not null default '';
alter table settings add column if not exists house_slug text not null default 'brick';
alter table settings add column if not exists house_bio  text not null default '';
alter table settings add column if not exists house_logo text not null default '';
alter table settings add column if not exists platform_fee_pct numeric(5,2) not null default 3 check (platform_fee_pct between 0 and 50);

-- each invoice remembers its store and the fee rate when it was made
alter table invoices add column if not exists seller_id uuid references sellers(id) on delete set null;
alter table invoices add column if not exists fee_pct numeric(5,2) not null default 0;
alter table invoices add column if not exists fee_cents int not null default 0;
update invoices i set seller_id = st.seller_id from stacks st where st.id = i.stack_id and i.seller_id is distinct from st.seller_id;
create index if not exists invoices_seller_idx on invoices (seller_id, status);

create table if not exists seller_fee_payments (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers(id) on delete cascade,
  cents int not null check (cents <> 0),
  note text not null default '',
  recorded_by uuid,
  paid_at timestamptz not null default now()
);


-- ───────────────────────────── who am I ─────────────────────────────
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid() and seller_id is null);
$$;
create or replace function is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;
create or replace function my_store() returns uuid
language sql stable security definer set search_path = public as $$
  select seller_id from admins where user_id = auth.uid();
$$;
create or replace function can_store(p_seller uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or (p_seller is not null and exists (select 1 from admins where user_id = auth.uid() and seller_id = p_seller));
$$;
create or replace function store_of_sale(p_sale uuid) returns uuid
language sql stable security definer set search_path = public as $$ select seller_id from sales where id = p_sale $$;
create or replace function store_of_stack(p_stack uuid) returns uuid
language sql stable security definer set search_path = public as $$ select seller_id from stacks where id = p_stack $$;
create or replace function buyer_in_my_store(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_store() is not null and exists (select 1 from stacks st where st.user_id = p_user and st.seller_id = my_store());
$$;

-- what the dashboard shows this login
create or replace function my_access() returns json
language plpgsql stable security definer set search_path = public as $$
declare a admins; cfg settings;
begin
  select * into a from admins where user_id = auth.uid();
  if not found then return null; end if;
  select * into cfg from settings where id = 1;
  return json_build_object('owner', a.seller_id is null, 'fee_pct', cfg.platform_fee_pct,
    'store', (select to_json(s) from sellers s where s.id = a.seller_id));
end $$;

-- a web-address name from a store name, not taken yet
create or replace function make_store_slug(p_name text, p_except uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare base text := trim(both '-' from regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g')); s text; n int := 1;
begin
  base := left(base, 26); if length(base) < 2 then base := 'store'; end if;
  if base in ('house', 'admin', 'seller', 'sellers', 'store', 'stores') then base := base || '-1'; end if;
  s := base;
  while exists (select 1 from sellers where slug = s and id is distinct from p_except) or s = (select house_slug from settings where id = 1) loop
    n := n + 1; s := base || '-' || n;
  end loop;
  return s;
end $$;

-- ───────────────────────────── fees ─────────────────────────────
create or replace function invoice_store_fee() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.seller_id := (select seller_id from stacks where id = new.stack_id);
    new.fee_pct := case when new.seller_id is null then 0 else coalesce((select platform_fee_pct from settings where id = 1), 0) end;
  elsif not is_admin() then
    new.seller_id := old.seller_id; new.fee_pct := old.fee_pct;   -- only the owner can change a store or a fee rate
  end if;
  new.fee_cents := round(greatest(0, new.cards_cents) * new.fee_pct / 100.0);
  return new;
end $$;
drop trigger if exists invoices_store_fee on invoices;
create trigger invoices_store_fee before insert or update on invoices for each row execute function invoice_store_fee();

-- per store: card sales billed, the fee on them, fee paid to Brick Room, still owed
create or replace function store_fees() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  return coalesce((select json_agg(x order by x.name) from (
    select s.id as seller_id, s.name, s.slug,
           coalesce((select sum(i.cards_cents) from invoices i where i.seller_id = s.id and i.status in ('sent', 'paid')), 0)::int as sold_cents,
           coalesce((select sum(i.fee_cents) from invoices i where i.seller_id = s.id and i.status in ('sent', 'paid')), 0)::int as fee_cents,
           coalesce((select sum(i.fee_cents) from invoices i where i.seller_id = s.id and i.status = 'paid'), 0)::int as fee_on_paid_cents,
           coalesce((select sum(p.cents) from seller_fee_payments p where p.seller_id = s.id), 0)::int as paid_cents,
           coalesce((select sum(i.fee_cents) from invoices i where i.seller_id = s.id and i.status in ('sent', 'paid')), 0)::int
             - coalesce((select sum(p.cents) from seller_fee_payments p where p.seller_id = s.id), 0)::int as owed_cents,
           coalesce((select json_agg(json_build_object('cents', p.cents, 'note', p.note, 'paid_at', p.paid_at) order by p.paid_at desc)
                       from seller_fee_payments p where p.seller_id = s.id), '[]'::json) as payments
      from sellers s where can_store(s.id)) x), '[]'::json);
end $$;

create or replace function record_fee_payment(p_seller uuid, p_cents int, p_note text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  insert into seller_fee_payments (seller_id, cents, note, recorded_by) values (p_seller, p_cents, left(coalesce(p_note, ''), 200), auth.uid());
end $$;

-- ───────────────────────────── stores for buyers ─────────────────────────────
-- every store with what it has on now, the house store first
create or replace function public_stores() returns json
language sql stable security definer set search_path = public as $$
  with cfg as (select * from settings where id = 1),
  counts as (
    select s.seller_id,
           count(*) filter (where sale_state(s) = 'open')::int as live,
           count(*) filter (where sale_state(s) = 'upcoming')::int as upcoming,
           count(*) filter (where sale_state(s) = 'closed')::int as past,
           coalesce(sum((select count(*) from sale_cards c where c.sale_id = s.id and c.status in ('won', 'archive_sold'))), 0)::int as sold
      from sales s where s.published group by s.seller_id),
  stores as (
    select null::uuid as id, coalesce(nullif(cfg.house_name, ''), cfg.brick_name) as name, cfg.house_slug as slug, cfg.house_bio as bio, cfg.house_logo as logo,
           '' as handle, cfg.pay as pay, true as house, 0 as ord, null::timestamptz as created_at
      from cfg
    union all
    select s.id, s.name, s.slug, s.bio, s.logo_path, s.handle, s.pay, false, 1, s.created_at from sellers s where s.active)
  select coalesce(json_agg(json_build_object('id', st.id, 'name', st.name, 'slug', st.slug, 'bio', st.bio, 'logo', st.logo, 'handle', st.handle, 'pay', st.pay,
           'house', st.house, 'live', coalesce(c.live, 0), 'upcoming', coalesce(c.upcoming, 0), 'past', coalesce(c.past, 0), 'sold', coalesce(c.sold, 0))
           order by st.ord, coalesce(c.live, 0) desc, coalesce(c.upcoming, 0) desc, st.name), '[]'::json)
    from stores st left join counts c on c.seller_id is not distinct from st.id;
$$;

-- ───────────────────────────── buyer views, per store ─────────────────────────────
-- take an old sale away. Never while it is scheduled or open. If anyone claimed or bought from it, the sale is hidden and its
-- unsold cards are pulled, but buyers keep their cards and invoices; otherwise it is deleted outright.
alter table sales add column if not exists removed_at timestamptz;
create or replace function remove_sale(p_sale uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
declare s sales;
begin
  select * into s from sales where id = p_sale for update;
  if not found or not can_store(s.seller_id) then raise exception 'not_allowed'; end if;
  if s.published and (s.status <> 'closed' and s.closes_at > now()) then raise exception 'still_running'; end if;
  if s.published and s.status <> 'closed' then perform close_due_sales(); end if;
  if exists (select 1 from sale_cards where sale_id = p_sale and (winner is not null or stack_id is not null))
     or exists (select 1 from claims where sale_id = p_sale) or exists (select 1 from invoices where sale_id = p_sale) then
    update sale_cards set status = 'void' where sale_id = p_sale and status in ('open', 'archive');
    update sales set removed_at = now() where id = p_sale;
    return 'hidden';
  end if;
  delete from sales where id = p_sale;
  return 'deleted';
end $$;
revoke all on function remove_sale(uuid) from public, anon;
grant execute on function remove_sale(uuid) to authenticated;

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
   where s.removed_at is null and (s.published or can_store(s.seller_id))
   order by s.opens_at desc
$$;

-- the first three cards of each sale, for its preview (nothing before the sale opens)
create or replace function sale_covers() returns table (sale_id uuid, fronts text[])
language sql stable security definer set search_path = public as $$
  select s.id, (select array_agg(x.front_path order by x.num) from (select c.front_path, c.num from sale_cards c where c.sale_id = s.id and c.front_path <> '' order by c.num limit 3) x)
    from sales s where s.removed_at is null and now() >= s.opens_at and (s.published or can_store(s.seller_id))
$$;
revoke all on function sale_covers() from public;
grant execute on function sale_covers() to anon, authenticated;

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

-- ───────────────────────────── seller actions, per store ─────────────────────────────
create or replace function admin_send_invoices(p_ids uuid[]) returns int
language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  update invoices set status = 'sent', sent_at = now(), due_at = now() + make_interval(days => (select pay_window_days from settings where id = 1))
   where id = any(p_ids) and status = 'draft' and can_store(seller_id);
  get diagnostics n = row_count; return n;
end $$;

create or replace function admin_mark_invoice_paid(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare inv invoices; cfg settings := settings_row(); paid int;
begin
  select * into inv from invoices where id = p_id;
  if not found or not can_store(inv.seller_id) then raise exception 'not_allowed'; end if;
  update invoices set status = 'paid', paid_at = now() where id = p_id and status in ('draft','sent') returning * into inv;
  if inv.id is null then return; end if;
  select count(*) into paid from stacks st where st.user_id = inv.user_id
     and exists (select 1 from invoices i where i.stack_id = st.id and i.status = 'paid')
     and not exists (select 1 from invoices i where i.stack_id = st.id and i.status in ('draft','sent'));
  update profiles set paid_stacks = paid,
         is_vip = is_vip or (cfg.vip_after_paid > 0 and paid >= cfg.vip_after_paid)
   where user_id = inv.user_id;
end $$;

create or replace function admin_forfeit_stack(p_stack uuid, p_block boolean default false) returns void
language plpgsql volatile security definer set search_path = public as $$
declare st stacks;
begin
  select * into st from stacks where id = p_stack for update;
  if not found or not can_store(st.seller_id) then raise exception 'not_allowed'; end if;
  update invoices set status = 'void' where stack_id = p_stack and status in ('draft','sent');
  update sale_cards set status = 'archive', winner = null, win_letter = null, win_cents = null, stack_id = null,
         archive_cents = coalesce(archive_cents, win_cents)
   where stack_id = p_stack and status in ('won','archive_sold')
     and not exists (select 1 from invoices i, jsonb_array_elements(i.cards) e where i.stack_id = p_stack and i.status = 'paid' and e->>'card_id' = sale_cards.id::text);
  update stacks set status = 'closed', deposit_status = case when deposit_status in ('paid','owed') then 'forfeited' else deposit_status end where id = p_stack;
  if p_block and is_admin() then update profiles set blocked = true where user_id = st.user_id; end if;   -- blocking is site-wide: owner only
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
  if cents is null then raise exception 'bad_letter'; end if;
  st := open_stack_for(p_user, s.seller_id);
  update sale_cards set status = 'won', winner = p_user, win_letter = upper(p_letter), win_cents = cents, stack_id = st.id, sold_at = now() where id = c.id;
end $$;

create or replace function admin_make_invoice(p_stack uuid) returns invoices
language plpgsql volatile security definer set search_path = public as $$
begin
  if not exists (select 1 from stacks where id = p_stack) or not can_store(store_of_stack(p_stack)) then raise exception 'not_allowed'; end if;
  return build_invoice(p_stack, null, 'manual', false);
end $$;

create or replace function admin_stacks() returns table (
  stack_id uuid, code text, user_id uuid, handle text, x_handle text, email text, is_vip boolean, vip_limit_cents int, blocked boolean,
  status text, deposit_status text, deposit_cents int, sales_done int, imported boolean, seller_name text,
  cards int, total_cents int, invoiced_cents int, paid_cents int, owed_cents int, drafts int, sent int, paid int,
  ship_name text, ship_address text, opened_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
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
   where can_store(st.seller_id)
   order by st.status = 'closed', st.code, st.opened_at desc;
end $$;

create or replace function admin_stack_detail(p_stack uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare st stacks; r json;
begin
  select * into st from stacks where id = p_stack;
  if not found or not can_store(st.seller_id) then raise exception 'not_allowed'; end if;
  select json_build_object(
    'stack', to_json(st), 'profile', (select to_json(p) from profiles p where p.user_id = st.user_id), 'total_cents', stack_total(st.id),
    'cards', coalesce((select json_agg(json_build_object('card_id', c.id, 'sale', s.name, 'post', b.num, 'num', c.num, 'letter', c.win_letter, 'cents', c.win_cents, 'title', c.title, 'location', c.location, 'front', c.front_path) order by s.closes_at, b.num, c.num)
               from sale_cards c join sales s on s.id = c.sale_id join boards b on b.id = c.board_id where c.stack_id = st.id and c.status in ('won','archive_sold')), '[]'::json),
    'items', coalesce((select json_agg(i order by i.created_at) from stack_items i where i.stack_id = st.id), '[]'::json),
    'invoices', coalesce((select json_agg(i order by i.created_at) from invoices i where i.stack_id = st.id), '[]'::json),
    'claims', coalesce((select json_agg(json_build_object('letter', k.letter, 'cents', k.cents, 'sale', s.name, 'post', b.num, 'num', c.num, 'confirmed_at', k.confirmed_at,
               'state', case when (card_leader(k.card_id)).id = k.id then 'leading' else 'bumped' end) order by k.confirmed_at desc)
               from claims k join sales s on s.id = k.sale_id join sale_cards c on c.id = k.card_id join boards b on b.id = k.board_id
              where k.user_id = st.user_id and k.status = 'active' and s.status = 'active' and s.seller_id is not distinct from st.seller_id), '[]'::json)
  ) into r;
  return r;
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
                    where (k.card_id = c.id and k.letter <> 'C' or k.board_id = c.board_id and k.letter = 'C') and k.status in ('active','won','lost')), '[]'::json) as claims
      from sale_cards c join boards b on b.id = c.board_id left join profiles wp on wp.user_id = c.winner
     where c.sale_id = p_sale) x;
  return r;
end $$;

-- the owner sees every buyer; a store sees its own buyers and only what they owe that store
create or replace function admin_buyers() returns table (
  user_id uuid, handle text, x_handle text, email text, spot text, is_vip boolean, vip_limit_cents int, blocked boolean, paid_stacks int,
  unpaid_cents int, exposure_cents int, open_stack text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  return query
  select p.user_id, p.handle, p.x_handle, p.email, p.spot, p.is_vip, p.vip_limit_cents, p.blocked, p.paid_stacks,
         coalesce((select sum(i.total_cents) from invoices i where i.user_id = p.user_id and i.status = 'sent' and can_store(i.seller_id)), 0)::int,
         case when is_admin() then buyer_exposure(p.user_id) else 0 end,
         (select st.status from stacks st where st.user_id = p.user_id and st.status in ('open','ship_requested','ready') and can_store(st.seller_id) order by st.opened_at desc limit 1),
         p.created_at
    from profiles p
   where is_admin() or buyer_in_my_store(p.user_id)
   order by p.spot nulls last, p.created_at;
end $$;

-- ───────────────────────────── row security, per store ─────────────────────────────
alter table seller_fee_payments enable row level security;
drop policy if exists fee_payments_read on seller_fee_payments; create policy fee_payments_read on seller_fee_payments for select using (can_store(seller_id));
-- a store edits its own page, but only the owner hides a store; nobody takes the house store's address
create or replace function seller_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() and new.active is distinct from old.active then new.active := old.active; end if;
  if new.slug <> '' and new.slug = (select house_slug from settings where id = 1) then raise exception 'That web address is taken. Try another.'; end if;
  return new;
end $$;
drop trigger if exists seller_guard on sellers;
create trigger seller_guard before update on sellers for each row execute function seller_guard();

drop policy if exists sellers_own on sellers;     create policy sellers_own on sellers for update using (id = my_store()) with check (id = my_store());
drop policy if exists profiles_own on profiles;   create policy profiles_own on profiles for select using (user_id = auth.uid() or is_admin() or buyer_in_my_store(user_id));
drop policy if exists sales_read on sales;        create policy sales_read on sales for select using (published or can_store(seller_id));
drop policy if exists sales_admin on sales;       create policy sales_admin on sales for all using (can_store(seller_id)) with check (can_store(seller_id));
drop policy if exists boards_read on boards;      create policy boards_read on boards for select using (can_store(store_of_sale(sale_id)));
drop policy if exists boards_admin on boards;     create policy boards_admin on boards for all using (can_store(store_of_sale(sale_id))) with check (can_store(store_of_sale(sale_id)));
drop policy if exists sale_cards_admin on sale_cards; create policy sale_cards_admin on sale_cards for all using (can_store(store_of_sale(sale_id))) with check (can_store(store_of_sale(sale_id)));
drop policy if exists claims_own on claims;       create policy claims_own on claims for select using (user_id = auth.uid() or can_store(store_of_sale(sale_id)));
drop policy if exists stacks_own on stacks;       create policy stacks_own on stacks for select using (user_id = auth.uid() or can_store(seller_id));
drop policy if exists stacks_admin on stacks;     create policy stacks_admin on stacks for all using (can_store(seller_id)) with check (can_store(seller_id));
drop policy if exists items_own on stack_items;   create policy items_own on stack_items for select using (can_store(store_of_stack(stack_id)) or exists (select 1 from stacks s where s.id = stack_id and s.user_id = auth.uid()));
drop policy if exists items_admin on stack_items; create policy items_admin on stack_items for all using (can_store(store_of_stack(stack_id))) with check (can_store(store_of_stack(stack_id)));
drop policy if exists invoices_own on invoices;   create policy invoices_own on invoices for select using ((user_id = auth.uid() and status <> 'draft') or can_store(seller_id));
drop policy if exists invoices_admin on invoices; create policy invoices_admin on invoices for all using (can_store(seller_id)) with check (can_store(seller_id));

-- every dashboard login can upload card photos and store logos
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'objects') then
    execute 'drop policy if exists card_photos_write on storage.objects';
    execute 'create policy card_photos_write on storage.objects for insert with check (bucket_id = ''card-photos'' and public.is_staff())';
    execute 'drop policy if exists card_photos_update on storage.objects';
    execute 'create policy card_photos_update on storage.objects for update using (bucket_id = ''card-photos'' and public.is_staff())';
  end if;
end $$;

-- the row rules call these for every visitor, signed in or not (they answer false for visitors)
grant execute on function is_staff(), my_store(), can_store(uuid), store_of_sale(uuid), store_of_stack(uuid), buyer_in_my_store(uuid) to anon, authenticated;
revoke all on function my_access(), make_store_slug(text, uuid), store_fees(), record_fee_payment(uuid, int, text) from public, anon;
grant execute on function my_access(), make_store_slug(text, uuid), store_fees(), record_fee_payment(uuid, int, text) to authenticated;
grant execute on function public_stores() to anon, authenticated;
grant select on seller_fee_payments to authenticated;
revoke all on function invoice_store_fee(), seller_guard() from public, anon, authenticated;   -- trigger-only
