from copy import deepcopy
import unittest

from scripts.check_release_evidence import validate_comparison


class ReleaseEvidenceTests(unittest.TestCase):
    def reports(self):
        report = {"release": "current", "comparison_id": "real-experiment", "rubric": 2,
                  "profile": "runner", "chromium": "browser", "runs": 9, "dataset_sha256": "fixed",
                  "environment": {"cpu": "same"}, "workflow_dataset": "frozen", "results": {
                    metric: {"value": 300, "failed": []} for metric in
                    ("library-desktop", "problem-desktop", "library-mobile", "problem-mobile")}}
        previous = deepcopy(report)
        previous["release"] = "previous"
        return [report, previous]

    def test_identical_conditions_allow_a_real_previous_release(self):
        current, previous = validate_comparison(self.reports(), "current")
        self.assertEqual(previous["release"], "previous")
        self.assertEqual(current["comparison_id"], previous["comparison_id"])

    def test_missing_previous_or_different_fixture_fails_instead_of_reporting_100(self):
        reports = self.reports()
        with self.assertRaises(ValueError):
            validate_comparison(reports[:1], "current")
        reports[1]["dataset_sha256"] = "different"
        with self.assertRaises(ValueError):
            validate_comparison(reports, "current")

    def test_failed_load_sample_prevents_successful_comparison(self):
        reports = self.reports()
        reports[0]["results"]["library-mobile"]["failed"] = ["timeout"]
        with self.assertRaises(ValueError):
            validate_comparison(reports, "current")

    def test_matching_missing_conditions_are_not_comparable_evidence(self):
        for key in ("profile", "chromium", "runs", "dataset_sha256", "environment", "workflow_dataset"):
            with self.subTest(key=key):
                reports = self.reports()
                for report in reports:
                    report.pop(key)
                with self.assertRaises(ValueError):
                    validate_comparison(reports, "current")
