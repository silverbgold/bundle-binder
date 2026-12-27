-- Closing out finished stacks, erasing and re-importing stacking spots, and held stacks with a start date.
-- Run after round2.sql. Safe to run more than once. Nothing here changes a stack or a spot until an owner presses the button.
alter table stacks add column if not exists closed_at timestamptz;            -- set when a seller closes a finished stack out
alter table stacks add column if not exists closed_from text;                 -- what it was before, for Reopen
alter table stack_items add column if not exists import_id uuid;              -- which imported row this came from, so importing again replaces it
alter table imported_stacks add column if not exists started_on date;         -- when the held stack was started
alter table imported_stacks add column if not exists paid_cents int;          -- what the tracker said they paid
alter table imported_stacks add column if not exists needed_cents int;        -- what the tracker said they still need for free shipping, in dollars

-- every spot an owner erased, moved or imported, so it can be looked up (and an erase undone)
create table if not exists spot_log (
  id bigint generated always as identity primary key, batch uuid not null, action text not null check (action in ('erase','undo','import','moved','edit')),
  user_id uuid not null, handle text not null default '', x_handle text not null default '', old_spot text, new_spot text,
  at timestamptz not null default now(), by_user uuid default auth.uid()
);
create index if not exists spot_log_at on spot_log (at desc);
alter table spot_log enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'spot_log' and policyname = 'spot_log_read') then
    create policy spot_log_read on spot_log for select using (is_admin());
  end if;
end $$;
revoke all on table spot_log from anon, authenticated;
grant select on table spot_log to authenticated;

-- a stack that isn't finished always shows its buyer's current spot; shipped and closed ones keep the spot they had
create or replace function spot_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update stacks set code = coalesce(new.spot, '') where user_id = new.user_id and status in ('open','ship_requested','ready') and code is distinct from coalesce(new.spot, '');
  return new;
end $$;
create or replace trigger profiles_spot_changed after update of spot on profiles for each row when (old.spot is distinct from new.spot) execute function spot_changed();

-- same as before, plus: a buyer whose spot was erased gets one again on their next claim, even if their stack is already open
create or replace function open_stack_for(p_user uuid, p_seller uuid) returns stacks
language plpgsql volatile security definer set search_path = public as $$
declare st stacks; p profiles; s settings := settings_row();
begin
  select * into p from profiles where user_id = p_user for update;
  if p.spot is null then update profiles set spot = next_spot() where user_id = p_user returning * into p; end if;
  select * into st from stacks where user_id = p_user and seller_id is not distinct from p_seller and status in ('open','ship_requested') for update;
  if found then return st; end if;
  insert into stacks (user_id, seller_id, code, deposit_status, deposit_cents)
  values (p_user, p_seller, p.spot, case when p.is_vip then 'waived' else 'owed' end, case when p.is_vip then 0 else s.deposit_cents end)
  returning * into st;
  return st;
end $$;

-- ───────────────────────────── mark paid and close out ─────────────────────────────
-- Marks everything in these stacks paid (drafts, sent invoices, and cards no invoice covers yet) and, with p_close, moves them to
-- History, off the totals. Invoices and cards stay. No emails or alerts go out. A stack whose buyer is claiming right now stays open.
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
      else update invoices set deposit_cents = 0, credit_cents = 0, shipping_cents = 0, total_cents = cards_cents where id = inv.id; end if;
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

-- puts a closed-out stack back on the list. Its invoices stay paid.
create or replace function admin_reopen_stack(p_stack uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare st stacks;
begin
  select * into st from stacks where id = p_stack for update;
  if not found or not can_store(st.seller_id) then raise exception 'not_allowed'; end if;
  if st.status <> 'closed' or st.closed_at is null then raise exception 'not_closed_out'; end if;
  if st.closed_from in ('open','ship_requested') and exists (select 1 from stacks x where x.user_id = st.user_id and x.seller_id is not distinct from st.seller_id and x.status in ('open','ship_requested')) then
    raise exception 'has_open_stack';
  end if;
  update stacks set status = coalesce(closed_from, 'open'), closed_at = null, closed_from = null,
         code = coalesce((select spot from profiles where user_id = st.user_id), code) where id = p_stack;
end $$;

-- what a buyer paid ahead on X counts as paid on the dashboard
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
         (coalesce((select sum(i.total_cents) from invoices i where i.stack_id = st.id and i.status = 'paid'), 0)
           + coalesce((select sum(i.cents) from stack_items i where i.stack_id = st.id and i.paid), 0))::int,
         coalesce((select sum(i.total_cents) from invoices i where i.stack_id = st.id and i.status = 'sent'), 0)::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'draft')::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'sent')::int,
         (select count(*) from invoices i where i.stack_id = st.id and i.status = 'paid')::int,
         p.ship_name, p.ship_address, st.opened_at
    from stacks st left join profiles p on p.user_id = st.user_id left join sellers sl on sl.id = st.seller_id
   where can_store(st.seller_id)
   order by st.status = 'closed', st.code, st.opened_at desc;
