-- Daily page-view totals per website. Totals only: nothing about the visitor is stored. Safe to run again.
-- Shared with bialisboaphoto.com. Read by the owner's TV dashboard.
create table if not exists public.page_views (
  site  text   not null check (site in ('bialisboaphoto.com', 'brickroomhq.com')),
  day   date   not null,
  views bigint not null default 0,
  primary key (site, day)
);
-- No policies on purpose: the table is only reachable through the two functions below.
alter table public.page_views enable row level security;
revoke all on public.page_views from anon, authenticated;

create or replace function public.count_page_view(p_site text) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.page_views as v (site, day, views)
  select p_site, (now() at time zone 'America/New_York')::date, 1
   where p_site in ('bialisboaphoto.com', 'brickroomhq.com')
  on conflict (site, day) do update set views = v.views + 1 $$;

create or replace function public.page_view_totals() returns table (site text, today bigint, last_7_days bigint)
language sql stable security definer set search_path = '' as $$
  select v.site,
         coalesce(sum(v.views) filter (where v.day = d.today), 0)::bigint,
         coalesce(sum(v.views) filter (where v.day > d.today - 7), 0)::bigint
    from public.page_views v
   cross join (select (now() at time zone 'America/New_York')::date as today) d
   group by v.site $$;

revoke all on function public.count_page_view(text) from public;
revoke all on function public.page_view_totals() from public;
grant execute on function public.count_page_view(text) to anon, authenticated;
grant execute on function public.page_view_totals() to anon, authenticated;
