"""Is the live site's data fresh? Reads only public files and the public database status function; fails with a list of what is late. Standard library only."""
import json
import sys
import urllib.request
from datetime import datetime, timezone

SITE = "https://moballknowledge.vercel.app"
LIMIT_H = {"fixtures": 30, "football": 54, "basketball": 100, "facts": 24 * 9, "photos": 24 * 9, "chess": 24 * 34}   # hours; GitHub can start jobs some hours late
bad, now = [], datetime.now(timezone.utc)


def get(url, headers=None, data=None):
    r = urllib.request.Request(url, headers={"User-Agent": "ballknowledge-watchdog", **(headers or {})}, data=data)
    return json.load(urllib.request.urlopen(r, timeout=40))


def age(stamp):
    return (now - datetime.fromisoformat(stamp.replace("Z", "+00:00"))).total_seconds() / 3600


for feed, limit in LIMIT_H.items():
    try:
        h = age(get(f"{SITE}/data/status/{feed}.json")["lastSuccess"])
        print(f"{feed}: updated {h:.0f} h ago (limit {limit})")
        if h > limit: bad.append(f"{feed} is {h:.0f} h old")
    except Exception as e:
        bad.append(f"{feed}: {e}")
try:
    b = json.load(open("site/board_config.json"))
    s = get(b["url"].rstrip("/") + "/rest/v1/rpc/data_sync_status", {"apikey": b["key"], "Content-Type": "application/json"}, b"{}")
    h = age(s["last_success"]); print(f"database: synced {h:.1f} h ago, {s['fixtures']} fixtures")
    if h > 6: bad.append(f"database sync is {h:.0f} h old; last error: {s.get('last_error')}")
except Exception as e:
    bad.append(f"database: {e}")
if bad: sys.exit("Falling behind: " + "; ".join(bad))
print("all fresh")
