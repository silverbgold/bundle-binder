-- Photos the copier (tools/mirror_photos.py) should put on the website: those in published sales that haven't closed. Upcoming ones are
-- included so they're ready before the opening rush. File names only: no sale, card or buyer details, and never drafts. Run after round4.sql.
create or replace function photos_to_copy() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x.p), '{}') from (
    select split_part(f.path, '#', 1) p from sales s join sale_cards c on c.sale_id = s.id cross join lateral (values (c.front_path), (c.back_path)) f(path)
     where s.published and s.removed_at is null and s.status <> 'closed' and now() < s.closes_at) x
   where x.p ~ '^cards/[0-9a-f-]{36}\.jpg$' $$;
revoke all on function photos_to_copy() from public;
grant execute on function photos_to_copy() to anon, authenticated;
