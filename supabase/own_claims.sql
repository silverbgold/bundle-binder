-- Sellers can't claim cards in their own sales, so nobody can push up the price of their own cards.
-- A store login is blocked in that store's sales; an owner login is blocked in Brick Room's own sales.
-- Both can still claim in everyone else's sales. Only new claims are checked. Safe to run more than once.
create or replace function claims_not_own_sale() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from admins a join sales s on s.id = new.sale_id
              where a.user_id = new.user_id and a.seller_id is not distinct from s.seller_id) then
    raise exception 'own_sale';
  end if;
  return new;
end $$;
revoke all on function claims_not_own_sale() from public, anon, authenticated;   -- trigger-only
drop trigger if exists claims_not_own_sale on claims;
create trigger claims_not_own_sale before insert on claims for each row execute function claims_not_own_sale();
