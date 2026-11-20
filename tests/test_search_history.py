import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from postprocess.search_history import SearchMetrics, estimate_cost, request_history


class SearchHistoryTests(unittest.TestCase):
    def test_cache_aware_and_long_context_estimates(self):
        usage = {"input_tokens": 1000, "output_tokens": 200,
                 "input_tokens_details": {"cached_tokens": 400, "cache_write_tokens": 100}}
        self.assertAlmostEqual(estimate_cost(usage, "gpt-6-luna"), .0001665)
        self.assertAlmostEqual(estimate_cost({"input_tokens": 300000, "output_tokens": 1000}, "gpt-6-luna"), .06075)
        self.assertIsNone(estimate_cost(usage, "other-model"))
        self.assertIsNone(estimate_cost({}, "gpt-6-luna"))
        self.assertIsNone(estimate_cost({"input_tokens": -1, "output_tokens": 1}, "gpt-6-luna"))

    def test_partial_failure_pagination_and_project_isolation(self):
        with TemporaryDirectory() as temporary:
            folder = Path(temporary)
            other = folder / "other"
            other.mkdir()
            first = SearchMetrics("working")
            item = first.start_model("gpt-6-luna")
            first.model_response(item, {"status": "completed", "usage": {"input_tokens": 10, "output_tokens": 5}}, .2)
            first.save(folder, "completed", {"scene_ids": ["scene_0001"]})
            first.save(folder, "failed")  # One record per request.
            second = SearchMetrics("failed")
            second.start_model("gpt-6-luna").update(status="failed", seconds=.3)
            second.save(folder, "failed")
            latest = request_history(folder, limit=1)
            self.assertEqual((latest["total"], latest["next_offset"]), (2, 1))
            row = latest["requests"][0]
            self.assertEqual(row["question"], "failed")
            self.assertIsNone(row["estimated_cost_usd"])
            self.assertEqual(row["unpriced_calls"], 1)
            self.assertEqual(request_history(folder, offset=1)["requests"][0]["scenes_returned"], 1)
            self.assertEqual(request_history(other)["total"], 0)


if __name__ == "__main__":
    unittest.main()
