-- Bounty cards. A seller picks cards in a sale, by hand or at random, and gives each a prize. Whoever takes the card at full price
-- (an A or a full claim, which nobody can beat) wins the prize right then; otherwise it goes to whoever wins the card when the sale closes.
-- The winner gets an alert. Invoice credit comes off their next invoice by itself. Run after round3.sql. Safe to run more than once.
create table if not exists bounties (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade, card_id uuid not null unique references sale_cards(id) on delete cascade, seller_id uuid references sellers(id) on delete set null,
  prize text not null check (length(prize) between 1 and 80),
  credit_cents int not null default 0 check (credit_cents between 0 and 100000),   -- above 0: money off the winner's next invoice from this seller
  shown boolean not null default false,                                            -- buyers see it on the card; otherwise it's a surprise
  winner uuid, won_at timestamptz, won_by text check (won_by in ('full','close')), given_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists bounties_sale on bounties (sale_id);
create index if not exists bounties_winner on bounties (winner) where winner is not null;
-- which invoices a credit came off. A void invoice gives the credit back.
create table if not exists bounty_uses (
  bounty_id uuid not null references bounties(id) on delete cascade, invoice_id uuid not null references invoices(id) on delete cascade, cents int not null, primary key (bounty_id, invoice_id)
);
create index if not exists bounty_uses_invoice on bounty_uses (invoice_id);
alter table bounties enable row level security; alter table bounty_uses enable row level security;
revoke all on table bounties, bounty_uses from anon, authenticated;
grant select on table bounties to authenticated;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'bounties' and policyname = 'bounties_seller') then
    create policy bounties_seller on bounties for select using (can_store(seller_id));   -- buyers only ever see them through the functions below
  end if;
end $$;

alter table buyer_alerts drop constraint if exists buyer_alerts_kind_check;
alter table buyer_alerts add constraint buyer_alerts_kind_check check (kind in ('new_sale','soon','invoice','won','outbid','bounty'));
create or replace function wants_email(p_prefs jsonb, p_kind text) returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_prefs->'alerts'->>(case when p_kind in ('won','outbid','bounty') then 'claims' else p_kind end), '') = 'true' $$;

create or replace function bounty_left(p_id uuid) returns int language sql stable security definer set search_path = public as $$
  select b.credit_cents - coalesce((select sum(u.cents) from bounty_uses u join invoices i on i.id = u.invoice_id where u.bounty_id = b.id and i.status <> 'void'), 0)::int from bounties b where b.id = p_id $$;

