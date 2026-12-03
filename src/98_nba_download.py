"""Basketball raw files for a cloud refresh: ESPN box scores and schedules, as published by sportsdataverse. Old seasons are kept if already there (GitHub caches them);
the current season is always downloaded again. usage: python3 src/98_nba_download.py"""
import os
from datetime import datetime

import requests

R = "https://github.com/sportsdataverse/sportsdataverse-data/releases/download"
t = datetime.now(); now = t.year + (t.month >= 10)
os.makedirs("01_data_nba", exist_ok=True)
for y in range(2002, now + 1):
    for name, url in ((f"player_box_{y}.csv", f"{R}/espn_nba_player_boxscores/player_box_{y}.csv"), (f"schedule_{y}.csv", f"{R}/espn_nba_schedules/nba_schedule_{y}.csv")):
        p = f"01_data_nba/{name}"
        if y < now and os.path.exists(p): continue
        r = requests.get(url, timeout=180, allow_redirects=True)
        if r.status_code == 404 and y == now and t.month == 10: print("not published yet:", name); continue   # opening days of a season
        r.raise_for_status()
        if not r.content[:400].decode("utf-8", "ignore").count("game_id"): raise SystemExit(f"{name}: does not look like the expected file")
        open(p, "wb").write(r.content)
print("seasons to", now)
