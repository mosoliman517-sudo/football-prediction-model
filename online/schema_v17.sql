-- v17: the database keeps its own fixtures up to date, every 30 minutes, with no outside secret (pg_cron + http).
-- It reads the forecast file the site publishes. A forecast enters only if it was made before kickoff and is never changed afterwards; results are filled in later.
create extension if not exists pg_cron;
create extension if not exists http with schema extensions;
create schema if not exists ops;
revoke all on schema ops from public, anon, authenticated;
create table if not exists ops.sync_state (id int primary key default 1 check (id = 1), last_success timestamptz, last_attempt timestamptz, last_failure timestamptz, last_error text, inserted int, filled int, skipped int, file_updated text);
insert into ops.sync_state (id) values (1) on conflict do nothing;
alter table ops.sync_state enable row level security;

create or replace function ops.sync_fixtures() returns void language plpgsql security definer set search_path = '' as $$
declare r extensions.http_response; j jsonb; n_ins int := 0; n_fill int := 0; n_skip int := 0;
begin
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
    select * into r from extensions.http_get('https://moballknowledge.vercel.app/football/weekly.json?db=' || floor(extract(epoch from now()))::text);
    if r.status <> 200 then raise exception 'http status %', r.status; end if;
    j := r.content::jsonb;
    if jsonb_typeof(j -> 'fixtures') is distinct from 'array' then raise exception 'the file has no fixtures list'; end if;
    with f as (select x from jsonb_array_elements(j -> 'fixtures') x),
    good as (select x from f where x ->> 'id' is not null and x ->> 'league' in ('E0','D1','SP1','I1','F1') and x ->> 'model_pick' in ('H','D','A')
             and (x ->> 'made')::timestamptz < (x ->> 'kickoff')::timestamptz
             and (x ->> 'p_h')::real between 0 and 1 and (x ->> 'p_d')::real between 0 and 1 and (x ->> 'p_a')::real between 0 and 1),
    ins as (insert into public.fixtures (id, league, kickoff, home, away, p_h, p_d, p_a, model_pick)
            select x ->> 'id', x ->> 'league', (x ->> 'kickoff')::timestamptz, x ->> 'home', x ->> 'away', (x ->> 'p_h')::real, (x ->> 'p_d')::real, (x ->> 'p_a')::real, x ->> 'model_pick' from good
            on conflict (id) do nothing returning 1)
    select (select count(*) from ins), (select count(*) from f) - (select count(*) from good) into n_ins, n_skip;
    update public.fixtures t set res = x ->> 'res', hg = (x ->> 'hg')::int, ag = (x ->> 'ag')::int, updated_at = now()
    from jsonb_array_elements(j -> 'fixtures') x
    where t.id = x ->> 'id' and x ->> 'res' in ('H','D','A') and t.kickoff < now()
      and (t.res is distinct from x ->> 'res' or t.hg is distinct from (x ->> 'hg')::int or t.ag is distinct from (x ->> 'ag')::int);
    get diagnostics n_fill = row_count;
    update ops.sync_state set last_attempt = now(), last_success = now(), inserted = n_ins, filled = n_fill, skipped = n_skip, file_updated = j ->> 'updated' where id = 1;
  exception when others then
    update ops.sync_state set last_attempt = now(), last_failure = now(), last_error = left(sqlerrm, 300) where id = 1;
  end;
end $$;
revoke all on function ops.sync_fixtures() from public, anon, authenticated;

-- public, harmless: when the copy last worked (read by the status page and the watchdog)
create or replace function public.data_sync_status() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('last_success', s.last_success, 'last_attempt', s.last_attempt, 'last_failure', s.last_failure, 'last_error', s.last_error, 'file_updated', s.file_updated,
    'inserted', s.inserted, 'filled', s.filled, 'skipped', s.skipped, 'fixtures', (select count(*) from public.fixtures), 'with_result', (select count(*) from public.fixtures where res is not null)) from ops.sync_state s where s.id = 1;
$$;
revoke all on function public.data_sync_status() from public;
grant execute on function public.data_sync_status() to anon, authenticated;

select cron.schedule('sync-fixtures', '7,37 * * * *', 'select ops.sync_fixtures()');
