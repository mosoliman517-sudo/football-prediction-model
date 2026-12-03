"""Checks the freshly downloaded football results before anything is built from them. Exits with an error (so nothing is published) if a file looks wrong."""
import sys
from datetime import datetime, timedelta

import pandas as pd

TEAMS = {"E0": 20, "SP1": 20, "I1": 20, "D1": 18, "F1": 18}
t = datetime.now(); yr = t.year if t.month >= 8 else t.year - 1
code = f"{yr % 100:02d}{(yr + 1) % 100:02d}"
bad, newest = [], None
for lg, n in TEAMS.items():
    f = f"01_data/E0_{code}.csv" if lg == "E0" else f"01_data_leagues/{lg}_{code}.csv"
    try:
        d = pd.read_csv(f, encoding="latin-1", on_bad_lines="skip")
    except FileNotFoundError:
        if t.month != 8: bad.append(f"{lg}: no file for this season")
        continue
    d = d[d["FTR"].notna()]
    if d.empty: continue
    dt = pd.to_datetime(d["Date"], dayfirst=True, format="mixed")
    want = ["H" if h > a else "A" if a > h else "D" for h, a in zip(d["FTHG"], d["FTAG"])]
    if list(d["FTR"]) != want: bad.append(f"{lg}: a result does not match its score")
    if d.duplicated(["HomeTeam", "AwayTeam"]).any(): bad.append(f"{lg}: the same match appears twice")
    if dt.max() > t + timedelta(days=1): bad.append(f"{lg}: a result is dated in the future ({dt.max():%Y-%m-%d})")
    if len(d) > n * (n - 1): bad.append(f"{lg}: too many matches ({len(d)})")
    if len(set(d["HomeTeam"]) | set(d["AwayTeam"])) > n: bad.append(f"{lg}: more than {n} teams")
    if not (d["FTHG"].between(0, 15).all() and d["FTAG"].between(0, 15).all()): bad.append(f"{lg}: an impossible score")
    if t.month not in (6, 7, 8) and (t - dt.max()).days > 30: print(f"WARNING {lg}: newest result is {dt.max():%Y-%m-%d}")
    newest = max(newest, dt.max()) if newest is not None else dt.max()
    print(f"{lg}: {len(d)} results to {dt.max():%Y-%m-%d}")
if bad: sys.exit("results check failed: " + "; ".join(bad))
