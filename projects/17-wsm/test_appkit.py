"""Native AppKit and ARM64 guest must produce the same visible state."""
from pathlib import Path
import platform
import subprocess
import tempfile
import unittest

from wsm import launch

BINARY = Path(__file__).resolve().parent / "build" / "DeskNote"
EXPECTED = ("orbit 星桥\t已保存\n"
            "ORBIT 星桥\t已转换英文字母\n"
            "ORBIT 星桥\t已保存\n"
            "\t已清空输入，保存的内容仍在\n"
            "ORBIT 星桥\t已读回\n"
            "  no trim  \t已保存\n"
            "  no trim  \t已读回\n").encode()


@unittest.skipUnless(BINARY.exists(), "run examples/build-note.sh on a Mac first")
class AppKitTests(unittest.TestCase):
    def test_same_macho(self):
        p=launch(BINARY, ["--verify"])
        self.assertEqual(p.status,0)
        self.assertEqual(p.stdout,EXPECTED)
        self.assertEqual(p.files[b"desknote.txt"], b"  no trim  ")
        if platform.system()=="Darwin" and platform.machine()=="arm64":
            with tempfile.TemporaryDirectory() as work:
                result=subprocess.run([BINARY,"--verify"],cwd=work,capture_output=True,
                                      check=True,timeout=20)
                self.assertEqual(result.stdout,p.stdout)
                self.assertEqual((Path(work)/"desknote.txt").read_bytes(), p.files[b"desknote.txt"])

    def test_actual_action_callbacks(self):
        p=launch(BINARY)
        self.assertIsNone(p.status)
        controls={obj.tag:(ref,obj) for ref,obj in p.appkit.controls.items()}
        self.assertEqual(len(controls),9)
        self.assertEqual(controls[10][1].rect,(30,157,492,38))
        self.assertEqual(p.appkit.lookup(p.appkit.window).text,"DeskNote")
        p.appkit.fire(controls[21][0])
        self.assertEqual(controls[30][1].text,"还没有保存的便签")
        controls[10][1].text="  town 花园  "
        p.appkit.fire(controls[10][0])
        self.assertEqual(p.files[b"desknote.txt"],"town 花园".encode())
        p.appkit.fire(controls[22][0])
        self.assertEqual(controls[10][1].text,"TOWN 花园")
        controls[10][1].text="长"*200
        p.appkit.fire(controls[20][0])
        self.assertIn("511",controls[30][1].text)
        self.assertEqual(p.files[b"desknote.txt"],"town 花园".encode())
        self.assertEqual(p.close_window(),0)


if __name__=="__main__":
    unittest.main()
