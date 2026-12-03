-- v18: the official FIDE top-100 lists, fetched by the database. FIDE's site does not answer GitHub's machines, so the monthly chess job reads them from here.
create table if not exists ops.fide_lists (list text primary key, title text, rows jsonb not null, fetched_at timestamptz not null default now());
alter table ops.fide_lists enable row level security;
create table if not exists ops.fide_log (id int primary key default 1 check (id = 1), last_success timestamptz, last_failure timestamptz, last_error text);
insert into ops.fide_log (id) values (1) on conflict do nothing;
alter table ops.fide_log enable row level security;

create or replace function ops.fetch_fide() returns void language plpgsql security definer set search_path = '' as $$
declare l text; r extensions.http_response; j jsonb; t text;
begin
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '25');
    foreach l in array array['open','women','open_rapid','open_blitz','women_rapid','women_blitz'] loop
      select * into r from extensions.http_get('https://ratings.fide.com/a_top.php?list=' || replace(replace(l, 'open_rapid', 'men_rapid'), 'open_blitz', 'men_blitz'));
      if r.status <> 200 then raise exception '%: http status %', l, r.status; end if;
      t := (regexp_match(r.content, 'Top 100 [^<]*?(\w+ \d{4})'))[1];
      select jsonb_agg(jsonb_build_array(c[1], (regexp_match(tr, 'profile/(\d+)'))[1], c[2], c[3], c[4], c[5]) order by c[1]::int) into j
      from (select tr, (select array_agg(trim(regexp_replace(regexp_replace('<td' || x.td, '<[^>]+>|&nbsp;', ' ', 'g'), '\s+', ' ', 'g')) order by x.o)
                        from string_to_table(tr, '<td') with ordinality as x(td, o) where x.o > 1) c
            from string_to_table(r.content, '<tr') tr) q
      where tr ~ 'profile/\d+' and array_length(c, 1) >= 5 and c[1] ~ '^\d+$' and c[4] ~ '^\d{4}$';
      if t is null or j is null or jsonb_array_length(j) < 95 then raise exception '%: the list looks wrong (% rows)', l, coalesce(jsonb_array_length(j), 0); end if;
      insert into ops.fide_lists (list, title, rows) values (l, t, j)
      on conflict (list) do update set title = excluded.title, rows = excluded.rows, fetched_at = now();
    end loop;
    update ops.fide_log set last_success = now() where id = 1;
  exception when others then   -- the whole fetch is undone, the previous lists stay
    update ops.fide_log set last_failure = now(), last_error = left(sqlerrm, 300) where id = 1;
  end;
end $$;
revoke all on function ops.fetch_fide() from public, anon, authenticated;

create or replace function public.fide_lists() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('last_success', g.last_success, 'last_failure', g.last_failure, 'last_error', g.last_error,
    'lists', (select jsonb_object_agg(f.list, jsonb_build_object('title', f.title, 'rows', f.rows)) from ops.fide_lists f)) from ops.fide_log g where g.id = 1;
$$;
revoke all on function public.fide_lists() from public;
grant execute on function public.fide_lists() to anon, authenticated;
select cron.schedule('fetch-fide', '20 3 1-5 * *', 'select ops.fetch_fide()');
select ops.fetch_fide();
