"""Python checks on the model's inputs and outputs (the JavaScript tests in this folder cover the chess bots).

Run from the project root:   python3 -m unittest discover -s tests -p "test_*.py" -v

1. No look-ahead: a match's features must not change when later matches change.
2. A fixture with no result yet must not change any later feature (forecasts for unplayed games).
3. Published forecasts are valid probabilities and the benchmark has no duplicate matches.
"""
import os
import sys
import unittest
import warnings

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src"))
import core_features  # noqa: E402

warnings.filterwarnings("ignore", category=RuntimeWarning)   # mean of an empty history is NaN on purpose


def fake_season(seed=1, teams=8, rounds=3):
    rng = np.random.default_rng(seed)
    names = [f"T{i}" for i in range(teams)]
    rows, day = [], pd.Timestamp("2020-08-15")
    for _ in range(rounds):
        for h in names:
            for a in names:
                if h != a:
                    rows.append((day, h, a, rng.poisson(1.5), rng.poisson(1.2), *rng.integers(5, 20, 4)))
                    day += pd.Timedelta(days=1) if len(rows) % 4 == 0 else pd.Timedelta(0)
    return pd.DataFrame(rows, columns=["Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG", "HS", "AS", "HST", "AST"])


class NoLookAhead(unittest.TestCase):
    def test_future_results_do_not_change_earlier_features(self):
        df = fake_season()
        k = len(df) // 2
        base = core_features.build(df)
        changed = df.copy()
        changed.loc[k:, ["FTHG", "FTAG"]] = [9, 0]          # rewrite every result from row k on
        alt = core_features.build(changed)
        pd.testing.assert_frame_equal(base.iloc[:k + 1], alt.iloc[:k + 1])   # row k itself is described by what came before it

    def test_unplayed_fixture_changes_nothing(self):
        df = fake_season()
        i = len(df) // 2
        with_gap = df.copy()
        with_gap.loc[i, ["FTHG", "FTAG"]] = np.nan
        a = core_features.build(with_gap)
        b = core_features.build(df.drop(index=i).reset_index(drop=True))
        pd.testing.assert_frame_equal(a.drop(index=i).reset_index(drop=True), b)


class PublishedForecasts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.m = pd.read_csv(os.path.join(ROOT, "02_processed_data", "multi_league_matches.csv"))

    def test_probabilities_are_valid(self):
        p = self.m[["p_a", "p_d", "p_h"]].to_numpy()
        self.assertFalse(np.isnan(p).any())
        self.assertTrue(((p > 0) & (p < 1)).all())
        self.assertLess(np.abs(p.sum(axis=1) - 1).max(), 2e-4)          # stored to 4 decimals

    def test_no_duplicate_matches(self):
        self.assertEqual(self.m.duplicated(["league", "date", "home", "away"]).sum(), 0)

    def test_results_are_valid(self):
        self.assertTrue(self.m["res"].isin(["H", "D", "A"]).all())

    def test_walk_forward_summary_matches_the_match_file(self):
        """The accuracy quoted in the README comes from multi_league_walkforward.csv; it must agree with the per-match file."""
        wf = pd.read_csv(os.path.join(ROOT, "02_processed_data", "multi_league_walkforward.csv"))
        m = self.m.copy()
        m["season"] = m["season"].astype(int)
        m = m[m["season"] <= 2025]
        self.assertEqual(int(wf["n"].sum()), len(m))


if __name__ == "__main__":
    unittest.main()