end $$;

-- ───────────────────────────── stacking spots (owners only: spots are site-wide) ─────────────────────────────
create or replace function admin_clear_spots() returns int
language plpgsql volatile security definer set search_path = public as $$
declare b uuid := gen_random_uuid(); n int;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  insert into spot_log (batch, action, user_id, handle, x_handle, old_spot) select b, 'erase', user_id, handle, x_handle, spot from profiles where spot is not null;
  get diagnostics n = row_count;
  update profiles set spot = null where spot is not null;
  return n;
end $$;

-- puts back the spots from the last erase, for buyers who have none now and whose old spot is still free
create or replace function admin_undo_clear_spots() returns int
language plpgsql volatile security definer set search_path = public as $$
declare b uuid := gen_random_uuid(); last uuid; r record; n int := 0;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select batch into last from spot_log where action = 'erase' order by id desc limit 1;
  for r in select l.* from spot_log l join profiles p on p.user_id = l.user_id where l.batch = last and p.spot is null and not exists (select 1 from profiles q where q.spot = l.old_spot) loop
    update profiles set spot = r.old_spot where user_id = r.user_id;
    insert into spot_log (batch, action, user_id, handle, x_handle, new_spot) values (b, 'undo', r.user_id, r.handle, r.x_handle, r.old_spot);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function admin_set_spot(p_user uuid, p_spot text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare p profiles; s text := nullif(upper(regexp_replace(coalesce(p_spot, ''), '\s', '', 'g')), '');
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  select * into p from profiles where user_id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if s is not distinct from p.spot then return; end if;
  if s is not null and s !~ '^[A-Z0-9-]{1,8}$' then raise exception 'bad_spot'; end if;
  if exists (select 1 from profiles where spot = s) or exists (select 1 from imported_stacks where upper(spot) = s and linked_user is null and lower(x_handle) <> p.x_handle) then raise exception 'spot_taken'; end if;
  update profiles set spot = s where user_id = p_user;
  insert into spot_log (batch, action, user_id, handle, x_handle, old_spot, new_spot) values (gen_random_uuid(), 'edit', p_user, p.handle, p.x_handle, p.spot, s);
end $$;

-- ───────────────────────────── importing spots and held stacks ─────────────────────────────
-- puts one imported row's held stack on the buyer's account: its amount (replacing what an earlier import of the row put there) and its start date
create or replace function link_import(p_import uuid, p_user uuid) returns void
language plpgsql volatile security definer set search_path = public as $$
declare imp imported_stacks; st stacks; it jsonb; p profiles; began timestamptz;
begin
  select * into imp from imported_stacks where id = p_import for update;
  select * into p from profiles where user_id = p_user;
  if imp.total_cents > 0 or jsonb_array_length(imp.cards) > 0 or imp.started_on is not null then
    select * into st from stacks where user_id = p_user and seller_id is null and status in ('open','ship_requested') for update;
    if not found then
      insert into stacks (user_id, code, deposit_status, imported) values (p_user, coalesce(p.spot, ''), 'waived', true) returning * into st;
      began := imp.started_on::timestamp at time zone 'America/New_York';
    else
      began := least(st.opened_at, imp.started_on::timestamp at time zone 'America/New_York');
    end if;
    update stacks set imported = true, opened_at = coalesce(began, opened_at), deposit_status = case when deposit_status = 'owed' then 'waived' else deposit_status end where id = st.id;
    delete from stack_items where import_id = imp.id and stack_id = st.id;
    for it in select * from jsonb_array_elements(imp.cards) loop
      insert into stack_items (stack_id, label, cents, source, paid, import_id) values (st.id, coalesce(it->>'label', 'Card'), coalesce((it->>'cents')::int, 0), 'import', imp.paid, imp.id);
    end loop;
    if jsonb_array_length(imp.cards) = 0 and imp.total_cents > 0 then
      insert into stack_items (stack_id, label, cents, source, paid, import_id) values (st.id, 'Cards from your X stack', imp.total_cents, 'import', imp.paid, imp.id);
    end if;
  end if;
  update imported_stacks set linked_user = p_user, linked_at = now() where id = imp.id;
end $$;

-- p_rows: [{x_handle, spot, paid_cents, needed_cents, started, cards: [{label, cents}], paid}]. A column that isn't in the list is left alone,
-- so a list of spots never touches held amounts and a list of amounts never touches spots.
-- With p_apply false it only says what would happen. Buyers are matched by X handle; anyone not signed up yet waits for their first sign-in.
create or replace function admin_import_stacks(p_rows jsonb, p_apply boolean default false) returns json
language plpgsql volatile security definer set search_path = public as $$
declare cfg settings := settings_row(); b uuid := gen_random_uuid(); r jsonb; n int := 0; out jsonb := '[]'::jsonb; good jsonb := '[]'::jsonb;
        h text; sp text; paid_c int; need int; began date; cards jsonb; total int; held boolean; p profiles; m int; imp imported_stacks; notes text[]; bad text;
        cur int; prior int; other profiles; done int := 0; st stacks; moved uuid[] := '{}'; u uuid;
begin
  if not is_admin() then raise exception 'not_allowed'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'bad_rows'; end if;
  perform pg_advisory_xact_lock(hashtext('admin_import_stacks'));
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1; notes := '{}'; bad := null; p := null; other := null; imp := null; st := null; cur := null; prior := 0;
    h := lower(regexp_replace(trim(coalesce(r->>'x_handle', '')), '^@', ''));
    sp := nullif(upper(regexp_replace(coalesce(r->>'spot', ''), '\s', '', 'g')), '');
    paid_c := (r->>'paid_cents')::int; need := (r->>'needed_cents')::int; began := (r->>'started')::date; cards := coalesce(r->'cards', '[]'::jsonb);
    -- progress toward free shipping: what they still need decides it; without that, what they paid does
    total := case when need > 0 then cfg.free_ship_cents - need when need = 0 then greatest(cfg.free_ship_cents, coalesce(paid_c, 0)) else paid_c end;
    if total is null and jsonb_array_length(cards) > 0 then select coalesce(sum((e->>'cents')::int), 0) into total from jsonb_array_elements(cards) e; end if;
    held := coalesce(total, 0) > 0 or began is not null;
    if h !~ '^[a-z0-9_]{1,30}$' then bad := 'The X handle is missing or has characters X doesn''t allow.';
    elsif (select count(*) from jsonb_array_elements(p_rows) e where lower(regexp_replace(trim(coalesce(e->>'x_handle', '')), '^@', '')) = h) > 1 then bad := 'This X handle is in the list more than once.';
    elsif sp is not null and sp !~ '^[A-Z0-9-]{1,8}$' then bad := 'The spot isn''t letters and numbers.';
    elsif sp is not null and (select count(*) from jsonb_array_elements(p_rows) e where upper(regexp_replace(coalesce(e->>'spot', ''), '\s', '', 'g')) = sp) > 1 then bad := 'Spot ' || sp || ' is in the list more than once.';
    elsif need > cfg.free_ship_cents then bad := 'Still needs $' || to_char(need / 100.0, 'FM999990.00') || ', which is more than the whole free shipping total. Is that days instead of dollars?';
    elsif coalesce(need, 0) < 0 or coalesce(paid_c, 0) < 0 then bad := 'An amount is below zero.';
    elsif began > (now() at time zone 'America/New_York')::date then bad := 'The start date is in the future.';
    elsif sp is null and not held then bad := 'There is nothing to import on this row.';
    end if;
    if bad is null then
      select count(*) into m from profiles where x_handle = h;
      if m > 1 then bad := 'Two accounts use this X handle. Set the spot by hand in the Buyers table.'; end if;
      if m = 1 then select * into p from profiles where x_handle = h; end if;
    end if;
    if bad is null then
      select * into imp from imported_stacks where lower(x_handle) = h order by created_at desc limit 1;
      if p.user_id is not null then
        select * into st from stacks where user_id = p.user_id and seller_id is null and status in ('open','ship_requested');
        if st.id is not null then
          cur := stack_total(st.id);
          select coalesce(sum(cents), 0) into prior from stack_items where stack_id = st.id and import_id = imp.id;
        end if;
        if held and exists (select 1 from invoices v, jsonb_array_elements(v.cards) e join stack_items i on i.id::text = e->>'item_id' where v.stack_id = st.id and v.status <> 'void' and i.import_id = imp.id) then
          bad := 'An invoice already bills the cards from the last import, so the amount can''t be replaced.';
        end if;
      end if;
    end if;
    if bad is null then
      if sp is not null then
        select * into other from profiles where spot = sp and user_id is distinct from p.user_id
           and not exists (select 1 from jsonb_array_elements(p_rows) e where lower(regexp_replace(trim(coalesce(e->>'x_handle', '')), '^@', '')) = profiles.x_handle and coalesce(e->>'spot', '') <> '' and profiles.x_handle <> '');
        if other.user_id is not null then notes := notes || (other.handle || ' has ' || sp || ' now and will get the next free spot.'); end if;
        if exists (select 1 from imported_stacks w where upper(w.spot) = sp and w.linked_user is null and lower(w.x_handle) <> h) then notes := notes || ('@' || (select x_handle from imported_stacks w where upper(w.spot) = sp and w.linked_user is null and lower(w.x_handle) <> h limit 1) || ' was waiting for ' || sp || ' and loses it.'); end if;
      end if;
      if need is not null and paid_c is not null and abs(total - paid_c) > 1 and not (need = 0 and paid_c >= cfg.free_ship_cents) then
        notes := notes || ('Paid $' || to_char(paid_c / 100.0, 'FM999990.00') || ' and still needs $' || to_char(need / 100.0, 'FM999990.00') || ' don''t add up to $' || to_char(cfg.free_ship_cents / 100.0, 'FM999990.00') || '. Going by what they still need. If that column is days, name it "days left".');
      end if;
      if held and cur - prior > 0 then notes := notes || ('Already has an open stack with $' || to_char((cur - prior) / 100.0, 'FM999990.00') || ' in it. This adds to it, so close that one out first if it''s finished.'); end if;
      if held and prior > 0 then notes := notes || 'Replaces the amount from the last import.'::text; end if;
      if began is not null and not coalesce(p.is_vip, false) and began < (now() at time zone 'America/New_York')::date - cfg.carry_days then
        notes := notes || ('Started more than ' || cfg.carry_days || ' days ago, so it becomes ready to ship unless they''re a gold star VIP.');
      end if;
    end if;
    out := out || jsonb_build_object('n', n, 'x_handle', h, 'state', case when bad is not null then 'skip' when p.user_id is not null then 'match' else 'wait' end,
      'handle', p.handle, 'is_vip', p.is_vip, 'old_spot', p.spot, 'spot', sp, 'progress_cents', case when held then coalesce(total, 0) end, 'started', began,
      'carry_until', case when began is not null and not coalesce(p.is_vip, false) then began + cfg.carry_days end, 'notes', to_jsonb(case when bad is not null then array[bad] else notes end));
    if bad is null then
      good := good || jsonb_build_object('h', h, 'sp', sp, 'user', p.user_id, 'held', held, 'total', coalesce(total, 0), 'paid_c', paid_c, 'need', need, 'began', began, 'cards', cards,
        'paid', coalesce((r->>'paid')::boolean, true), 'imp', imp.id, 'imp_open', imp.id is not null and (imp.linked_user is null or exists (select 1 from stacks s2 where s2.id = st.id and (imp.total_cents = 0 or prior > 0))));
    end if;
  end loop;
  if not p_apply then return json_build_object('rows', out, 'ready', jsonb_array_length(good), 'applied', false); end if;

  -- spots first: free every one that is about to be handed out, so two buyers can swap
  for r in select * from jsonb_array_elements(good) e where e->>'sp' is not null loop
    insert into spot_log (batch, action, user_id, handle, x_handle, old_spot) select b, 'moved', user_id, handle, x_handle, spot from profiles
      where spot = r->>'sp' and user_id is distinct from (r->>'user')::uuid and not exists (select 1 from jsonb_array_elements(good) g where g->>'user' = profiles.user_id::text and g->>'sp' is not null);
    select user_id into u from profiles where spot = r->>'sp' and user_id is distinct from (r->>'user')::uuid and not exists (select 1 from jsonb_array_elements(good) g where g->>'user' = profiles.user_id::text and g->>'sp' is not null);
    if u is not null then moved := moved || u; end if;
    update imported_stacks set spot = '' where upper(spot) = r->>'sp' and linked_user is null and lower(x_handle) <> r->>'h';
    if r->>'user' is not null then
      insert into spot_log (batch, action, user_id, handle, x_handle, old_spot, new_spot) select b, 'import', user_id, handle, x_handle, spot, r->>'sp' from profiles where user_id = (r->>'user')::uuid and spot is distinct from r->>'sp';
    end if;
  end loop;
  update profiles set spot = null where user_id = any(moved)
     or exists (select 1 from jsonb_array_elements(good) g where g->>'user' = profiles.user_id::text and g->>'sp' is not null and g->>'sp' is distinct from profiles.spot);
  for r in select * from jsonb_array_elements(good) e where e->>'sp' is not null and e->>'user' is not null loop
    update profiles set spot = r->>'sp' where user_id = (r->>'user')::uuid and spot is distinct from r->>'sp';
  end loop;

  -- one imported row per handle: importing again updates it, unless its stack is already finished
  for r in select * from jsonb_array_elements(good) loop
    if (r->>'imp_open')::boolean then
      select * into imp from imported_stacks where id = (r->>'imp')::uuid;
      update imported_stacks set spot = coalesce(r->>'sp', spot) where id = imp.id;
      if (r->>'held')::boolean then
        update imported_stacks set total_cents = (r->>'total')::int, cards = r->'cards', paid = (r->>'paid')::boolean, paid_cents = (r->>'paid_c')::int, needed_cents = (r->>'need')::int, started_on = coalesce((r->>'began')::date, started_on) where id = imp.id;
      end if;
    else
      insert into imported_stacks (x_handle, spot, total_cents, cards, paid, paid_cents, needed_cents, started_on)
      values (r->>'h', coalesce(r->>'sp', ''), case when (r->>'held')::boolean then (r->>'total')::int else 0 end, r->'cards', (r->>'paid')::boolean, (r->>'paid_c')::int, (r->>'need')::int, (r->>'began')::date) returning * into imp;
    end if;
    if r->>'user' is not null then
      if (r->>'held')::boolean or imp.linked_user is null then perform link_import(imp.id, (r->>'user')::uuid); end if;
    end if;
    done := done + 1;
  end loop;
  -- anyone who had to give up a spot gets the next free one, now that the new ones are taken
  foreach u in array moved loop
    update profiles set spot = next_spot() where user_id = u returning * into p;
    update spot_log set new_spot = p.spot where batch = b and action = 'moved' and user_id = u;
  end loop;
  return json_build_object('rows', out, 'ready', done, 'applied', true, 'moved', coalesce(array_length(moved, 1), 0));
end $$;

-- same as before, but the held stack comes through link_import and the imported spot replaces the one the site gave them
create or replace function ensure_profile() returns profiles
language plpgsql volatile security definer set search_path = public as $$
declare me uuid := auth.uid(); cl jsonb := jwt_claims(); md jsonb; p profiles; xh text; imp imported_stacks;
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
  -- a spot or a held stack from the X sales waits for this handle
  if p.x_handle <> '' then
    select * into imp from imported_stacks where lower(x_handle) = p.x_handle and linked_user is null order by created_at limit 1 for update;
    if found then
      if imp.spot <> '' and p.spot is distinct from upper(imp.spot) and not exists (select 1 from profiles where spot = upper(imp.spot)) then
        update profiles set spot = upper(imp.spot) where user_id = me returning * into p;
      end if;
      perform link_import(imp.id, me);
    end if;
  end if;
  return p;
end $$;

-- ───────────────────────────── who may call what ─────────────────────────────
revoke all on function spot_changed(), link_import(uuid, uuid), open_stack_for(uuid, uuid) from public, anon, authenticated;
revoke all on function admin_close_stacks(uuid[], boolean), admin_reopen_stack(uuid), admin_clear_spots(), admin_undo_clear_spots(), admin_set_spot(uuid, text), admin_import_stacks(jsonb, boolean) from public, anon;
grant execute on function admin_close_stacks(uuid[], boolean), admin_reopen_stack(uuid), admin_clear_spots(), admin_undo_clear_spots(), admin_set_spot(uuid, text), admin_import_stacks(jsonb, boolean) to authenticated;
