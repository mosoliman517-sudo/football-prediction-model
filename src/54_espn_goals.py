"""Real goals from ESPN's public match feed, for the league matches real_goals.json (Transfermarkt, frozen since July 2026) does not cover: the whole
current season and, with --history, the older matches it left out. A goal list is kept only when it adds up to the final score; own goals are marked.
Writes 02_processed_data/espn_goals.json (merged, resumable) and 02_processed_data/espn_clubs.json (ESPN id -> our club name).
Run from the project root: python3 src/54_espn_goals.py [--history]"""
import datetime as dt
import json
import os
import sys
import time

import pandas as pd

sys.path.insert(0, "src")
import espn  # noqa: E402

OUT, CL = "02_processed_data/espn_goals.json", "02_processed_data/espn_clubs.json"
m = pd.read_csv("02_processed_data/multi_league_matches.csv").rename(columns={"league": "League", "home": "HomeTeam", "away": "AwayTeam", "hg": "FTHG", "ag": "FTAG"})
m["Date"] = pd.to_datetime(m["date"])
m = m.dropna(subset=["FTHG", "FTAG"])
old = {tuple(x[:4]): x for x in json.load(open(OUT, encoding="utf-8"))} if os.path.exists(OUT) else {}
tried = set(json.load(open("/tmp/espn_tried.json"))) if os.path.exists("/tmp/espn_tried.json") else set()
have = set(old) | {tuple(x[:4]) for x in json.load(open("02_processed_data/real_goals.json", encoding="utf-8"))}
today = pd.Timestamp.now().normalize()
start = pd.Timestamp(today.year if today.month >= 8 else today.year - 1, 8, 1)
first = pd.Timestamp(2012, 8, 1) if "--history" in sys.argv else start
need = m[(m["Date"] >= first) & pd.Series([(r.League, r.date[:10], r.HomeTeam, r.AwayTeam) not in have for r in m.itertuples()], index=m.index)]
days = {(r.League, r.Date + pd.Timedelta(days=k)) for r in need.itertuples() for k in (0, 1)}   # ESPN sometimes files a match under the next day
# a club's name is linked from its own season's matches, so a season being filled in needs a few of its days read
print(len(need), "matches without a goal list,", len(days), "league days to read")
got, fails = {}, 0
for lg, d in sorted(days):
    if f"{lg}{d:%Y%m%d}" in tried: continue
    x = espn.day(espn.LEAGUE[lg], d)
    if x is None:
        fails += 1
        if fails > 20: sys.exit("ESPN is not answering; nothing written")
        continue
    got[(lg, d)] = x; time.sleep(0.12)
clubs = {tuple(k.split("|")): v for k, v in json.load(open(CL)).items()} if os.path.exists(CL) else {}
clubs.update(espn.link([(lg, x) for (lg, _), xs in got.items() for x in xs], m[m["Date"] >= first]))
n = bad = 0
idx = {}
for r in need.itertuples(): idx.setdefault((r.League, r.HomeTeam, r.AwayTeam), []).append(r)
for (lg, d), xs in got.items():
    for x in xs:
        h, a = clubs.get((lg, x["hid"])), clubs.get((lg, x["aid"]))
        for r in idx.get((lg, h, a), []):
            if abs((r.Date - d).days) <= 1 and x["final"] and (int(r.FTHG), int(r.FTAG)) == (x["hg"], x["ag"]):
                if x["goals"]: old[(lg, r.date[:10], h, a)] = [lg, r.date[:10], h, a, x["goals"]]; n += 1
                elif x["hg"] + x["ag"]: bad += 1
json.dump(sorted(old.values(), key=lambda x: (x[1], x[0], x[2])), open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
json.dump({"|".join(k): v for k, v in sorted(clubs.items())}, open(CL, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print(f"added {n}; left out because the list did not add up: {bad}; total {len(old)}; clubs linked {len(clubs)}")
