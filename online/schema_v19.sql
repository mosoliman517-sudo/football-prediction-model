-- v19 (4 Dec 2026): a match that is moved keeps its forecast but gets its new kickoff. Only while it is still to be played, on both the old and the new time.
do $$ declare d text := pg_get_functiondef('ops.sync_fixtures'::regproc); n text;
begin
  n := replace(d, 'on conflict (id) do nothing returning 1)', 'on conflict (id) do update set kickoff = excluded.kickoff where public.fixtures.res is null and public.fixtures.kickoff > now() and excluded.kickoff > now() and public.fixtures.kickoff is distinct from excluded.kickoff returning (xmax = 0) as fresh)');
  n := replace(n, '(select count(*) from ins)', '(select count(*) from ins where fresh)');
  if n = d then raise exception 'nothing replaced'; end if; execute n;
end $$;
