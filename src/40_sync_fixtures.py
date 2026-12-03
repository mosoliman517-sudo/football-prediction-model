"""
Live predictions: publishes the upcoming fixtures of the five leagues with the model's forecast, and records the results of finished ones.

  1. downloads the current season's results and the upcoming fixtures from football-data.co.uk,
  2. builds the walk-forward features for every completed match plus the fixtures (results unknown, so they change nothing),
  3. trains the pooled model on all completed matches and forecasts the fixtures (same model as src/29),
  4. writes the new fixtures to Supabase (their forecast is frozen the first time they are published, so it cannot be changed after
     players have seen it) and fills in the results of fixtures that have been played.

Needs two environment variables (the service key is a secret: keep it in GitHub Actions secrets or your shell, never in the page or the repo):
  SUPABASE_URL           e.g. https://xxxx.supabase.co
  SUPABASE_SERVICE_KEY   the project's secret / service role key
Options:  --dry       print what would be written, change nothing online
          --simulate N  treat the last N played matches of the live season as upcoming fixtures (to test the pipeline)
Run from the project root:  python3 src/40_sync_fixtures.py
"""
import importlib.util
import os
import re
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, "src")
spec = importlib.util.spec_from_file_location("wf", "src/29_multi_league_walkforward.py")
wf = importlib.util.module_from_spec(spec); spec.loader.exec_module(wf)
import core_features  # noqa: E402

DRY = "--dry" in sys.argv or bool(os.environ.get("DRY"))
SIM = int(sys.argv[sys.argv.index("--simulate") + 1]) if "--simulate" in sys.argv else 0
BASE = "https://football-data.co.uk"
HEAD = {"User-Agent": "ballknowledge-student-project/1.0 (educational)"}
NEAR = 5      # days before kickoff when the forecast is made and frozen: late enough to know recent form, early enough to play
slug = lambda s: re.sub(r"[^a-z0-9]+", "-", str(s).lower()).strip("-")


def season_start(today=None):
    t = today or datetime.now(); return t.year if t.month >= 8 else t.year - 1


def refresh_results(yr):
    code = f"{yr % 100:02d}{(yr + 1) % 100:02d}"
    for lg in wf.LEAGUES:
        r = requests.get(f"{BASE}/mmz4281/{code}/{lg}.csv", headers=HEAD, timeout=60)
        if r.status_code == 200 and len(r.content) > 1000:
            path = f"01_data/E0_{code}.csv" if lg == "E0" else f"01_data_leagues/{lg}_{code}.csv"
            open(path, "wb").write(r.content)
    print("current season results refreshed")


def read_fixtures():
    r = requests.get(f"{BASE}/fixtures.csv", headers=HEAD, timeout=60); r.raise_for_status()
    d = pd.read_csv(pd.io.common.BytesIO(r.content), encoding="latin-1", on_bad_lines="skip")
    d.columns = [c.strip().lstrip("﻿").lstrip("ï»¿") for c in d.columns]
    d = d[d["Div"].isin(wf.LEAGUES)].dropna(subset=["HomeTeam", "AwayTeam", "Date"]).copy()
    d["Date"] = pd.to_datetime(d["Date"], dayfirst=True, format="mixed")
    tm = d.get("Time", pd.Series(["15:00"] * len(d), index=d.index)).fillna("15:00").astype(str)
    d["kick"] = [pd.Timestamp(f"{a:%Y-%m-%d} {b}").tz_localize(ZoneInfo("Europe/London")).tz_convert("UTC") for a, b in zip(d["Date"], tm)]
    return d


