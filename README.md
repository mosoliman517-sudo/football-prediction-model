# ballknowledge (Beat the Model)

Machine-learning forecasts of football results (Home / Draw / Away) for the Premier League, Bundesliga, La Liga, Serie A and Ligue 1, plus a browser site where you try to out-call the model. The site also holds ball-knowledge quizzes, basketball and chess sections that are separate from the football model.

**Live site:** https://moballknowledge.vercel.app · **Status page:** https://moballknowledge.vercel.app/status/

> The repository is still called `football-prediction-model`; the project was renamed from *Beat the Model* on 16 November 2026. The full dated history, including ideas that failed, is in [`PROJECT_LOG.md`](PROJECT_LOG.md).

## Current status

| Area | State |
|---|---|
| Five-league walk-forward model (results-only features) | Implemented, evaluated, refreshed daily by GitHub Actions |
| Premier League production model (richer features) | Implemented, evaluated on a fixed 760-match test set |
| Fixture forecasts, title-race simulation, season table | Implemented, refreshed automatically |
| Site, quizzes, accounts and leaderboards (Supabase) | Implemented |
| Python test suite | Small (look-ahead and probability checks), see [Tests](#tests) |
| Betting-odds model | Odds are used only as a benchmark and in one optional "hybrid" profile, never in the main model |
| Not done | Real lineups and injuries as model inputs; richer inputs for the four non-English leagues; a licence file |

## How it works

```
football-data.co.uk results (01_data*, one CSV per league per season)
        │
        ▼  src/core_features.py   Elo, recent form, shots, rest days, head to head, season-to-date
        │                          (every value uses only matches played before the one it describes)
        ▼  src/29_multi_league_walkforward.py
        │      for each test season S: train on seasons before S, predict S, then add S to the training data
        │      random forest (300 trees) + Poisson goal model, blended into Home/Draw/Away probabilities
        ▼
02_processed_data/multi_league_matches.csv      one row per match: p_h, p_d, p_a, expected goals, result
        ▼  src/30_build_arena.py                 builds the site in docs/
```

GitHub Actions re-run this pipeline automatically; see [`AUTOMATION.md`](AUTOMATION.md). Nothing depends on a particular computer or on Claude being open.

## Data

| Fact | Value | Source |
|---|---|---|
| Results source | football-data.co.uk (match results, shots, closing odds) | `01_data/`, `01_data_leagues/` |
| Premier League files | 27 (2000-01 to 2026-27, the last still in progress) | `ls 01_data/E0_*.csv` |
| Other league files | 108 (Bundesliga, La Liga, Serie A, Ligue 1, 27 seasons each) | `ls 01_data_leagues/` |
| Matches in the walk-forward evaluation | 45,031 over 25 test seasons (2001-02 to 2025-26) | `02_processed_data/multi_league_walkforward.csv` |
| Per-match forecasts, including the live 2026-27 season | 45,687 rows, no duplicate matches | `02_processed_data/multi_league_matches.csv` |
| Premier League production table | 4,560 matches (2014-15 to 2025-26) with 44 feature columns; 245 empty cells, all from the first matches of a team's history; filled with 0 for training | `02_processed_data/E0_model.csv` |

Other inputs for the Premier League model: Understat expected goals, used only through an Elo-style rating built from each past match's expected-goals margin (`EloXGDifference`; the rolling xG averages are computed but dropped before training), and Transfermarkt squad values (a snapshot taken on 1 August of each season, so nothing from later in the season leaks in). The quizzes use Transfermarkt's open dataset (CC0) and Wikidata; badges and photos belong to their owners and are credited on the site.

**Limitations:** the four non-English leagues have no xG, squad-value or manager inputs; football-data.co.uk's closing odds are missing for some early seasons (1,731 of 45,031 matches have none, so market comparisons use the 43,300 that do).

## Model and method

- **Features** (`src/core_features.py`, results-only, the same for every league): two Elo ratings (classic and goal-margin), points and goals over the last 5 matches, shots and shots on target, venue-specific form, 38-match averages, rest days, season-to-date points and goal difference, head to head over the last 6 meetings.
- **Models:** `RandomForestClassifier(n_estimators=300, max_depth=10, min_samples_leaf=8, random_state=0)` for Home/Draw/Away, and two `PoissonRegressor` models for home and away goals. The goal model gives full scoreline probabilities; its Home/Draw/Away totals are blended with the forest.
- **Two training modes** are compared on identical matches: one model per league ("own"), and one model trained on all five leagues with a league indicator ("pooled"). Pooled is the one the site shows.
- **Premier League production model:** the same blend with richer inputs (xG-based Elo, squad value, manager experience, table position, kickoff time, European midweek games). Five classifiers (random forest, gradient boosting, XGBoost, LightGBM, CatBoost) are compared in `src/03_train_model.py`; class weighting and the Home/Draw probability adjustments are chosen on chronological validation folds inside the training data, never on the test set.
- **Rule for keeping a new feature:** it must help out-of-fold in both a logistic regression and a random forest. Many ideas were rejected under this rule; they are listed in `PROJECT_LOG.md`.

## Evaluation (verified)

All figures below were recomputed from the committed files on 9 December 2026. A re-run of `src/29_multi_league_walkforward.py` on a different machine reproduced them to within 0.1 accuracy points (per-match probabilities differ by up to 0.003 between platforms).

**Walk-forward, 2017-18 to 2025-26, 16,111 matches.** Each season is predicted only from earlier seasons, so the test data is always in the future of the training data. Source: `02_processed_data/multi_league_walkforward.csv`.

| League | Matches | Own model | Pooled model | Bookmakers (closing odds) | Always Home |
|---|---|---|---|---|---|
| Premier League | 3,420 | 53.7% | 53.8% | 54.9% | 44.1% |
| Bundesliga | 2,754 | 51.5% | 51.8% | 52.6% | 43.7% |
| La Liga | 3,420 | 52.1% | 52.2% | 53.3% | 45.3% |
| Serie A | 3,420 | 53.4% | 53.6% | 55.0% | 41.2% |
| Ligue 1 | 3,097 | 51.2% | 51.0% | 52.2% | 43.3% |
| **All five** | **16,111** | **52.4%** | **52.5%** | **53.7%** | **43.5%** |

(Bookmaker accuracy covers 16,110 of the 16,111 matches; one has no odds.) Log loss over the same matches, lower is better: pooled 0.9861, own 0.9866, bookmakers 0.9689.

Over all 25 seasons (45,031 matches): pooled 52.0%, own 51.8%, bookmakers 53.0% (on the 43,300 that have odds), always Home 45.5%.

**Premier League production model, 760 held-out matches (2024-25 and 2025-26, fixed split from 1 Aug 2024).** Source: `02_processed_data/validation.json`.

| Forecast | Accuracy | Log loss |
|---|---|---|
| League-wide Home/Draw/Away rates | 41.7% | 1.0825 |
| Random forest | 49.2% | 1.0135 |
| Poisson goal model | 51.1% | 1.0098 |
| **Blend (what the site shows)** | **50.8%** | **1.0055** |

**How to read these:** the model is about 1.2 points of accuracy behind the bookmakers' closing odds in every league and about 9 points ahead of always picking Home. Football is noisy: single-season accuracy swings by several points for every method including the bookmakers, so one season, or the 760-match set, is a weak yardstick. Out-of-sample accuracy is not "real-world" accuracy for bets: closing odds are not available to a user before the market has moved, and no claim is made about profit.

**Leakage checks (re-audited 15 December 2026).**
- *Verified by a test:* every rolling or walk-forward feature used by the Premier League model only sees earlier matches (form, win rate, goals, shots, head-to-head, rest days, half-time patterns, table position, classic Elo and the xG rating). `tests/test_feature_leakage.py` scrambles one match's result and checks that no feature of that match or any earlier one moves.
- *Verified by reading the code:* squad values are 1 August snapshots; recent placement uses only completed earlier seasons; the European-midweek flag uses earlier dates only; manager experience uses earlier matches only; no betting-odds column is among the 44 model features (the market-informed hybrid uses odds, is labelled as such and is not the default); the live and grid feature files have the same columns, missing-value patterns and scales as the training table; displayed forecasts sum to 1, the pick is always the most likely outcome, and the predicted score always agrees with the pick.
- *Verified for later tuning:* the blend profiles (`src/10`), the spread calibration (`src/15`), the ensemble members and the later feature tests (`src/14`, `27`, `28`, which state this rule in their headers) were chosen on out-of-fold training seasons only; the held-out matches were used once, for reporting.
- *Not fully clean, so do not claim it:* **the 760 held-out Premier League matches (2024-25 and 2025-26) were not untouched during early development.** In the early phase, before the out-of-fold rule was adopted, features and settings were kept or dropped by watching accuracy on those same matches (see the tables headed "Current best" and "New best" in `PROJECT_LOG.md`). The choice of a random forest plus Poisson goal model also came from that phase. A few later ideas (older seasons, a draw model, Dixon-Coles) were scored on the held-out set too, but all were rejected, so none changed the model. So the 50.8% blend figure is probably a little optimistic. The five-league walk-forward numbers are less exposed, but their features were also designed while the Premier League held-out seasons were visible.
- Not checked: the Elo "dual-track" format in `features/elo.py` (not in use; `ELO_FORMAT` is "classic"), and `features/candidates.py` (research only).
- An earlier headline of 57.1% (28 August) was caused by betting-market columns among the features; it was found and removed, and is no longer quoted.

## Predictions

For each match the model outputs `p_h`, `p_d`, `p_a` (probabilities of Home win, Draw, Away win, summing to 1 within rounding), expected goals for each side, and a full scoreline distribution from the Poisson model. They are probabilities, not certainties: a 55% Home forecast should be right about 55 times in 100 such matches, and a 25% Draw really does happen about a quarter of the time. Upcoming fixtures with forecasts are in `docs/football/weekly.json`; the database refuses forecasts made after kickoff and never changes a stored one.

## Installation

Tested with Python 3.11 (what GitHub Actions uses) and 3.14 on macOS. The repository is large (the git history is about 350 MB); a shallow clone is quicker.

```bash
git clone --depth 1 https://github.com/mosoliman517-sudo/football-prediction-model.git
cd football-prediction-model
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
```

The classifier comparison and training scripts also need `pip install -r requirements-train.txt`. The chess and voice tools have their own requirements and are not needed for football.

## Usage

```bash
python3 src/29_multi_league_walkforward.py   # five-league walk-forward evaluation and per-match forecasts (about 10 minutes)
python3 src/91_refresh_model.py --cloud --force   # download the newest results and rebuild everything, without committing (what the daily job runs)
python3 src/91_refresh_model.py              # same, then commit and push (only when new results exist)
python3 src/30_build_arena.py --public       # rebuild the public site in docs/
./refresh.sh --no-download                   # Premier League production pipeline from the files already in 01_data/ (about 12 minutes; needs requirements-train.txt)
```

Output to read: `02_processed_data/multi_league_summary.json` (accuracy and log loss per league) and `02_processed_data/multi_league_matches.csv` (every forecast).

## Tests

The Python tests check that features never look ahead (`tests/test_feature_leakage.py` scrambles one match and confirms no feature of that match or any earlier one moves, for ten feature groups), that an unplayed fixture changes nothing, and that published forecasts are valid, normalised probabilities with no duplicate matches. The `.js` files in `tests/` are scripts for the chess page, run by pasting them into the browser console; they are unrelated to the football model.

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
```

## Project structure

| Path | What it is |
|---|---|
| `src/` | numbered scripts, in rough order: data load and features (01-02), models (03-05), simulation and validation (06-12), multi-league (29, 33), site builds (30, 95), quiz and photo data (34-55), basketball (60-67), chess (70-85), refresh jobs (91-100) |
| `src/core_features.py`, `src/features/` | feature engineering |
| `01_data*/` | raw data (results, xG, squad values, chess, basketball) |
| `02_processed_data/` | feature tables, forecasts, validation files |
| `docs/` | the published site (GitHub Pages and Vercel) and its data |
| `site/` | site templates and sources |
| `online/` | Supabase schema for accounts and leaderboards (`SETUP.md`) |
| `.github/workflows/` | the automatic updates (`AUTOMATION.md`) |
| `tests/` | Python and JavaScript tests |
| `PROJECT_LOG.md` | the full dated project history |
| `AUDIT_2026-11-25.md`, `MAIN_WEBSITE_REFERENCE.md` | earlier site audit and the sister-site reference |

## Future improvements

1. Real lineups and injury news as inputs (the largest known gap to the market).
2. Richer inputs for the four non-English leagues (xG, squad value).
3. Reliability (calibration) charts for the five-league model, as already exist for the Premier League model.
4. A pinned dependency file and a CI job that runs the tests on every push.
5. Add a licence once the owner chooses one.

## Limitations and disclaimer

Predictions are probabilities from a statistical model, not guarantees and not betting advice. The model is consistently a little behind the bookmakers' closing odds, so it has not been shown to beat the market. Results from a past period may not hold in future seasons. Club badges, league logos and player photos belong to their owners and appear only as identification, with credit.

*Built by moisback22, with much of the engineering done in pair-programming sessions with Claude Code (credited in the commits). The evaluation rules and what to keep or discard are the owner's.*