-- ───────────────────────────── winning one ─────────────────────────────
create or replace function award_bounty(p_card uuid, p_user uuid, p_by text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare b bounties; c sale_cards; s sales;
begin
  update bounties set winner = p_user, won_at = now(), won_by = p_by where card_id = p_card and winner is null returning * into b;
  if b.id is null then return; end if;
  select * into c from sale_cards where id = p_card; select * into s from sales where id = c.sale_id;
  perform add_alert(p_user, 'bounty', b.id, s.id, c.id, 'You won a bounty: ' || b.prize,
    'Card #' || c.num || ' in ' || s.name || ' was a bounty card. ' || case when b.credit_cents > 0 then '$' || to_char(b.credit_cents / 100.0, 'FM999990.00') || ' comes off your next invoice by itself.' else 'The seller will get your prize to you.' end);
end $$;
create or replace function bounty_on_claim() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform award_bounty(new.card_id, new.user_id, 'full'); return new; end $$;
create or replace trigger claims_bounty after insert on claims for each row when (new.letter in ('F','A') and new.status = 'active') execute function bounty_on_claim();
create or replace function bounty_on_win() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform award_bounty(new.id, new.winner, 'close'); return new; end $$;
create or replace trigger sale_cards_bounty after update of status on sale_cards for each row when (old.status = 'open' and new.status = 'won' and new.winner is not null) execute function bounty_on_win();

-- credit comes off the next invoice that has cards on it, as an adjustment the seller can see and change
create or replace function bounty_on_invoice() returns trigger
language plpgsql security definer set search_path = public as $$
declare b record; room int := new.total_cents; take int; off int := 0;
begin
  for b in select * from bounties where winner = new.user_id and credit_cents > 0 and seller_id is not distinct from new.seller_id order by won_at for update loop
    take := least(room, bounty_left(b.id));
    continue when take <= 0;
    insert into bounty_uses (bounty_id, invoice_id, cents) values (b.id, new.id, take);
    room := room - take; off := off + take;
  end loop;
  if off > 0 then
    update invoices set adjust_cents = adjust_cents - off, total_cents = total_cents - off,
           note = concat_ws(' ', nullif(note, ''), 'Includes $' || to_char(off / 100.0, 'FM999990.00') || ' bounty credit.') where id = new.id;
  end if;
  return new;
end $$;
create or replace trigger invoices_bounty after insert on invoices for each row when (new.cards_cents > 0 and new.status = 'draft') execute function bounty_on_invoice();

-- same as round3.sql, except that a bounty credit stays on the invoice made while closing out
create or replace function admin_close_stacks(p_ids uuid[], p_close boolean default true) returns json
language plpgsql volatile security definer set search_path = public as $$
declare st stacks; i uuid; inv invoices; n int := 0; cents bigint := 0; skipped jsonb := '[]'::jsonb; was text;
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  if exists (select 1 from stacks where id = any(p_ids) and not can_store(seller_id)) then raise exception 'not_allowed'; end if;
  for st in select * from stacks where id = any(p_ids) order by id for update loop
    continue when st.status = 'closed';
    if p_close and exists (select 1 from claims k join sales s on s.id = k.sale_id where k.user_id = st.user_id and k.status = 'active' and s.status = 'active' and s.seller_id is not distinct from st.seller_id) then
      skipped := skipped || jsonb_build_object('stack_id', st.id, 'code', st.code, 'handle', (select handle from profiles where user_id = st.user_id));
      continue;
    end if;
    -- cards no invoice covers yet get one, for the cards only: closing out never adds a deposit or shipping
    was := st.deposit_status;
    inv := build_invoice(st.id, null, 'manual', false);
    if inv.id is not null then
      if inv.cards_cents = 0 then delete from invoices where id = inv.id;   -- it was only the deposit or shipping, made just above
      else update invoices set deposit_cents = 0, credit_cents = 0, shipping_cents = 0, total_cents = greatest(0, cards_cents + adjust_cents) where id = inv.id; end if;
      update stacks set deposit_status = was where id = st.id;
    end if;
    select cents + coalesce(sum(total_cents), 0) into cents from invoices where stack_id = st.id and status in ('draft','sent');
    for i in select id from invoices where stack_id = st.id and status in ('draft','sent') loop perform admin_mark_invoice_paid(i); end loop;
    if p_close then
      update stacks set status = 'closed', closed_from = st.status, closed_at = now(), deposit_status = case when deposit_status = 'owed' then 'waived' else deposit_status end where id = st.id;
    end if;
    n := n + 1;
  end loop;
  return json_build_object('done', n, 'marked_paid_cents', cents, 'skipped', skipped);
end $$;

-- ───────────────────────────── the seller's side ─────────────────────────────
-- puts the same prize on the cards given, or, with p_random, on that many random cards nobody has claimed yet.
-- Returns the card numbers. A card already taken at full price can't become a bounty, and a bounty buyers can see can't change mid-sale.
create or replace function admin_set_bounties(p_sale uuid, p_cards uuid[], p_random int, p_prize text, p_credit_cents int, p_shown boolean) returns json
language plpgsql volatile security definer set search_path = public as $$
declare s sales; ids uuid[]; pz text := trim(coalesce(p_prize, '')); cr int := coalesce(p_credit_cents, 0);
begin
  select * into s from sales where id = p_sale for update;   -- the same lock a claim takes
  if not found or not can_store(s.seller_id) then raise exception 'not_allowed'; end if;
  if s.status = 'closed' or now() >= s.closes_at then raise exception 'closed'; end if;
  if p_shown is null then raise exception 'choose_shown'; end if;
  if cr < 0 or cr > 100000 then raise exception 'bad_credit'; end if;
  if pz = '' and cr > 0 then pz := '$' || regexp_replace(to_char(cr / 100.0, 'FM999990.00'), '\.00$', '') || ' stack credit'; end if;
  if pz = '' or length(pz) > 80 then raise exception 'bad_prize'; end if;
  if p_random is not null then
    if p_random not between 1 and 500 then raise exception 'bad_count'; end if;
    select array_agg(id) into ids from (select c.id from sale_cards c where c.sale_id = s.id and c.status = 'open' and not exists (select 1 from bounties b where b.card_id = c.id)
      and (card_leader(c.id)).id is null order by gen_random_uuid() limit p_random) x;
    if coalesce(array_length(ids, 1), 0) < p_random then raise exception 'not_enough_cards:%', coalesce(array_length(ids, 1), 0); end if;
  else
    select array_agg(id) into ids from sale_cards where sale_id = s.id and id = any(p_cards) and status = 'open';
    if ids is null then raise exception 'not_available'; end if;
    if exists (select 1 from claims k where k.card_id = any(ids) and k.status = 'active' and k.letter in ('F','A')) then raise exception 'already_taken'; end if;
    if s.published and now() >= s.opens_at and exists (select 1 from bounties where card_id = any(ids) and shown) then raise exception 'buyers_saw_it'; end if;
  end if;
  insert into bounties (sale_id, card_id, seller_id, prize, credit_cents, shown) select s.id, x, s.seller_id, pz, cr, p_shown from unnest(ids) x
    on conflict (card_id) do update set prize = excluded.prize, credit_cents = excluded.credit_cents, shown = excluded.shown where bounties.winner is null;
  return (select json_agg(num order by num) from sale_cards where id = any(ids));
end $$;

create or replace function admin_remove_bounty(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare b bounties; s sales;
begin
  select * into b from bounties where id = p_id;
  if not found or not can_store(b.seller_id) then raise exception 'not_allowed'; end if;
  select * into s from sales where id = b.sale_id for update;
  select * into b from bounties where id = p_id for update;
  if b.winner is not null then raise exception 'already_won'; end if;
  if b.shown and s.published and s.status <> 'closed' and now() >= s.opens_at and now() < s.closes_at then raise exception 'buyers_saw_it'; end if;
  delete from bounties where id = p_id;
end $$;

create or replace function admin_bounty_given(p_id uuid, p_given boolean) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  update bounties set given_at = case when p_given then now() end where id = p_id and winner is not null and can_store(seller_id);
  if not found then raise exception 'not_allowed'; end if;
end $$;

-- every bounty in a sale, or (no sale given) every prize a store still has to hand over
create or replace function admin_bounties(p_sale uuid default null) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() or (p_sale is not null and not can_store(store_of_sale(p_sale))) then raise exception 'not_allowed'; end if;
  return coalesce((select json_agg(json_build_object('id', b.id, 'card_id', b.card_id, 'num', c.num, 'post', d.num, 'sale', s.name, 'seller_id', b.seller_id, 'prize', b.prize, 'credit_cents', b.credit_cents, 'left_cents', bounty_left(b.id),
      'shown', b.shown, 'winner_id', b.winner, 'winner', p.handle, 'won_at', b.won_at, 'won_by', b.won_by, 'given_at', b.given_at) order by c.num)
    from bounties b join sale_cards c on c.id = b.card_id join boards d on d.id = c.board_id join sales s on s.id = b.sale_id left join profiles p on p.user_id = b.winner
   where can_store(b.seller_id) and case when p_sale is not null then b.sale_id = p_sale else b.winner is not null and b.credit_cents = 0 and b.given_at is null end), '[]'::json);
end $$;

-- ───────────────────────────── what buyers see ─────────────────────────────
-- only the bounties the seller chose to show, and only once the cards are up
create or replace function sale_bounties(p_sale uuid) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('card_id', b.card_id, 'prize', b.prize, 'won', b.winner is not null)), '[]'::json)
    from bounties b join sales s on s.id = b.sale_id where b.sale_id = p_sale and b.shown and s.published and s.removed_at is null and now() >= s.opens_at $$;
