create or replace function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAIL: %', msg; end if; raise notice 'ok   %', msg; end $$;
insert into sales (name, opens_at, closes_at, published) values
  ('soon', now() + interval '1 day', now() + interval '2 days', true), ('draft', now() + interval '1 day', now() + interval '2 days', false),
  ('live', now() - interval '5 minutes', now() + interval '1 day', true), ('old live', now() - interval '5 hours', now() + interval '30 minutes', true);
insert into boards (sale_id, num) select id, 1 from sales;
insert into sale_cards (sale_id, board_id, spot, num) select s.id, b.id, 1, 1 from sales s join boards b on b.sale_id = s.id;
insert into feedback (handle, message, topic) values ('ann', 'hi @everyone', 'Payments');
insert into feedback (handle, message, created_at) values ('bob', 'last week', now() - interval '7 days');
select queue_discord(); select queue_discord();
select pg_temp.check((select string_agg(d.kind || ':' || coalesce(s.name, 'fb'), ',' order by d.kind) from discord_posts d left join sales s on s.id = d.ref) = 'feedback:fb,last_call:old live,opened:live,scheduled:soon', 'each new thing is noted once; drafts and old items are not');
select pg_temp.check((select count(*) from json_array_elements(discord_pending()) e where e->>'kind' = 'scheduled') = 0, 'a newly scheduled sale waits five minutes');
update discord_posts set created_at = now() - interval '6 minutes' where kind = 'scheduled';
select pg_temp.check((select e->'data'->>'name' from json_array_elements(discord_pending()) e where e->>'kind' = 'scheduled') = 'soon', 'then it is announced');
update sales set published = false where name = 'soon';
select pg_temp.check((select count(*) from json_array_elements(discord_pending()) e where e->>'kind' = 'scheduled') = 0, 'unless it was unpublished');
update discord_posts set created_at = now() - interval '31 minutes';
select pg_temp.check(json_array_length(discord_pending()) = 0, 'nothing is posted late');
select pg_temp.check(not has_function_privilege('authenticated', 'discord_pending()', 'execute') and not has_function_privilege('anon', 'queue_discord()', 'execute') and not has_table_privilege('authenticated', 'discord_posts', 'select'), 'visitors cannot read or trigger the queue');
insert into discord_posts (kind, ref, preview) select 'opened', id, true from sales where name = 'draft';
select pg_temp.check((select (e->>'preview')::boolean from json_array_elements(discord_pending()) e) and json_array_length(discord_pending()) = 1, 'a preview is sent whatever the sale is doing');
update discord_posts set sent_at = now();
insert into discord_posts (kind, body) values ('notice', '{"title": "Fixed", "text": "Refresh the page."}');
select pg_temp.check((select e->>'kind' = 'notice' and not (e->>'preview')::boolean and e->'data'->>'text' = 'Refresh the page.' from json_array_elements(discord_pending()) e) and json_array_length(discord_pending()) = 1, 'a one-off notice carries its own words');
do $$ begin raise notice 'ALL DISCORD TESTS PASSED'; end $$;
