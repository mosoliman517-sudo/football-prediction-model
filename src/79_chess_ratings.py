"""World rankings for the chess page: the official FIDE top-100 lists (open and women; classical, rapid and blitz),
each listed player's FIDE rating history (standard, rapid, blitz by month) and world rank, plus their photo, title and
federation from Lichess's FIDE player API. Writes 02_processed_data/chess_ratings.json for src/73_build_chess.py.

Sources: ratings.fide.com (top lists and the rating-history chart data behind each FIDE profile) and lichess.org/api/fide.
Both are public; requests are spaced out. Re-run monthly when FIDE publishes a new list.
FIDE's site does not answer GitHub's machines, so in the cloud the lists come from the database (online/schema_v18.sql fetches them)
and each rating history is the published one plus this month's ratings. Nothing is written if a list looks wrong.
"""
import json
import os
import re
import sys
import time

import requests

H = {"User-Agent": "Mozilla/5.0 (ballknowledge build; student project)"}
LISTS = {"open": "open", "women": "women", "open_rapid": "men_rapid", "open_blitz": "men_blitz", "women_rapid": "women_rapid", "women_blitz": "women_blitz"}


def get(url, post=False, js=False):
    for k in range(4):
        try:
            r = (requests.post if post else requests.get)(url, headers={**H, "X-Requested-With": "XMLHttpRequest"} if post else H, timeout=30)
            if r.status_code == 404:
                return None
            r.raise_for_status(); r.encoding = "utf-8"
            return json.loads(r.text.lstrip("﻿")) if js else r.text
        except Exception as e:
            print("  retry", url, e); time.sleep(4 * (k + 1))
    return None


OUT = "02_processed_data/chess_ratings.json"
old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {"players": {}, "lists": {}, "list": ""}
CLOUD = bool(os.environ.get("GITHUB_ACTIONS"))
lists, title = {}, ""
if CLOUD:
    b = json.load(open("site/board_config.json"))
    r = requests.post(b["url"].rstrip("/") + "/rest/v1/rpc/fide_lists", headers={"apikey": b["key"], "Content-Type": "application/json"}, data="{}", timeout=60)
    r.raise_for_status(); d = r.json()["lists"] or {}
    for k in LISTS:
        if k not in d: continue
        title = title or d[k]["title"]
        lists[k] = [{"id": x[1], "rk": int(x[0]), "n": x[2], "fed": x[3], "r": int(x[4]), "y": int(x[5]) if x[5].isdigit() else None} for x in d[k]["rows"]]
