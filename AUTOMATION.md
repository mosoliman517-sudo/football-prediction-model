# How the site updates itself

Nothing here needs Claude or any computer. Cost: free plans only. Health: https://moballknowledge.vercel.app/status/

- **Football results, tables, title race, model:** `football_refresh.yml`, daily 07:20 UTC, football-data.co.uk. Check: `src/97`. Goal scorers from ESPN (`src/54`); if ESPN is down the rest still runs.
- **Fixtures, forecasts, scores:** `sync_fixtures.yml`, 06:30 and 22:30 UTC, writes `docs/football/weekly.json` (football-data + ESPN, 14 days ahead) and the Champions League page data `docs/football/ucl.json` (`src/55`, ESPN).
- **Player facts:** `refresh_facts.yml`, Monday 04:00 UTC, Transfermarkt open dataset (paused by its makers since July 2026, so market values stay at June 2026), then club moves from Wikidata (`src/45`) and ESPN squads (`src/49`); rebuilds the football page.
- **Photos:** `weekly_refresh.yml`, Monday 05:00 UTC.
- **Basketball:** `basketball_refresh.yml`, every second day 13:40 UTC, sportsdataverse. Check: `src/99`.
- **Chess rankings and tournaments:** `chess_monthly.yml`, the 3rd, 06:00 UTC, FIDE and Lichess. FIDE does not answer GitHub, so the database fetches the six lists (`fetch-fide`, 1st to 5th, 03:20 UTC, `online/schema_v18.sql`). New entrants to the lists start with no rating history; running `src/79` on a computer fills it in.
- **Database fixtures:** pg_cron `sync-fixtures`, minutes 7 and 37 of every hour (`online/schema_v17.sql`). Forecasts made after kickoff are refused; forecasts never change once stored.
- **Watchdog:** `watchdog.yml`, 10:15 and 18:15 UTC. Fails, and GitHub emails the owner, when a feed is late.
- **Live scores:** the visitor's browser asks ESPN (football, NBA) and Lichess (chess). No job.

`tools/publish.sh` refuses any data file that lost a fifth of its size. Every successful job writes `docs/data/status/<feed>.json`; the sister site reads these.

## When something is red
1. Open the status page, then the failed job on GitHub > Actions. The last lines of the failed step say why.
2. "check failed" or "Refusing to publish": the source sent bad data. The site keeps the old data. Usually fixed by the next run; run it by hand with Run workflow.
3. "could not push after 5 tries": two jobs collided. Run it again.
4. Several late at once: GitHub can start jobs hours late. Wait for the next run first.
5. Database late: Supabase > SQL: `select * from ops.sync_state`, `select * from ops.fide_log`.
6. GitHub pauses schedules after 60 days with no repository activity. The daily jobs commit, so this only happens if they have all been failing; press Enable on the Actions page.
7. Each new season: football file names and the NBA season are worked out from the date. Newly promoted teams may need a badge and name check.

## By hand
`python3 src/91_refresh_model.py --cloud --force` then commit. Local-only: voice recording, artwork and the private build.
