from itertools import product
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest

from ferry import execute, signature
from translate import Compiler, lookup

ROOT = Path(__file__).resolve().parent


class TestFerry(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="ferry test ")
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.cfg = self.folder / "trip.toml"

    def cli(self, *args, expected=0):
        result = subprocess.run([sys.executable, ROOT / "ferry.py", *args], cwd=self.folder,
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def test_all_sources_compile_and_disagree_after_mutation(self):
        examples = ROOT / "examples"
        shutil.copytree(examples, self.folder, dirs_exist_ok=True, ignore=shutil.ignore_patterns(".ferry", "*.rs", "languages", "shop", "stdlib"))
        self.assertEqual(self.cli("scan", ".").count("可生成"), 5)
        self.cli("record", self.cfg)
        for module in tomllib.loads(self.cfg.read_text())["modules"]:
            self.cli("port", module["source"], module["function"], module["rust"])
            rust = self.folder / module["rust"]
            self.assertEqual(rust.read_text(), (examples / module["rust"]).read_text())
        self.assertEqual(self.cli("check", self.cfg).count("通过"), 5)
        self.assertEqual(self.cli("status", self.cfg).count("通过"), 5)
        # Only Rust and the recorded data should be needed for replay.
        (self.folder / "pack.c").unlink()
        self.cli("check", self.cfg, "--only", "remainder")
        rust = self.folder / "pack.rs"
        rust.write_text(rust.read_text().replace("v_items % v_capacity", "v_items / v_capacity"))
        result = self.cli("check", self.cfg, "--only", "remainder", expected=1)
        self.assertIn('"input": [13, 6]', result)
        self.assertIn('"actual": 2', result)
        self.assertIn('"expected": 1', result)
        self.assertIn("有差异", self.cli("status", self.cfg))
        self.assertEqual(self.cli("status", self.cfg).count("通过"), 4)

    def test_python_negative_floor_mod_and_data_guard(self):
        src = self.folder / "maths.py"
        src.write_text("def split(a, b):\n    if b == 0:\n        return 0\n    return (a // b) * 10 + a % b\n")
        self.cli("port", "maths.py", "split", "maths.rs")
        self.cli("port", "maths.py", "split", "maths.rs", expected=2)
        self.cfg.write_text('[[modules]]\nname="math"\nsource="maths.py"\nfunction="split"\nrust="maths.rs"\n'
                            'cases=[[-5,2],[5,-2],[-5,-2],[5,0],[4,2],[0,-3]]\n')
        self.cli("record", self.cfg)
        self.cli("check", self.cfg)
        self.cfg.write_text(self.cfg.read_text().replace("5,0", "7,0"))
        self.assertIn("重新录制", self.cli("check", self.cfg, expected=1))

    def test_cartesian_boundary_cases_across_five_languages(self):
        root = ROOT / "examples"
        modules = tomllib.loads((root / "trip.toml").read_text())["modules"]
        total = 0
        for module in modules:
            with self.subTest(name=module["name"]):
                width = len(module["cases"][0])
                module["cases"] = [list(row) for row in product((-3, 0, 1, 3, 101), repeat=width)]
                inputs = signature(module)
                old = execute(root, module, inputs, replay=False)
                new = execute(root, module, inputs, replay=True)
                self.assertEqual(old, new)
                total += len(old)
        self.assertEqual(total, 225)

    def test_cli_replays_stdin_exit_and_stderr(self):
        (self.folder / "legacy.py").write_text("import sys\nprint(input().upper())\nprint(sys.argv[1], file=sys.stderr)\nsys.exit(3)\n")
        (self.folder / "v2.rs").write_text("""
fn main() {
    let mut s = String::new();
    std::io::stdin().read_line(&mut s).unwrap();
    print!("{}", s.to_uppercase());
    eprintln!("{}", std::env::args().nth(1).unwrap());
    std::process::exit(3);
}
""")
        subprocess.run(["rustc", "v2.rs", "-o", "v2"], cwd=self.folder, check=True)
        self.cfg.write_text('[[modules]]\nname="cli"\ncommand=["python3","legacy.py"]\ncandidate=["./v2"]\n'
                            'scenarios=[{args=["demo"],stdin="hello\\n"}]\n')
        self.cli("record", self.cfg)
        self.cli("check", self.cfg)
        self.cfg.write_text(self.cfg.read_text().replace('["./v2"]', '["python3","-c","print(1)"]'))
        result = self.cli("check", self.cfg, expected=1)
        self.assertIn('"exit": 3', result)
        self.assertIn('"stderr": "demo\\n"', result)

    def test_no_partial_port_on_unsupported_syntax(self):
        for text in ["def f(x):\n    return x / 3\n", "def f(x):\n    for i in x: pass\n",
                     "def f(x=1):\n    return x\n", "def f(x):\n    return x + unknown\n"]:
            src = self.folder / "bad.py"
            src.write_text(text)
            self.cli("port", "bad.py", "f", "bad.rs", expected=2)
            self.assertFalse((self.folder / "bad.rs").exists())

    def test_branch_and_unsupported_call(self):
        src = self.folder / "money.ts"
        src.write_text("function fee(n: number) {if(n<0) return 0; else return n*2+3;}")
        self.assertIn("v_n * 2_i64", Compiler(lookup(src, "fee")).emit())
        src.write_text("function fee(n: number) { return oldPrice(n); }")
        with self.assertRaises(ValueError):
            Compiler(lookup(src, "fee")).emit()


if __name__ == "__main__":
    unittest.main()