create or replace function my_bounties() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', b.id, 'card_id', b.card_id, 'num', c.num, 'sale', s.name, 'prize', b.prize, 'credit_cents', b.credit_cents, 'left_cents', bounty_left(b.id), 'given', b.given_at is not null, 'won_at', b.won_at) order by b.won_at desc), '[]'::json)
    from bounties b join sale_cards c on c.id = b.card_id join sales s on s.id = b.sale_id where b.winner = auth.uid() $$;

-- ───────────────────────────── who may call what ─────────────────────────────
revoke all on function bounty_left(uuid), award_bounty(uuid, uuid, text), bounty_on_claim(), bounty_on_win(), bounty_on_invoice(), wants_email(jsonb, text) from public, anon, authenticated;
revoke all on function admin_set_bounties(uuid, uuid[], int, text, int, boolean), admin_remove_bounty(uuid), admin_bounty_given(uuid, boolean), admin_bounties(uuid), my_bounties(), sale_bounties(uuid) from public, anon;
grant execute on function admin_set_bounties(uuid, uuid[], int, text, int, boolean), admin_remove_bounty(uuid), admin_bounty_given(uuid, boolean), admin_bounties(uuid), my_bounties() to authenticated;
grant execute on function sale_bounties(uuid) to anon, authenticated;
