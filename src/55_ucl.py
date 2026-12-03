"""The Champions League for the football page: docs/football/ucl.json with this season's table, every match (scorers included) and the next fixtures.
Source: ESPN's public feed (free, no key, unofficial). The last file stays if ESPN does not answer or the data looks wrong.
Run from the project root: python3 src/55_ucl.py"""
import json
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone

import requests

sys.path.insert(0, "src")
import espn  # noqa: E402

OUT = "docs/football/ucl.json"
now = datetime.now(timezone.utc)
yr = now.year if now.month >= 8 else now.year - 1
old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
if old.get("season") != yr: old = {}
was = {m["id"]: m for m in old.get("matches", [])}
r = requests.get(f"https://site.api.espn.com/apis/v2/sports/soccer/uefa.champions/standings?season={yr}", timeout=40); r.raise_for_status()
ch = (r.json().get("children") or [{}])[0].get("standings", {}).get("entries", [])
table = []
for e in ch:
    v = {s["name"]: s.get("value") for s in e["stats"]}
    table.append({"r": int(v["rank"]), "id": e["team"]["id"], "n": e["team"]["displayName"], "logo": ((e["team"].get("logos") or [{}])[0]).get("href"), "p": int(v["gamesPlayed"]), "w": int(v["wins"]), "d": int(v["ties"]), "l": int(v["losses"]),
                  "gf": int(v["pointsFor"]), "ga": int(v["pointsAgainst"]), "pts": int(v["points"]), "note": (e.get("note") or {}).get("description", "")})
table.sort(key=lambda t: t["r"])
# read every day from the league phase's start to 45 days ahead; days already finished and stored are not read again
d, end, fails = date(yr, 9, 1), min(now.date() + timedelta(days=45), date(yr + 1, 6, 10)), 0
done = set(old.get("daysDone", []))
while d <= end:
    if d.isoformat() not in done:
        ms = espn.day("uefa.champions", d)
        if ms is None:
            fails += 1
        else:
            for m in ms:
                if "qualif" in (m["round"] or "") or "POSTPONED" in m["status"] or "CANCELED" in m["status"]: was.pop(m["id"], None); continue
                was[m["id"]] = {"id": m["id"], "at": m["at"].isoformat(), "round": m["round"], "h": m["h"], "a": m["a"], "hid": m["hid"], "aid": m["aid"], "hl": m["hl"], "al": m["al"], "state": m["state"],
                                "hg": m["hg"] if m["state"] != "pre" else None, "ag": m["ag"] if m["state"] != "pre" else None, "hp": m["hp"], "ap": m["ap"], "goals": [g[:3] + [g[4]] for g in (m["goals"] or [])] if m["final"] else []}
            if d < now.date() - timedelta(days=3) and all(m["final"] for m in ms): done.add(d.isoformat())
        time.sleep(0.1)
    d += timedelta(days=1)
ms = sorted(was.values(), key=lambda m: (m["at"], m["id"]))
bad = []
if fails > 3: bad.append(f"{fails} days could not be read")
if ms and now.month in (10, 11, 12, 1) and len(table) != 36: bad.append(f"{len(table)} clubs in the table")
if len(ms) < len(old.get("matches", [])) - 4: bad.append(f"matches fell from {len(old['matches'])} to {len(ms)}")
# the table must agree with the results we hold, club by club (league phase only, finished matches)
lp = [m for m in ms if m["round"] == "league-phase" and m["state"] == "post"]
for t in table:
    gf = sum(m["hg"] for m in lp if m["hid"] == t["id"]) + sum(m["ag"] for m in lp if m["aid"] == t["id"]); n = sum(t["id"] in (m["hid"], m["aid"]) for m in lp)
    if n == t["p"] and gf != t["gf"]: bad.append(f"{t['n']}: {gf} goals in the matches, {t['gf']} in the table")
if bad: sys.exit("Champions League check failed, nothing written: " + "; ".join(bad[:5]))
sc = {}
for m in ms:
    for g in m["goals"]:
        if not g[2].endswith("(own goal)"):
            k = (g[2], m["h"] if g[1] == 0 else m["a"], m["hl"] if g[1] == 0 else m["al"]); sc[k] = sc.get(k, 0) + 1
top = [{"n": k[0], "c": k[1], "logo": k[2], "g": v} for k, v in sorted(sc.items(), key=lambda x: (-x[1], x[0][0]))[:20]]
json.dump({"season": yr, "updated": now.isoformat(timespec="seconds"), "table": table, "matches": ms, "top": top, "daysDone": sorted(done)}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"Champions League {yr}: {len(table)} clubs, {len(ms)} matches, {sum(m['state'] == 'post' for m in ms)} played, {sum(1 for m in ms if m['goals'])} with scorers; top {top[:3]}")
