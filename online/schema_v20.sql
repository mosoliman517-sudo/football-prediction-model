-- Difficulty from real results (football and basketball): per-question counts only, no user data.
-- Run once: Supabase (project lkawhxogqplrvwwyvuvt) -> SQL editor -> paste -> Run. Safe to run again. Needs the nba schema (schema_nba.sql) first.
create table if not exists public.item_stats (world text not null, item text not null, tries int not null default 0, right_count int not null default 0, updated_at timestamptz not null default now(), primary key (world, item));
alter table public.item_stats enable row level security;   -- no policies: only the two functions below can touch it
create or replace function public.item_report(p_world text, p_item text, p_right boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_world !~ '^[a-z]{2,16}$' or p_item !~ '^[A-Za-z0-9_.:-]{1,48}$' then return; end if;
  insert into item_stats as t (world, item, tries, right_count) values (p_world, p_item, 1, p_right::int)
    on conflict (world, item) do update set tries = t.tries + 1, right_count = t.right_count + p_right::int, updated_at = now();
end $$;
create or replace function public.item_levels(p_world text) returns table (item text, tries int, rate numeric)
language sql stable security definer set search_path = public as $$
  select item, tries, round(right_count::numeric / tries, 3) from item_stats where world = p_world and tries >= 30 limit 5000;
$$;
grant execute on function public.item_report(text, text, boolean), public.item_levels(text) to anon, authenticated;

create table if not exists nba.item_stats (world text not null, item text not null, tries int not null default 0, right_count int not null default 0, updated_at timestamptz not null default now(), primary key (world, item));
alter table nba.item_stats enable row level security;   -- no policies: only the two functions below can touch it
create or replace function nba.item_report(p_world text, p_item text, p_right boolean) returns void
language plpgsql security definer set search_path = nba as $$
begin
  if p_world !~ '^[a-z]{2,16}$' or p_item !~ '^[A-Za-z0-9_.:-]{1,48}$' then return; end if;
  insert into item_stats as t (world, item, tries, right_count) values (p_world, p_item, 1, p_right::int)
    on conflict (world, item) do update set tries = t.tries + 1, right_count = t.right_count + p_right::int, updated_at = now();
end $$;
create or replace function nba.item_levels(p_world text) returns table (item text, tries int, rate numeric)
language sql stable security definer set search_path = nba as $$
  select item, tries, round(right_count::numeric / tries, 3) from item_stats where world = p_world and tries >= 30 limit 5000;
$$;
grant execute on function nba.item_report(text, text, boolean), nba.item_levels(text) to anon, authenticated;
