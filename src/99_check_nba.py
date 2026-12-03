"""Compares rebuilt basketball data with the last published version; exits with an error (nothing is published) if data went missing."""
import json
import subprocess
import sys

old = lambda p: json.loads(subprocess.check_output(["git", "show", "HEAD:" + p]))
new = lambda p: json.load(open(p, encoding="utf-8"))
D, M = "02_processed_data/nba_data.json", "02_processed_data/nba_model.json"
a, b, m, n = old(D), new(D), old(M), new(M)
bad = []
if len(b["teams"]) != 30: bad.append(f"{len(b['teams'])} teams")
if len(b["players"]) < 0.99 * len(a["players"]): bad.append(f"players fell from {len(a['players'])} to {len(b['players'])}")
if n["games"][-1][0] < m["games"][-1][0]: bad.append("newest game is older than before")
if b["latest"] == a["latest"] and len(n["games"]) < len(m["games"]): bad.append(f"games fell from {len(m['games'])} to {len(n['games'])}")
if bad: sys.exit("basketball check failed: " + "; ".join(bad))
print(n["games"][-1][0])