def espn_fixtures(listed):
    """Matches of the next 14 days from ESPN that football-data does not list yet (it publishes a few days ahead). Club names come from
    02_processed_data/espn_clubs.json (src/54); a club that is not linked is left out. Returns (soon, later): soon = kicking off within
    NEAR days, forecast now; later = shown without a forecast, which is made closer to the match. When ESPN does not answer: nothing."""
    import json
    import espn
    p = "02_processed_data/espn_clubs.json"
    if not os.path.exists(p):
        return [], None
    clubs = {tuple(k.split("|")): v for k, v in json.load(open(p, encoding="utf-8")).items()}
    now = pd.Timestamp.now(tz="UTC"); soon, later, missed, failed = [], [], set(), 0
    known = [(r.Div, r.HomeTeam, r.AwayTeam, r.kick) for r in listed.itertuples()]
    for lg, slg in espn.LEAGUE.items():
        for k in range(15):
            ms = espn.day(slg, (now + pd.Timedelta(days=k)).date())
            if ms is None:
                failed += 1; continue
            for m in ms:
                if m["state"] != "pre" or m["at"] <= now or "TBD" in m["status"] or "POSTPONED" in m["status"]:
                    continue
                h, a = clubs.get((lg, m["hid"])), clubs.get((lg, m["aid"]))
                if not h or not a:
                    missed.add((lg, m["h"] if not h else m["a"])); continue
                if any(x[:3] == (lg, h, a) and abs(x[3] - m["at"]) < pd.Timedelta(days=20) for x in known):
                    continue
                known.append((lg, h, a, m["at"]))
                (soon if m["at"] <= now + pd.Timedelta(days=NEAR) else later).append({"Div": lg, "HomeTeam": h, "AwayTeam": a, "kick": m["at"], "Date": m["at"].tz_convert("Europe/London").normalize().tz_localize(None)})
    print(f"ESPN: {len(soon)} more fixtures within {NEAR} days, {len(later)} later; clubs not linked: {sorted(missed) or 'none'}; days not read: {failed}")
    return soon, (None if failed > 10 else later)


def main():
    yr = season_start()
    if not SIM:
        refresh_results(yr)
    frames, fix_rows = [], []
    for lg in wf.LEAGUES:
        files = sorted(__import__("glob").glob("01_data/E0_*.csv")) if lg == "E0" else sorted(__import__("glob").glob(f"01_data_leagues/{lg}_*.csv"))
        d = pd.concat([wf.read(f) for f in files], ignore_index=True)
        if SIM:
            tail = d.sort_values("Date").tail(SIM).copy(); d = d.drop(tail.index)
            tail["kick"] = pd.Timestamp.now(tz="UTC") + pd.Timedelta(days=2); tail["Div"] = lg
            for c in ("FTHG", "FTAG", "FTR"):
                tail[c] = np.nan
            fx = tail
        else:
            fx = None
        d["Div"] = lg; d["kick"] = pd.NaT
        frames.append((lg, d, fx))
    later = None
    if not SIM:
        fixtures = read_fixtures()
        soon, later = espn_fixtures(fixtures)
        if soon:
            fixtures = pd.concat([fixtures, pd.DataFrame(soon)], ignore_index=True)
        print(f"{len(fixtures)} upcoming fixtures in the five leagues")
        frames = [(lg, d, fixtures[fixtures["Div"] == lg].copy()) for lg, d, _ in frames]
    parts = []
    for lg, d, fx in frames:
        if fx is not None and len(fx):
            fx = fx.copy()
            for c in wf.COLS:
                if c not in fx.columns:
                    fx[c] = np.nan
            for c in ("FTHG", "FTAG", "FTR"):
                fx[c] = np.nan
            fx["fixture"] = True; d = d.assign(fixture=False)
            both = pd.concat([d, fx[list(set(d.columns) & set(fx.columns))]], ignore_index=True)
        else:
            both = d.assign(fixture=False)
        both = both.sort_values("Date", kind="stable").reset_index(drop=True)
        feat = core_features.build(both[wf.COLS + []] if False else both)
        both = pd.concat([both, feat], axis=1); both["League"] = lg
        both["Season"] = np.where(both["Date"].dt.month >= 8, both["Date"].dt.year, both["Date"].dt.year - 1)
        parts.append(both)
    d = pd.concat(parts, ignore_index=True)
    fixture = d["fixture"].fillna(False).astype(bool).to_numpy()
    if not fixture.any():
        print("No upcoming fixtures to forecast right now."); write_weekly([], d, later=later); results_only(d); return
    feats = [c for c in d.columns if c not in wf.COLS and c not in ("League", "Season", "Div", "kick", "fixture")]
    X = d[feats].copy()
    for lg in wf.LEAGUES:
        X[f"lg_{lg}"] = (d["League"] == lg).astype(float)
    y = d["FTR"].map(wf.CODE)
    tr = np.where(~fixture & y.notna())[0]; te = np.where(fixture)[0]
    P, lh, la = wf.fit_predict(X.iloc[tr], y.iloc[tr].astype(int).to_numpy(), d["FTHG"].to_numpy()[tr], d["FTAG"].to_numpy()[tr], X.iloc[te])
    rows = []
    for j, i in enumerate(te):
        r = d.iloc[i]; pa, pdr, ph = [float(round(v, 4)) for v in P[j]]
        pick = "HDA"[int(np.argmax([ph, pdr, pa]))]; mh, ma = exact_score(float(lh[j]), float(la[j]), pick)
        rows.append({"id": f"{r['League']}-{r['Date']:%Y%m%d}-{slug(r['HomeTeam'])}-{slug(r['AwayTeam'])}", "league": r["League"], "kickoff": r["kick"].isoformat(), "home": r["HomeTeam"], "away": r["AwayTeam"],
                     "p_h": ph, "p_d": pdr, "p_a": pa, "model_pick": pick, "xg_h": round(float(lh[j]), 2), "xg_a": round(float(la[j]), 2), "model_hg": mh, "model_ag": ma})
    write_weekly(rows, d[~fixture], later=later)
    print(f"forecast {len(rows)} fixtures; first rows:"); [print("  ", x["league"], x["home"], "v", x["away"], x["p_h"], x["p_d"], x["p_a"], x["model_pick"]) for x in rows[:6]]
    if DRY or SIM:
        print("dry run: nothing written to the database"); return
    if not os.environ.get("SUPABASE_URL") or not os.environ.get("SUPABASE_SERVICE_KEY"):
        print("SUPABASE_URL / SUPABASE_SERVICE_KEY not set: the weekly forecast file is written, the database is skipped"); return
    rows = [{k: v for k, v in x.items() if k not in ("xg_h", "xg_a", "model_hg", "model_ag")} for x in rows]   # the database table keeps its original columns
    sb_post("fixtures", rows, "resolution=ignore-duplicates,return=minimal")     # forecasts are frozen the first time a fixture is published
    results_only(d)