else:
    for key, l in LISTS.items():
        t = get("https://ratings.fide.com/a_top.php?list=" + l)
        if not t:
            print("no list", l); continue
        title = title or re.search(r"Top 100 [^<]*?(\w+ \d{4})", t).group(1)
        rows = []
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S):
            m = re.search(r"profile/(\d+)", tr)
            cells = [re.sub(r"<[^>]+>|&nbsp;", " ", c).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
            if m and len(cells) >= 5:
                rows.append({"id": m.group(1), "rk": int(cells[0]), "n": cells[1], "fed": cells[2], "r": int(cells[3]), "y": int(cells[4]) if cells[4].isdigit() else None})
        lists[key] = rows
        print(f"{key}: {len(rows)} players, #1 {rows[0]['n']} {rows[0]['r']}")
        time.sleep(1)

bad = [f"{k}: {len(lists.get(k, []))} players" for k in LISTS if len(lists.get(k, [])) < 95]
bad += [f"{a} is the same list as {c}" for a in lists for c in lists if a < c and [(x["id"], x["r"]) for x in lists[a]] == [(x["id"], x["r"]) for x in lists[c]]]
if not title: bad.append("no list date")
elif old["list"]:
    stamp = lambda t: time.strptime(t, "%B %Y")
    if stamp(title) < stamp(old["list"]): bad.append(f"the list is older ({title}) than the published one ({old['list']})")
if CLOUD and title != time.strftime("%B %Y"): bad.append(f"the newest list is {title}; the database did not get this month's")
if bad: sys.exit("FIDE check failed, nothing written: " + "; ".join(bad))
month = time.strftime("%Y-%m", time.strptime(title, "%B %Y"))

ids = list(dict.fromkeys(r["id"] for rows in lists.values() for r in rows))
print(len(ids), "players in all lists")
players = {}
for i, fid in enumerate(ids):
    p = get(f"https://lichess.org/api/fide/player/{fid}", js=True) or {}
    time.sleep(0.35)
    hist = []
    if not CLOUD:
        hist = get(f"https://ratings.fide.com/a_chart_data.phtml?event={fid}&period=0", post=True, js=True) or []
        time.sleep(0.6)
    # months as "YYYY-MM"; keep every month of the last 3 years and every 3rd month before, to keep the page small
    mon = {m: k for k, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], 1)}
    pts = []
    for h in hist:
        y, m = h["date_2"].split("-"); d = f"{y}-{mon[m]:02d}"
        num = lambda v: int(v) if v and str(v).isdigit() and int(v) > 0 else None
        pts.append([d, num(h.get("rating")), num(h.get("rapid_rtng")), num(h.get("blitz_rtng"))])
    was = old["players"].get(fid, {})
    if CLOUD and not p: p = {"name": was.get("n"), "federation": was.get("fed"), "title": was.get("t"), "year": was.get("y"), "gender": was.get("g"), "standard": was.get("std"), "rapid": was.get("rap"), "blitz": was.get("blz")}   # Lichess did not answer: keep what we had
    if CLOUD:
        inl = lambda k: next((x["r"] for l in (k, k.replace("open", "women")) for x in lists[l] if x["id"] == fid), None)
        pts = [x for x in was.get("h", []) if x[0] != month] + [[month, inl("open") or p.get("standard"), inl("open_rapid") or p.get("rapid"), inl("open_blitz") or p.get("blitz")]]
    pts.sort()
    keep = [x for k, x in enumerate(pts) if x[0] >= "2023-11" or k % 3 == 0 or k == len(pts) - 1 or CLOUD]
    std = [x for x in pts if x[1]]
    peak = max(std, key=lambda x: x[1]) if std else None
    if CLOUD and was.get("peak") and (not peak or was["peak"] >= peak[1]): peak = [was["peakAt"], was["peak"]]   # older months are thinned out, so the stored peak counts too
    if CLOUD and not was: peak = None   # new to the lists and no history here: do not claim a peak
    row = next((r for rows in lists.values() for r in rows if r["id"] == fid), {})
    photo = p.get("photo") or {}
    players[fid] = {"n": p.get("name") or row.get("n"), "fed": p.get("federation") or row.get("fed"), "t": p.get("title"), "y": p.get("year") or row.get("y"), "g": p.get("gender"),
                    "std": p.get("standard"), "rap": p.get("rapid"), "blz": p.get("blitz"), "img": photo.get("medium"), "sm": photo.get("small"), "cr": photo.get("credit"),
                    "peak": peak[1] if peak else None, "peakAt": peak[0] if peak else None, "h": keep}
    if i % 25 == 0:
        print(f"  {i + 1}/{len(ids)} {players[fid]['n']}: {len(pts)} months, peak {players[fid]['peak']}")

out = {"list": title, "asOf": time.strftime("%Y-%m-%d"), "lists": {k: [[r["rk"], r["id"], r["r"]] for r in v] for k, v in lists.items()}, "players": players}
if len(players) < 0.9 * len(old["players"]): sys.exit(f"players fell from {len(old['players'])} to {len(players)}, nothing written")
json.dump(out, open("02_processed_data/chess_ratings.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(f"FIDE {title}: {len(players)} players -> 02_processed_data/chess_ratings.json")
