import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import nvprobe

BEFORE = Path("examples/before.json")
AFTER = Path("examples/after.json")
FIRST = "0000:41:00.0"
SECOND = "0000:81:00.0"


class Probe(unittest.TestCase):
    def fake_pci(self, root):
        for address, vendor, cls in (
            (FIRST, "10de", "030000"), (SECOND, "10de", "120000"),
            ("0000:41:00.1", "10de", "040300"), ("0000:42:00.0", "1234", "030000"),
        ):
            device = root / "sys/bus/pci/devices" / address
            device.mkdir(parents=True)
            for attr, contents in (
                ("vendor", "0x" + vendor), ("class", "0x" + cls), ("device", "0x2684"),
                ("resource", "0x1000 0x1fff 0x200\n0 0 0\n"), ("max_link_width", "16"),
                ("current_link_width", "8"),
            ):
                (device / attr).write_text(contents + "\n")
            if address == FIRST:
                (device / "driver").symlink_to("../../../drivers/nvidia")

    def test_pci_filter_and_bars(self):
        with tempfile.TemporaryDirectory() as d:
            self.fake_pci(Path(d))
            cards = nvprobe.enumerate_pci(Path(d))
            self.assertEqual(list(cards), [FIRST, SECOND])
            self.assertEqual(cards[FIRST]["bars"], [4096, 0])
            self.assertEqual(cards[FIRST]["driver"], "nvidia")
            self.assertIsNone(cards[SECOND]["driver"])

    def test_live_invocation_and_kernel_mismatch(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            self.fake_pci(root)
            module = root / "sys/module/nvidia"
            module.mkdir(parents=True)
            (module / "version").write_text("581.03\n")
            smi = json.loads(BEFORE.read_text())["smi"]
            with patch("nvprobe.shutil.which", return_value="/usr/bin/nvidia-smi"), \
                 patch("nvprobe.subprocess.run", return_value=subprocess.CompletedProcess([], 0, smi)) as query:
                result = nvprobe.diagnose(nvprobe.collect(root))
            self.assertIn("--format=csv,noheader,nounits", query.call_args.args[0])
            self.assertIn("版本不同", " ".join(result["devices"][FIRST]["findings"]))

    def test_driver_failure_keeps_pci(self):
        with tempfile.TemporaryDirectory() as d:
            self.fake_pci(Path(d))
            with patch("nvprobe.shutil.which", return_value="nvidia-smi"), \
                 patch("nvprobe.subprocess.run", return_value=subprocess.CompletedProcess([], 9, "", "NVML error")):
                result = nvprobe.diagnose(nvprobe.collect(Path(d)))
            self.assertEqual(result["findings"], ["NVML error"])
            self.assertEqual(len(result["devices"]), 2)

    def test_parsers(self):
        smi = '00000000:41:00.0, "Example, GPU", 580, N/A, 100, [Not Supported], 30, 1.50'
        gpu = nvprobe.parse_smi(smi)[FIRST]
        self.assertEqual(gpu["name"], "Example, GPU")
        self.assertIsNone(gpu["used_mib"])
        self.assertEqual(gpu["watts"], 1.5)
        self.assertEqual(nvprobe.parse_probe("# header\n0000:00:01.0 1234 1111 030000 01 0 0 1 2 3 4 5 6"), {})
        with self.assertRaises(ValueError):
            nvprobe.parse_probe("0000:41:00.0 10de 2684 030000 a1 4 16 1")
        with self.assertRaises(ValueError):
            nvprobe.bdf("00120000:41:00.0")

    def test_report_and_cli_roundtrip(self):
        before = nvprobe.diagnose(json.loads(BEFORE.read_text()))
        self.assertFalse(before["devices"][FIRST]["findings"])
        text = subprocess.check_output([sys.executable, "nvprobe.py", "--read", BEFORE], text=True)
        self.assertIn("BAR1 256 MiB", text)
        self.assertIn("BAR5 128 B", text)
        with tempfile.TemporaryDirectory() as temp:
            saved = Path(temp) / "new.json"
            result = json.loads(subprocess.check_output([
                sys.executable, "nvprobe.py", "--read", AFTER, "--compare", BEFORE, "--save", saved, "--json"
            ]))
            self.assertEqual(json.loads(saved.read_text()), json.loads(AFTER.read_text()))
        self.assertIn(f"{FIRST} width  16 → 8", result["changes"])
        self.assertIn(f"{SECOND} 新增", result["changes"])
        self.assertEqual(result["devices"][FIRST]["probe"]["generation"], 4)
        self.assertIn("未绑定驱动", " ".join(result["devices"][SECOND]["findings"]))

    def test_absent_hardware(self):
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            (root / "sys/bus/pci/devices").mkdir(parents=True)
            report = nvprobe.diagnose(nvprobe.collect(root))
        self.assertIn("没有 NVIDIA", report["findings"][0])
        self.assertEqual(report["devices"], {})


if __name__ == "__main__":
    unittest.main()
