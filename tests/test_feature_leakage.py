"""Leakage test for the Premier League production feature modules (src/features/).

Idea: a feature for match k may only depend on matches played before k. So if we scramble everything about match k
(score, half-time score, shots, result, points), the features of match k and of every match before it must not move.
Features of LATER matches are allowed to change, and must change at least somewhere (so the test proves the scramble is seen).

Run from the project root:  python3 -m unittest discover -s tests -p "test_*.py" -v
"""
import os
import sys
import unittest

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src"))
os.chdir(ROOT)

from features.form import add_form_features, add_win_rate_features          # noqa: E402
from features.goals import add_goals_features                               # noqa: E402
from features.shots import add_shot_features                                # noqa: E402
from features.head_to_head import add_head_to_head_features                 # noqa: E402
from features.rest_days import add_rest_days_features                       # noqa: E402
from features.half_time import add_half_time_pattern_features               # noqa: E402
from features.table_position import add_table_position_features            # noqa: E402
from features.elo import _run_classic_pass, _run_xg_pass                    # noqa: E402

RAW = ["Date", "HomeTeam", "AwayTeam", "FTR", "FTHG", "FTAG", "HTHG", "HTAG", "HS", "AS", "HST", "AST"]
N, K = 700, 500   # matches used, and the match that gets scrambled


def sample():
    df = pd.read_csv("02_processed_data/E0_features.csv")
    df["Date"] = pd.to_datetime(df["Date"], format="mixed")
    df = df.sort_values("Date", kind="stable").reset_index(drop=True)
    df = df[RAW].iloc[:N].copy().reset_index(drop=True)
    df["HomePoints"] = np.where(df["FTR"] == "H", 3, np.where(df["FTR"] == "D", 1, 0))
    df["AwayPoints"] = np.where(df["FTR"] == "A", 3, np.where(df["FTR"] == "D", 1, 0))
    return df


def scrambled(df, K=K):
    s = df.copy()
    s.loc[K, ["FTHG", "FTAG", "HTHG", "HTAG", "HS", "AS", "HST", "AST"]] = [9, 0, 5, 0, 40, 1, 20, 0]
    s.loc[K, "FTR"] = "H" if df.loc[K, "FTR"] != "H" else "A"
    s.loc[K, "HomePoints"], s.loc[K, "AwayPoints"] = (3, 0) if s.loc[K, "FTR"] == "H" else (0, 3)
    return s


class FeatureLeakage(unittest.TestCase):
    def check(self, name, fn, k=K, sensitive=True):
        K = k
        base, alt = sample(), scrambled(sample(), K)
        a, b = fn(base.copy()), fn(alt.copy())
        new_cols = [c for c in a.columns if c not in base.columns]
        self.assertTrue(new_cols, f"{name} added no columns")
        a_cols, b_cols = a[new_cols].astype(float), b[new_cols].astype(float)
        same_up_to_k = np.allclose(a_cols.iloc[: K + 1].to_numpy(), b_cols.iloc[: K + 1].to_numpy(), equal_nan=True)
        self.assertTrue(same_up_to_k, f"{name}: features of match {K} or earlier changed when match {K}'s own result changed (leak)")
        changed_later = not np.allclose(a_cols.iloc[K + 1:].to_numpy(), b_cols.iloc[K + 1:].to_numpy(), equal_nan=True)
        if sensitive: self.assertTrue(changed_later, f"{name}: scrambling match {K} changed nothing later, so the test is not sensitive")

    def test_form(self): self.check("form", add_form_features)
    def test_win_rate(self): self.check("win rate", add_win_rate_features)
    def test_goals(self): self.check("goals", add_goals_features)
    def test_shots(self): self.check("shots", add_shot_features)
    def test_head_to_head(self):
        d = sample(); key = [tuple(sorted(x)) for x in zip(d["HomeTeam"], d["AwayTeam"])]
        k = next(i for i in range(300, 500) if key[i] in key[i + 1:])   # a match whose pairing is played again later
        self.check("head to head", add_head_to_head_features, k=k)
    def test_rest_days(self): self.check("rest days (uses dates only, so later rows may legitimately stay the same)", add_rest_days_features, sensitive=False)
    def test_half_time(self): self.check("half-time patterns", add_half_time_pattern_features)
    def test_table_position(self): self.check("table position", add_table_position_features)

    def test_classic_elo(self):
        def fn(df):
            h, a, _ = _run_classic_pass(df)
            df["EloH"], df["EloA"] = h, a
            return df
        self.check("classic Elo", fn)

    def test_xg_elo(self):
        def fn(df):
            df["HomeXG"], df["AwayXG"] = np.nan, np.nan   # xG missing: falls back to the real goal difference
            d, _ = _run_xg_pass(df)
            df["EloXG"] = d
            return df
        self.check("xG Elo", fn)


if __name__ == "__main__":
    unittest.main()