def sb_headers(prefer=None):
    k = os.environ["SUPABASE_SERVICE_KEY"]
    h = {"apikey": k, "Authorization": f"Bearer {k}", "Content-Type": "application/json"}
    if prefer:
        h["Prefer"] = prefer
    return h


def sb_post(table, rows, prefer):
    if not rows:
        return
    r = requests.post(f"{os.environ['SUPABASE_URL']}/rest/v1/{table}", headers=sb_headers(prefer), json=rows, timeout=60)
    r.raise_for_status() if r.status_code >= 400 else None      # a rejected write must fail the job, not pass silently
    print(f"wrote {len(rows)} rows to {table}: {r.status_code}" + ("" if r.ok else " " + r.text[:200]))


def exact_score(lh, la, pick):
    """The model's exact score: the most likely scoreline (independent Poisson goals from its expected goals) that agrees with its pick."""
    from math import exp, factorial
    pg = lambda lam, k: exp(-lam) * lam ** k / factorial(k)
    best = max(((h, a) for h in range(7) for a in range(7) if ("H" if h > a else "A" if a > h else "D") == pick), key=lambda x: pg(lh, x[0]) * pg(la, x[1]))
    return int(best[0]), int(best[1])


def write_weekly(rows, done=None, path="docs/football/weekly.json", later=None):
    """The weekly tournament's model card, published with the site: every forecast is frozen the first time a fixture appears
    (later runs never change it), and fixtures more than two weeks old drop out. Results come from ESPN in the page."""
    import json
    try:
        was = json.load(open(path, encoding="utf-8")); old = {f["id"]: f for f in was["fixtures"]}
    except (FileNotFoundError, ValueError, KeyError):
        was, old = {}, {}
    if later is None:      # ESPN did not answer: keep the last list of later matches
        ahead = [x for x in was.get("later", []) if pd.Timestamp(x["kickoff"]) > pd.Timestamp.now(tz="UTC")]
    else:
        ahead = [{"league": x["Div"], "kickoff": x["kick"].isoformat(), "home": x["HomeTeam"], "away": x["AwayTeam"]} for x in later]
    now = pd.Timestamp.now(tz="UTC").isoformat(timespec="minutes")
    utc = pd.Timestamp.now(tz="UTC")
    for x in rows:
        moved = next((f for f in old.values() if f["id"] != x["id"] and (f["league"], f["home"], f["away"]) == (x["league"], x["home"], x["away"]) and not f.get("res") and abs(pd.Timestamp(f["kickoff"]) - pd.Timestamp(x["kickoff"])) < pd.Timedelta(days=20)), None)
        if moved:            # the same match on a new date: same forecast, new kickoff
            moved["kickoff"] = x["kickoff"]; continue
        if x["id"] in old and pd.Timestamp(old[x["id"]]["kickoff"]) > utc:
            old[x["id"]]["kickoff"] = x["kickoff"]
        old.setdefault(x["id"], {**x, "made": now})   # when the forecast was made: it only scores if that was before kickoff
    if done is not None:      # final scores of the fixtures in the file (the database copies forecasts and results from here)
        played = done[done["FTR"].notna()]
        for f in old.values():
            day = pd.Timestamp(f["kickoff"]).tz_convert("Europe/London").normalize().tz_localize(None)
            m = played[(played["League"] == f["league"]) & (played["HomeTeam"] == f["home"]) & (played["AwayTeam"] == f["away"]) & (played["Date"] >= day - pd.Timedelta(days=1))]   # later is fine: postponed and replayed on another date
            if len(m) == 1:
                x = m.iloc[0]; f.update(res=str(x["FTR"]), hg=int(x["FTHG"]), ag=int(x["FTAG"]))
    cut = pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=14)
    keep = sorted((f for f in old.values() if pd.Timestamp(f["kickoff"]) >= cut), key=lambda f: (f["kickoff"], f["home"]))
    json.dump({"updated": pd.Timestamp.now(tz="UTC").isoformat(timespec="minutes"), "fixtures": keep, "later": sorted((x for x in ahead if not any((f["league"], f["home"], f["away"]) == (x["league"], x["home"], x["away"]) and not f.get("res") for f in keep)), key=lambda x: x["kickoff"])}, open(path, "w", encoding="utf-8"), separators=(",", ":"))
    print(f"wrote {path}: {len(keep)} fixtures")


