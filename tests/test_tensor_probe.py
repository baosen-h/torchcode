"""Unit tests for sys.settrace LineTensorProbe and execution_worker integration."""

from __future__ import annotations

import math
import unittest

from api.execution_worker import execute
from api.tensor_probe import LineTensorProbe


class TensorProbeTest(unittest.TestCase):
    def test_captures_scalars_and_return_per_line(self):
        code = (
            "def compute(x):\n"
            "    a = x * 2\n"
            "    b = a + 3\n"
            "    return b\n"
            "out = compute(5)\n"
        )
        res = execute({"code": code, "test_cases": []})
        self.assertTrue(res["success"])
        probes = res.get("line_probes")
        self.assertIsNotNone(probes)
        lines = probes["lines"]
        self.assertIn("2", lines)
        self.assertIn("3", lines)
        self.assertIn("4", lines)
        self.assertEqual(lines["2"]["entries"][0]["name"], "a")
        self.assertEqual(lines["2"]["entries"][0]["value"], 10)
        self.assertEqual(lines["4"]["entries"][0]["name"], "return")
        self.assertEqual(lines["4"]["entries"][0]["value"], 13)

    def test_latches_first_nan_and_caps_tight_loops(self):
        code = (
            "def run_loop():\n"
            "    total = 0.0\n"
            "    for i in range(4000):\n"
            "        val = float('nan') if i == 2 else float(i)\n"
            "        total = val if i == 2 else 1.0\n"
            "    return total\n"
            "run_loop()\n"
        )
        probe = LineTensorProbe("<user_code>", max_events=500)
        compiled = compile(code, "<user_code>", "exec")
        with probe:
            exec(compiled, {})
        data = probe.to_dict("loop_test")
        self.assertTrue(data["capped"])
        self.assertTrue(data["lines"]["4"]["has_nan"])
        self.assertGreaterEqual(data["events"], 500)

    def test_probes_first_failing_test_when_test_one_passes(self):
        code = (
            "def scale_positive(x):\n"
            "    y = x * 2\n"
            "    return y\n"
        )
        tests = [
            {"id": "t1", "name": "pass_case", "enabled": True, "code": "assert scale_positive(3) == 6"},
            {"id": "t2", "name": "fail_case", "enabled": True, "code": "assert scale_positive(-4) == 0"},
        ]
        res = execute({"code": code, "test_cases": tests})
        self.assertFalse(res["success"])
        self.assertEqual(res["passed"], 1)
        probes = res["line_probes"]
        self.assertEqual(probes["test_name"], "fail_case")
        self.assertEqual(probes["lines"]["2"]["entries"][0]["value"], -8)

    def test_duck_typed_tensor_summary_without_torch(self):
        class FakeScalar:
            def __init__(self, v):
                self._v = v
            def item(self):
                return self._v

        class FakeTensor:
            def __init__(self, vals, shape, dtype="torch.float32"):
                self._vals = list(vals)
                self.shape = tuple(shape)
                self.dtype = dtype
                self.device = "cpu"
            def detach(self):
                return self
            def numel(self):
                return len(self._vals)
            def reshape(self, _):
                return self
            def is_floating_point(self):
                return "float" in self.dtype
            def is_complex(self):
                return False
            def float(self):
                return self
            def isnan(self):
                return FakeTensor([math.isnan(x) for x in self._vals], self.shape, "torch.bool")
            def isinf(self):
                return FakeTensor([math.isinf(x) for x in self._vals], self.shape, "torch.bool")
            def isfinite(self):
                return [math.isfinite(x) for x in self._vals]
            def any(self):
                return FakeScalar(any(self._vals))
            def __getitem__(self, mask):
                if isinstance(mask, slice):
                    return FakeTensor(self._vals[mask], (len(self._vals[mask]),), self.dtype)
                return FakeTensor([v for v, m in zip(self._vals, mask) if m], (sum(mask),), self.dtype)
            def min(self):
                return FakeScalar(min(self._vals))
            def max(self):
                return FakeScalar(max(self._vals))
            def mean(self):
                return FakeScalar(sum(self._vals) / len(self._vals))
            def tolist(self):
                return list(self._vals)

        from api.tensor_probe import _summarize_value
        t = FakeTensor([1.25, -0.5, float("nan"), 3.5], (2, 2))
        summary = _summarize_value("scores", t)
        self.assertEqual(summary["kind"], "tensor")
        self.assertEqual(summary["shape"], [2, 2])
        self.assertEqual(summary["dtype"], "float32")
        self.assertTrue(summary["has_nan"])
        self.assertFalse(summary["has_inf"])
        self.assertEqual(summary["min"], -0.5)
        self.assertEqual(summary["max"], 3.5)
        self.assertEqual(summary["sample"][2], "NaN")

    def test_torch_tensor_probe_if_torch_available(self):
        try:
            import torch  # noqa: F401
        except ImportError:
            self.skipTest("torch not installed in this environment")
        code = (
            "import torch\n"
            "def attn_scores(q, k):\n"
            "    s = (q @ k.T) / math.sqrt(q.shape[-1])\n"
            "    w = torch.softmax(s, dim=-1)\n"
            "    return w\n"
        )
        test = {
            "id": "t1",
            "name": "torch_shape",
            "enabled": True,
            "code": (
                "import math, torch\n"
                "globals()['math'] = math\n"
                "q = torch.randn(3, 4)\n"
                "k = torch.randn(3, 4)\n"
                "out = attn_scores(q, k)\n"
                "assert out.shape == (3, 3)\n"
            ),
        }
        res = execute({"code": "import math\n" + code, "test_cases": [test]})
        self.assertTrue(res["success"], res.get("error") or res.get("tests"))
        lines = res["line_probes"]["lines"]
        # line 4 is s = (q @ k.T) / ...
        s_entry = next(e for e in lines["4"]["entries"] if e["name"] == "s")
        self.assertEqual(s_entry["kind"], "tensor")
        self.assertEqual(s_entry["shape"], [3, 3])
        self.assertIn("float", s_entry["dtype"])
        self.assertFalse(s_entry["has_nan"])
        self.assertGreater(len(s_entry["sample"]), 0)


if __name__ == "__main__":
    unittest.main()
