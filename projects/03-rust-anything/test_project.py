import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from typed import generate

HERE = Path(__file__).resolve().parent


class ProjectMigration(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="typed shop ")
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "shop"
        shutil.copytree(HERE / "examples/shop", self.root, ignore=shutil.ignore_patterns("rust", "__pycache__", ".ferry"))

    def command(self, action, only=None, expected=0):
        cmd = [sys.executable, HERE / "ferry.py", action, "ferry.toml"]
        if only:
            cmd.extend(("--only", only))
        run = subprocess.run(cmd, cwd=self.root, text=True, capture_output=True)
        self.assertEqual(run.returncode, expected, run.stderr + run.stdout)
        return [json.loads(line) for line in run.stdout.splitlines()]

    def app(self):
        return subprocess.check_output([sys.executable, "app.py"], cwd=self.root, text=True)

    def test_two_real_native_modules_gate_shadow_switch_and_rollback(self):
        original = (self.root / "receipts.py").read_bytes()
        dispatch = (self.root / "addresses.py").read_bytes()
        old_output = self.app()
        profile=self.command("profile","checkout")[0]
        self.assertEqual(profile["selected_calls"],10000)
        self.assertGreater(profile["share"],0)
        self.assertLessEqual(profile["share"],1)
        self.assertEqual((self.root/"receipts.py").read_bytes(),original)
        self.command("bridge")
        self.command("bridge", "checkout", expected=1)
        stats = self.command("record")
        self.assertEqual(sum(row["exceptions"] for row in stats), 5)
        gate = self.command("gate")
        self.assertTrue(all(r["passed"] for r in gate))
        self.assertEqual(sum(r["probes"] for r in gate),38)
        self.command("shadow","checkout")
        self.assertEqual(self.app(),old_output)
        self.assertEqual((self.root / "addresses.py").read_bytes(),dispatch)
        log = self.root / "rust/checkout/runtime/shadow.jsonl"
        events = [json.loads(s) for s in log.read_text().splitlines()]
        self.assertTrue(all(row["match"] for row in events))
        self.assertIn("tags", [row["function"] for row in events])
        self.assertNotIn("paper_3", log.read_text())

        self.command("enable","checkout")
        self.command("enable","dispatch")
        self.assertEqual(self.app(),old_output)
        active_source=(self.root/"receipts.py").read_bytes()
        verdict=self.command("worth-it","checkout")[0]
        self.assertGreater(verdict["python_ms"],0)
        self.assertGreater(verdict["native_ms"],0)
        self.assertEqual(len(verdict["timings_ms"]["python"]),5)
        self.assertEqual((self.root/"receipts.py").read_bytes(),active_source)
        self.assertTrue((self.root/self.command("report","checkout")[0]["report"]).is_file())
        self.assertEqual([row["mode"] for row in self.command("status")],["enable","enable"])
        # Existing caller imports the source module normally. Prove the actual ABI handles new input.
        probe = ("import receipts,addresses; assert hasattr(receipts.order,'__wrapped__'); "
                 "assert receipts.tags(['  apple_19 ',' ','京'])==['APPLE-19','京']; "
                 "assert receipts.code.batch([['  pen_a '],['x']])==['PEN-A','X']; "
                 "assert receipts.order([{'price':7,'qty':2}])['subtotal']==14; "
                 "assert addresses.surname('Kai Lee')=='Kai'; "
                 "assert receipts.mean([1.25,2.75])==2.0")
        subprocess.run([sys.executable,"-c",probe], cwd=self.root,check=True)
        self.command("disable","checkout")
        self.assertEqual((self.root/"receipts.py").read_bytes(),original)
        self.assertEqual([row["mode"] for row in self.command("status")],["python","enable"])
        self.command("disable","dispatch")
        self.assertEqual((self.root/"addresses.py").read_bytes(),dispatch)
        self.assertEqual(self.app(),old_output)

        changed = self.root/"rust/checkout/src/port.rs"
        good = changed.read_text()
        self.assertIn("to_uppercase",good)
        changed.write_text(good.replace("to_uppercase","to_lowercase"))
        rejected = self.command("enable","checkout",expected=1)[0]
        self.assertFalse(rejected["passed"])
        self.assertGreater(len(rejected["differences"]),0)
        self.assertEqual((self.root / "receipts.py").read_bytes(),original)
        changed.write_text(good)
        result = self.command("bench","checkout")[0]
        self.assertGreater(result["rust_with_binding_median_us"],0)
        self.assertEqual([row["size"] for row in result["batch"]["per_item"]],[1,4,16,64])
        self.assertTrue(self.command("report","checkout")[0]["last_check"]["passed"])
        (self.root / "receipts.py").write_text(original.decode().replace("upper()", "lower()"))
        self.assertTrue(self.command("drift","checkout",expected=1)[0]["drift"])
        self.command("enable","checkout",expected=1)
        self.assertNotIn("# >>> ferry", (self.root / "receipts.py").read_text())
        events = self.command("log","checkout")[0]["events"]
        self.assertIn({"action":"disable","passed":True}, [{k:e[k] for k in ("action","passed")} for e in events])

    def test_unsupported_code_stops_before_writing_a_crate(self):
        p = self.root / "receipts.py"
        p.write_text("def f(value: str) -> str:\n    return value.swapcase()\n")
        with self.assertRaisesRegex(ValueError, "手工改写"):
            generate(p, ["f"])
        self.command("bridge", "checkout", expected=1)
        self.assertFalse((self.root/"rust/checkout").exists())
        self.assertFalse((self.root/"rust/dispatch").exists())


if __name__ == "__main__":
    unittest.main()
