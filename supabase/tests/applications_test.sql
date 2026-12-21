-- Seller registration link: anyone can apply; only the owner approves; approval makes the store and the login.
-- Run after stubs.sql, schema.sql, brick.sql, seller_invites.sql, stores.sql and seller_applications.sql.
\set ON_ERROR_STOP on
grant all on all tables in schema public to anon, authenticated;
grant usage on all sequences in schema public to anon, authenticated;
create table if not exists auth.users (id uuid primary key, email text);

create or replace function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false), set_config('request.jwt.claim.role', 'authenticated', false),
         set_config('request.jwt.claims', jsonb_build_object('sub', u, 'email', substr(u, 1, 4) || '@example.com', 'is_anonymous', false)::text, false);
$$;
create or replace function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok  %', label;
end $$;
create or replace function pg_temp.expect_error(q text, want text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'FAIL: expected error % from: %', want, q;
exception when others then
  if sqlerrm not like want || '%' then raise exception 'FAIL: expected % but got % (%)', want, sqlerrm, q; end if;
  raise notice 'ok  error %', want;
end $$;

insert into admins (user_id) values ('0000000a-0000-0000-0000-000000000000'), ('0000000f-0000-0000-0000-000000000000');
insert into admins (user_id) values ('00000001-0000-0000-0000-000000000000');
update private_settings set applications_reviewers = array['0000000a-0000-0000-0000-000000000000', '00000001-0000-0000-0000-000000000000']::uuid[] where id = 1;
insert into sellers (id, name, slug) values ('5e110000-0000-0000-0000-0000000000a1', 'Jordan''s Cards', 'jordan');
insert into admins (user_id, seller_id) values ('0000000b-0000-0000-0000-000000000000', '5e110000-0000-0000-0000-0000000000a1');

-- Pat (a new account) applies
set role authenticated; select pg_temp.as_user('0000000d-0000-0000-0000-000000000000');
select pg_temp.expect_error($$select apply_seller('Pat', '  ', '')$$, 'Give your store a name');
select pg_temp.check((apply_seller('Pat', 'Pat''s Pulls', 'Vintage baseball')->>'status') = 'pending', 'anyone signed in can apply; it starts pending');
select pg_temp.check((apply_seller('Pat', 'Pat Pulls', 'Vintage baseball')->>'store_name') = 'Pat Pulls', 'applying again updates the pending application');
select pg_temp.check((select count(*) from seller_applications) = 1, 'an applicant sees only their own application');
select pg_temp.expect_error($$select review_seller_application((select id from seller_applications limit 1), true)$$, 'Only the owner');
select pg_temp.expect_error($$insert into seller_applications (user_id, store_name, status) values (auth.uid(), 'x', 'approved')$$, 'new row violates row-level security');
select pg_temp.check(my_access() is null, 'a pending applicant cannot use the dashboard yet');

-- Quinn applies too; a store login can't see or approve applications
select pg_temp.as_user('0000000e-0000-0000-0000-000000000000');
select apply_seller('Quinn', 'Quinn Cards', '');
select pg_temp.as_user('0000000b-0000-0000-0000-000000000000');
select pg_temp.expect_error($$select apply_seller('J', 'Again', '')$$, 'This account can already use');
select pg_temp.check((select count(*) from seller_applications) = 0, 'a store login sees no applications');
select pg_temp.expect_error($$select review_seller_application((select id from seller_applications limit 1), true)$$, 'Only the owner');

-- an owner login not on the reviewer list can't see or review applications
select pg_temp.as_user('0000000f-0000-0000-0000-000000000000');
select pg_temp.check((select count(*) from seller_applications) = 0 and not can_review_apps(), 'the other owner login sees no applications');
select pg_temp.expect_error($$select review_seller_application((select id from seller_applications limit 1), true)$$, 'Only the owner');
select pg_temp.check((select count(*) from private_settings) = 0, 'the other owner login can''t read who reviews applications');

select pg_temp.as_user('00000001-0000-0000-0000-000000000000');
select pg_temp.check((select count(*) from seller_applications) = 2 and can_review_apps(), 'a second owner on the reviewer list sees the applications too');

-- the owner approves Pat and declines Quinn
select pg_temp.as_user('0000000a-0000-0000-0000-000000000000');
select pg_temp.check((select count(*) from seller_applications where status = 'pending') = 2, 'the owner sees every pending application');
select pg_temp.check((review_seller_application((select id from seller_applications where name = 'Pat'), true)->>'status') = 'approved', 'the owner approves Pat');
select pg_temp.check((select s.name = 'Pat Pulls' and s.slug = 'pat-pulls' from sellers s join seller_applications a on a.seller_id = s.id where a.name = 'Pat'), 'approval makes Pat''s store with its own web address');
select pg_temp.check((select seller_id is not null from admins where user_id = '0000000d-0000-0000-0000-000000000000'), 'approval gives Pat a store login (not an owner login)');
select pg_temp.check((review_seller_application((select id from seller_applications where name = 'Pat'), true)->>'status') = 'approved' and (select count(*) from sellers where name = 'Pat Pulls') = 1, 'approving twice does not make a second store');
select pg_temp.check((review_seller_application((select id from seller_applications where name = 'Quinn'), false)->>'status') = 'declined', 'the owner declines Quinn');
select pg_temp.check(not exists (select 1 from admins where user_id = '0000000e-0000-0000-0000-000000000000'), 'a declined applicant gets no login');

-- Pat is now a store; Quinn can apply again
select pg_temp.as_user('0000000d-0000-0000-0000-000000000000');
select pg_temp.check((my_access()->>'owner')::boolean = false and (my_access()->'store'->>'name') = 'Pat Pulls', 'Pat signs in to their own store');
select pg_temp.as_user('0000000e-0000-0000-0000-000000000000');
select pg_temp.check((apply_seller('Quinn', 'Quinn Cards 2', 'More detail this time')->>'status') = 'pending', 'a declined applicant can apply again');
reset role;
do $$ begin raise notice 'ALL APPLICATION TESTS PASSED'; end $$;
