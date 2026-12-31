"""Real, offline CPython and Go standard-library acceptance through the compiled Rust bridge."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from contracts import compare, delta, inputs, record

PROJECT = Path(__file__).resolve().parent


class StandardLibrary(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory(prefix="Ferry stdlib "))
        self.root = Path(directory) / "examples"
        shutil.copytree(
            PROJECT / "examples/stdlib", self.root, ignore=shutil.ignore_patterns(".ferry", "__pycache__")
        )

    def invoke(self, mode, name=None, expected=0):
        command = [sys.executable, PROJECT / "ferry.py", mode, "contracts.toml"]
        if name:
            command += ["--only", name]
        result = subprocess.run(command, cwd=self.root, text=True, capture_output=True)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return {row["contract"]: row for row in map(json.loads, result.stdout.splitlines())}

    def test_real_libraries_full_corpora_and_detect_a_broken_rust_candidate(self):
        counts = self.invoke("record")
        self.assertEqual(counts["colorsys"]["recorded"], 8010)
        self.assertEqual(counts["path"]["recorded"], 13243)
        result = self.invoke("gate")
        for name, number, functions in [("colorsys", 9552, 6), ("path", 15299, 8)]:
            item = result[name]
            self.assertTrue(item["passed"])
            self.assertEqual(item["matched"], number)
            self.assertEqual(item["total"], number)
            self.assertEqual(item["drift_count"], 0)
            self.assertEqual(len(item["by_function"]), functions)
            self.assertEqual(sum(s["matched"] for s in item["by_function"].values()), number)
            self.assertTrue(all(s["fresh"] == 257 and not s["failed"] for s in item["by_function"].values()))
            print(f"{name} · {number}/{number} · max absolute error {item['max_abs_error']:.3g}")
        self.assertLessEqual(result["colorsys"]["max_abs_error"], 1e-12)
        self.assertEqual(result["path"]["max_abs_error"], 0)
        baseline = json.loads((self.root / ".ferry/path/baseline.json").read_text())
        pairs = list(zip(baseline["cases"], baseline["values"], strict=True))
        self.assertTrue(any(case["args"] == ["*??", "京"] for case, _ in pairs))
        self.assertTrue(any(isinstance(value, dict) and value.get("error") for _, value in pairs))

        # Change arithmetic in the scratch directory. The old CPython module is
        # then unavailable: check must detect the error from the saved recording.
        (self.root / "colors.py").unlink()
        rust = self.root / "colors.rs"
        content = rust.read_text()
        mutated = content.replace("0.30 * a + 0.59 * b", "0.35 * a + 0.59 * b")
        self.assertNotEqual(content, mutated)
        rust.write_text(mutated)
        rejected = self.invoke("check", "colorsys", 1)["colorsys"]
        self.assertFalse(rejected["passed"])
        self.assertEqual(rejected["first_differences"]["input"]["function"], "rgb_to_yiq")
        self.assertEqual(rejected["first_differences"]["at"], "$[0]")
        self.assertGreater(rejected["differences_count"], 1)
        self.assertEqual(rejected["matched"] + rejected["differences_count"], 8010)
        self.assertFalse(self.invoke("report", "colorsys", 1)["colorsys"]["passed"])
        rust.write_text(content)
        self.assertEqual(self.invoke("check", "colorsys")["colorsys"]["matched"], 8010)

    def test_missing_duplicate_and_reordered_lines_never_count_as_matches(self):
        case = {"function": "example", "args": ["a"]}
        for wrong in [[], [case, case], [{"function": "other", "args": [1]}]]:
            body = "\n".join(json.dumps(item) for item in wrong)
            spec = {"functions": ["example"], "samples": [sys.executable, "-c", f"print({body!r})"]}
            with self.assertRaises(ValueError):
                inputs(spec, self.root, "samples")
        for answer in ["", '{"i":7,"value":false}', '{"i":0}']:
            command = [sys.executable, "-c", f"import sys; sys.stdout.write({answer!r})"]
            with self.assertRaises(ValueError):
                record({"reference": command}, self.root, [case])

    def test_recursive_comparison_and_failed_native_calls_have_diagnostics(self):
        self.assertIsNone(delta({"a": [0.5]}, {"a": [0.5 + 1e-14]}, 1e-12)[1])
        self.assertEqual(delta({"a": [False]}, {"a": [0]}, 1.0)[1], "$[a][0]")
        self.assertEqual(delta([1, 2], [1], 0)[1], "$")
        self.assertEqual(delta({"a": "x"}, {"b": "x"}, 0)[1], "$")

        def broken(name, args):
            raise ArithmeticError("overflow")

        result = compare([{"function": "example", "args": [-1]}], [True], broken, 0.0, 1)
        self.assertEqual(result["matched"], 0)
        self.assertEqual(result["differences"][0]["actual"]["exception"], "ArithmeticError")
        with self.assertRaises(ValueError):
            compare([{"function": "example", "args": [-1]}], [], broken, 0.0, 1)


if __name__ == "__main__":
    unittest.main()
