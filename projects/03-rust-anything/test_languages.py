from pathlib import Path
import tempfile
import subprocess
import unittest

from ferry import execute, signature
from integer_abi import bind, load
from translate import Compiler, functions, lookup
from verify_languages import MODULES, ROOT
from workload import budget


class LanguageChecks(unittest.TestCase):
    def test_seven_ports_compile_and_call_the_real_abi(self):
        # Expected answers are checked even on hosts without a particular source-language runtime.
        expected = {
            "ruby": [0, 201, -298, 0, 0],
            "java": [9, 0, 0, 70, 0],
            "csharp": [200, 470, 0, 207, 0],
            "php": [0, 7, 0, 4, 42],
            "kotlin": [8, 25, 0, 8, 0],
            "powershell": [9, 0, 55, 0, 0],
            "swift": [0, 5, 0, 2, 0],
        }
        with tempfile.TemporaryDirectory() as tmp:
            for module in MODULES:
                with self.subTest(language=module["name"]):
                    fn = lookup(ROOT / module["source"], module["function"])
                    self.assertEqual(fn.lang, module["name"])
                    generated = Compiler(fn).emit()
                    self.assertEqual((ROOT / module["rust"]).read_text(), generated)
                    self.assertEqual(execute(ROOT, module, signature(module), True), expected[fn.lang])
                    folder = Path(tmp) / fn.lang
                    meta = bind(fn, generated, folder)
                    self.assertIn(meta["symbol"], (folder / "ferry.h").read_text())
                    invoke = load(folder)
                    self.assertEqual([invoke(*row) for row in module["cases"]], expected[fn.lang])
                    with self.assertRaises(ValueError):
                        invoke(0)
                    with self.assertRaises(ValueError):
                        invoke(False, 2)

    def test_real_c_caller_uses_swift_port(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "binding"
            fn = lookup(ROOT / "Pick.swift", "pick")
            source = Compiler(fn).emit()
            meta = bind(fn, source, folder)
            subprocess.run(
                [
                    "cc",
                    "-std=c11",
                    "-I.",
                    str(ROOT / "use_binding.c"),
                    "-L.",
                    "-lferry",
                    "-Wl,-rpath," + str(folder),
                    "-o",
                    "caller",
                ],
                cwd=folder,
                check=True,
            )
            self.assertEqual(meta["symbol"], "ferry_pick")
            self.assertEqual(
                subprocess.check_output([str(folder / "caller")], cwd=folder, text=True).strip(), "3"
            )

    def test_expression_bodies_and_swift_labels(self):
        for file, name in [("Pack.cs", "Twice"), ("Deduction.kt", "pieces")]:
            self.assertEqual(len(list(functions(ROOT / file))), 2)
            self.assertIn(" * ", Compiler(lookup(ROOT / file, name)).emit())
        self.assertEqual(lookup(ROOT / "Pick.swift", "pick").labels, ("", "batch"))
        self.assertEqual(lookup(ROOT / "Credit.ps1", "Get-Credit").name, "Get_Credit")

    def test_ceiling_and_payback_handle_slow_or_missing_economics(self):
        data = {"runs_per_day": 3600, "worker_hour_cost": 10, "port_cost": 25}
        value = budget(0.5, 1000, 500, data)
        self.assertEqual(value["upper_speedup"], 2)
        self.assertEqual(value["ideal_seconds_saved_per_day"], 1800)
        self.assertEqual(value["ideal_saving_per_day"], 5)
        self.assertEqual(value["break_even_runs"], 18000)
        self.assertIsNone(budget(0.3, 1000, 1200, data)["break_even_runs"])
        self.assertIsNone(budget(1, 1, 0.5, {})["upper_speedup"])
        with self.assertRaises(ValueError):
            budget(-1, 10, 10, data)
