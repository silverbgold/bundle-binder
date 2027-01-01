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

-- Daily visitors to brickroomhq.com, for the owners' weekly summary. web/visit.js adds one the first time a browser opens the site each day;
-- the browser remembers the date, so nothing about the visitor is sent or stored. Run this file before weekly_summary.sql.
create table if not exists public.site_visitors (day date primary key, visitors bigint not null default 0);
alter table public.site_visitors enable row level security;   -- no policies: only the functions here reach it
revoke all on public.site_visitors from anon, authenticated;

create or replace function public.count_visitor() returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.site_visitors as v (day, visitors) values ((now() at time zone 'America/New_York')::date, 1)
  on conflict (day) do update set visitors = v.visitors + 1 $$;

-- one row per day in the range, newest last; null means that day wasn't counted
create or replace function public.visits_by_day(p_from timestamptz, p_to timestamptz) returns json
language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object('day', d.day, 'visitors', case when d.day >= (select min(day) from public.site_visitors) then coalesce(v.visitors, 0) end,
           'home_views', case when d.day >= (select min(day) from public.page_views where site = 'brickroomhq.com') then coalesce(p.views, 0) end) order by d.day), '[]'::json)
    from (select g::date as day from generate_series((p_from at time zone 'America/New_York')::date::timestamp, ((p_to - interval '1 second') at time zone 'America/New_York')::date::timestamp, interval '1 day') g) d
    left join public.site_visitors v on v.day = d.day
    left join public.page_views p on p.day = d.day and p.site = 'brickroomhq.com' $$;

revoke all on function public.count_visitor() from public;
revoke all on function public.visits_by_day(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.count_visitor() to anon, authenticated;
