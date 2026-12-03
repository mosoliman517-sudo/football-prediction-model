"""Shared ESPN helpers (public scoreboard feed, free, no key, unofficial): one day of one league, and the link between ESPN's club
names and ours (football-data.co.uk). The link is learned from this season's played matches (same league, same day, same score),
so nothing is guessed: a club that cannot be linked is left out and reported."""
import collections
import difflib
import re
import time
import unicodedata

import pandas as pd
import requests

API = "https://site.api.espn.com/apis/site/v2/sports/soccer"
LEAGUE = {"E0": "eng.1", "D1": "ger.1", "SP1": "esp.1", "I1": "ita.1", "F1": "fra.1"}
S = requests.Session()


def day(slug, d):
    """the matches of one day (d: date), or None when ESPN did not answer"""
    for k in range(3):
        try:
            r = S.get(f"{API}/{slug}/scoreboard?dates={d:%Y%m%d}", timeout=25)
            if r.status_code == 200:
                return [match(e) for e in r.json().get("events", [])]
        except (requests.RequestException, ValueError):
            pass
        time.sleep(1 + 2 * k)
    return None


def match(e):
    c = e["competitions"][0]
    side = {x["homeAway"]: x for x in c["competitors"]}
    h, a = side["home"], side["away"]
    num = lambda x: int(x["score"]) if str(x.get("score", "")).isdigit() else None
    st = e["status"]["type"]
    return {"id": e["id"], "at": pd.Timestamp(e["date"]), "state": st["state"], "status": st["name"], "final": st["state"] == "post" and st.get("completed", False),
            "hid": h["team"]["id"], "aid": a["team"]["id"], "h": h["team"]["displayName"], "a": a["team"]["displayName"], "hs": h["team"].get("shortDisplayName"), "as": a["team"].get("shortDisplayName"),
            "hl": h["team"].get("logo"), "al": a["team"].get("logo"), "hg": num(h), "ag": num(a), "round": (e.get("season") or {}).get("slug"), "goals": goals(c, h, a),
            "hp": num({"score": h.get("shootoutScore", "")}), "ap": num({"score": a.get("shootoutScore", "")})}


def goals(c, h, a):
    """[minute, 0 home / 1 away, scorer, None, penalty] like real_goals.json; None unless the list adds up to the score"""
    ds = [x for x in c.get("details", []) if x.get("scoringPlay") and not x.get("shootout")]
    out = []
    for x in ds:
        who = (x.get("athletesInvolved") or [{}])[0].get("displayName")
        m = re.match(r"(\d+)", x["clock"].get("displayValue", ""))
        if not who or not m:
            return None
        out.append([int(m.group(1)), 0 if x["team"]["id"] == h["team"]["id"] else 1, who + (" (own goal)" if x.get("ownGoal") else ""), None, int(bool(x.get("penaltyKick")))])
    out.sort(key=lambda g: g[0])
    want = (h.get("score"), a.get("score"))
    for flip in (False, True):          # an own goal is listed under either side, depending on the feed: keep the reading that gives the real score
        gl = [[g[0], 1 - g[1] if flip and g[2].endswith("(own goal)") else g[1], *g[2:]] for g in out]
        if (str(sum(g[1] == 0 for g in gl)), str(sum(g[1] == 1 for g in gl))) == want:
            return gl
    return None


def norm(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", re.sub(r"\b(fc|afc|cf|ac|as|sc|ssc|club|de|the)\b", " ", s))


def link(matches, played):
    """{(league, ESPN team id): our name}. matches: [(league, espn match)], played: rows with League, Date, HomeTeam, AwayTeam, FTHG, FTAG"""
    votes = collections.defaultdict(collections.Counter)
    by = {}
    for r in played.itertuples():
        by.setdefault((r.League, r.Date.date()), []).append(r)
    for lg, m in matches:
        if not m["final"] or m["hg"] is None:
            continue
        d = m["at"].tz_convert("Europe/London").date()
        for off in (0, -1, 1):
            same = [r for r in by.get((lg, d + pd.Timedelta(days=off).to_pytimedelta()), []) if (int(r.FTHG), int(r.FTAG)) == (m["hg"], m["ag"])]
            best = sorted(same, key=lambda r: -(alike(m["h"], r.HomeTeam) + alike(m["a"], r.AwayTeam)))
            if best and (len(same) == 1 or alike(m["h"], best[0].HomeTeam) + alike(m["a"], best[0].AwayTeam) > 0.9):
                votes[(lg, m["hid"])][best[0].HomeTeam] += 1
                votes[(lg, m["aid"])][best[0].AwayTeam] += 1
                break
    out = {}
    for k, c in votes.items():
        (n, v), rest = c.most_common(1)[0], sum(c.values())
        if v >= 2 and v / rest >= 0.7:
            out[k] = n
    return out


def alike(x, y):
    x, y = norm(x), norm(y)
    return 1.0 if x and y and (x in y or y in x) else difflib.SequenceMatcher(None, x, y).ratio()
