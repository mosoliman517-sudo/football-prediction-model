# Things only you can do (16 December 2026)

## 1. Run three SQL files (about 5 minutes)

In Supabase, open the project, then **SQL editor**, **New query**, paste the whole file, **Run**. Each is safe to run twice.

| Project | File | What it does |
|---|---|---|
| Ultimate Ball (`qzskqkfidobxbxqlgexh`) | `ultimateball/db/005_season_limits.sql` | Limits how many ranked points one account can claim |
| Ultimate Ball | `ultimateball/db/006_item_stats.sql` | Counts answers per question, so difficulty follows real results |
| ballknowledge (`lkawhxogqplrvwwyvuvt`) | `football-prediction-model/online/schema_v20.sql` | The same counting for football and basketball |

Check: play one solo round, then run `select * from item_stats;` (for basketball `select * from nba.item_stats;`). A row should appear.
A question's level changes only after 30 answers.

## 2. Test on two real phones (about 10 minutes)

Put one phone on Wi-Fi and the other on mobile data.

1. Both: open https://moultimateball.vercel.app. Does the front page load quickly? Does **Quick play** start a round?
2. Phone A: Geography, Countries, **Two players, two devices**, create a room. Phone B: join with the code. Play two rounds. Do the scores match on both?
3. Same on https://moballknowledge.vercel.app (Football tic-tac-toe, and chess **Play a friend**).
4. Type with the on-screen keyboard: does the answer box stay visible?

Note anything that looks wrong and send it, with a screenshot if you can.

## 3. One login for both sites? Decided: keep separate (16 December)

Today each site has its own Supabase project, so an account on one does not exist on the other.

| Option | What it takes | Trade-off |
|---|---|---|
| **Keep separate (chosen)** | Nothing | Two sign-ups. No risk to existing accounts |
| Move Ultimate Ball onto the ballknowledge project | New schema, move accounts and progress, people reset passwords | One login. Real risk of losing progress if done badly |
| Link accounts by email later | A small "connect my other account" step | One profile page across both, both databases stay |

Sharing code: both sites already came from the same base. The one file written for both (`site/calibrate.js`) is identical in each. Merging more would mean one shared folder both builds read, which couples the two refresh jobs.
