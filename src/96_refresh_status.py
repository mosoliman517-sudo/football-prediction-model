"""Records that a cloud refresh worked: docs/data/status/<feed>.json, read by docs/status/ and by the sister site.
One file per feed, so two workflows never edit the same file. Standard library only.
usage: python3 src/96_refresh_status.py <feed> [key=value ...]"""
import json
import os
import sys
from datetime import datetime, timezone

feed, extra = sys.argv[1], dict(a.split("=", 1) for a in sys.argv[2:])
os.makedirs("docs/data/status", exist_ok=True)
out = {"feed": feed, "ok": True, "lastSuccess": datetime.now(timezone.utc).isoformat(timespec="seconds"),
       "runId": os.environ.get("GITHUB_RUN_ID"), "by": "cloud" if os.environ.get("GITHUB_ACTIONS") else "computer", **extra}
json.dump(out, open(f"docs/data/status/{feed}.json", "w", encoding="utf-8"), indent=1)
print("status", out)