def results_only(d):
    """Fill in the result of every published fixture that has now been played."""
    if DRY or SIM or not os.environ.get("SUPABASE_URL") or not os.environ.get("SUPABASE_SERVICE_KEY"):
        return
    url = os.environ["SUPABASE_URL"]
    r = requests.get(f"{url}/rest/v1/fixtures?select=id,league,home,away,kickoff&res=is.null&kickoff=lt.{pd.Timestamp.now(tz='UTC').isoformat()}", headers=sb_headers(), timeout=60)
    todo = r.json() if r.ok else []
    done = d[(~d["fixture"].fillna(False).astype(bool)) & d["FTR"].notna()]
    n = 0
    for f in todo:
        day = pd.Timestamp(f["kickoff"]).tz_convert("Europe/London").normalize().tz_localize(None)
        m = done[(done["League"] == f["league"]) & (done["HomeTeam"] == f["home"]) & (done["AwayTeam"] == f["away"]) & ((done["Date"] - day).abs() <= pd.Timedelta(days=1))]
        if len(m):
            x = m.iloc[0]
            requests.patch(f"{url}/rest/v1/fixtures?id=eq.{f['id']}", headers=sb_headers("return=minimal"), json={"res": x["FTR"], "hg": int(x["FTHG"]), "ag": int(x["FTAG"])}, timeout=60); n += 1
    print(f"filled in {n} results")


if __name__ == "__main__":
    main()
