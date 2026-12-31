"""Exercise the same Mac-built DeskNote through this platform's C dispatcher."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from run_macho import HERE, CLIENT, Guest, Image, get, put
from test_appkit import BINARY, EXPECTED


class LinkedApp(unittest.TestCase):
    def setUp(self):
        self.assertTrue(BINARY.is_file(), "Expected the Mac-built DeskNote artifact")
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder=Path(self.temp.name)
        self.bridge=self.enterContext(subprocess.Popen([CLIENT,"frames"],stdin=subprocess.PIPE,
                                                       stdout=subprocess.PIPE,cwd=self.folder))
        self.guest=Guest(Image(BINARY.read_bytes()),self.bridge)

    def test_native_sequence(self):
        self.assertEqual(self.guest.run(["DeskNote","--verify"]),0)
        self.assertEqual(self.guest.stdout,EXPECTED)
        get(self.bridge,"desknote.txt",self.folder/"export")
        self.assertEqual((self.folder/"export").read_bytes(),b"  no trim  ")
        self.assertEqual(self.guest.files, {})
        self.assertFalse((self.folder/"desknote.txt").exists())

    def test_controls(self):
        try:
            import tkinter as tk
            from cocoa_window import CocoaWindow
        except ImportError:
            if sys.platform=="win32":
                raise
            self.skipTest("Requires Python with Tk")
        source=self.folder/"source"
        source.write_text("first line",encoding="utf-8")
        put(self.bridge,source,"desknote.txt")
        self.assertIsNone(self.guest.run(["DeskNote"]))
        root=tk.Tk()
        root.withdraw()
        self.addCleanup(lambda: root.destroy() if self.guest.resume_at is not None else None)
        view=CocoaWindow(root,self.guest)
        root.update_idletasks()
        self.assertEqual(len(view.widgets),9)
        field,status=view.tags[10],view.tags[30]
        def write(text):
            field.delete(0,"end")
            field.insert(0,text)
        def click(tag):
            view.tags[tag].invoke()
            root.update()
        click(21)
        self.assertEqual(field.get(),"first line")
        write("  客户 note  ")
        self.assertTrue(field.bind("<Return>"))
        field.event_generate("<<Submit>>")
        root.update()
        self.assertEqual(field.get(),"客户 note")
        self.assertEqual(status.cget("text"),"已保存")
        click(22)
        self.assertEqual(field.get(),"客户 NOTE")
        click(20)
        click(23)
        self.assertEqual(field.get(),"")
        click(21)
        self.assertEqual(field.get(),"客户 NOTE")
        self.assertEqual(status.cget("text"),"已读回")
        click(11)
        write("  keep spaces  ")
        click(20)
        click(23)
        click(21)
        self.assertEqual(field.get(),"  keep spaces  ")
        view.close()
        self.assertEqual(self.guest.status,0)
        self.assertEqual(self.guest.files,{})
        get(self.bridge,"desknote.txt",self.folder/"result")
        self.assertEqual((self.folder/"result").read_bytes(),b"  keep spaces  ")
        self.assertEqual(source.read_bytes(),b"first line")


if __name__ == "__main__":
    unittest.main(verbosity=2)
