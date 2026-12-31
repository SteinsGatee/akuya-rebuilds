import base64
import io
import json
import math
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from pipes import Scene
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import numpy as np
from PIL import Image

import brep
from interchange import audit, load, save, stats
from studio import compact, execute, http


class Design(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.scene = Scene(temp.name)
        self.scene.run('units("mm")')
        self.b = {"slab": brep.box(6, 4, 2)}

    def test_analytic_models_and_recovery(self):
        scene = self.scene
        scene.run("base=box(10,10,2,z0=0)\nh=1.5")
        with self.assertRaisesRegex(ValueError, "position"):
            scene.run('h=7\nbase=base | move(0,0,h)\nassert grounded(base), "bad position"')
        self.assertEqual(scene.values["h"], 1.5)
        self.assertAlmostEqual(scene.parts()["base"].volume, 200)
        scene.run("tip=sphere(h) | on(base,gap=.1)")
        self.assertAlmostEqual(scene.parts()["tip"].volume, 4 / 3 * math.pi * 1.5**3)
        self.assertAlmostEqual(brep.distance(scene.values["base"], scene.values["tip"]), 0.1)
        execute(scene, "checkpoint", {"name": "clean"})
        scene.run("tip = tip | scale(2)")
        self.assertAlmostEqual(scene.parts()["tip"].volume, 8 * 4 / 3 * math.pi * 1.5**3)
        execute(scene, "restore", {"name": "clean"})
        self.assertAlmostEqual(scene.parts()["tip"].volume, 4 / 3 * math.pi * 1.5**3)
        scene.undo()
        self.assertAlmostEqual(scene.parts()["tip"].volume, 8 * 4 / 3 * math.pi * 1.5**3)
        for code in [
            "import os",
            "bad=object()",
            "bad=(1).__class__",
            'bad=load("../hidden.stp")',
            "p=box(-1,1,1)",
        ]:
            with self.assertRaises(ValueError):
                scene.run(code)
        self.assertNotIn("bad", scene.values)

    def test_language(self):
        self.scene.run("""def axle(r=3) = pipe(r,1,10,axis=x)
rod=axle() | move(0,0,3)
assert grounded(rod)
arr = [cos(i*pi) for i in range(3)]
assert arr[1] == -1
hex = cyl(2,3,segs=6)
bracket = box(10,10,4) | fillet(vertical,1) | bevel(top_rim,.4)
outer = rect2d(14,9,r=1) | cut2d(slot2d(8,2))
slot = outer | extrude2d(-2,2)
assert section_loops(slot,0) == 2
base = box(10,8,6) | shell(1)
tube1 = tube([(0,0,0),(3,0,0),(3,0,2)],.4)
g = gear(12,module=1,h=3,bore=4)
lofted = loft([(0,[(0,0),(3,0),(2,3)]),(4,[(0,0),(2,0),(1,2)])])
ring = torus(4,1) | rot(20,30,0) | mirror(y)
vase = revolve([(0,0),(4,0),(3,4),(0,4)])
""")
        for name, part in self.scene.parts(True).items():
            self.assertTrue(part.mesh.is_volume, name)
        self.assertAlmostEqual(self.scene.values["base"].volume, 240)
        self.assertAlmostEqual(self.scene.values["rod"].volume, 80 * math.pi)
        self.assertAlmostEqual(self.scene.values["hex"].volume, 18 * math.sqrt(3))
        self.scene.run(compact("units cm\nnew pad box 3 2 1\nz0 pad 0"))
        result, _ = execute(self.scene, "parts", {"part": "pad"})
        self.assertEqual(result["parts"]["pad"]["size"], [30, 20, 10])

    def test_interchange(self):
        for ext in "step stp stl obj ply off glb gltf 3mf dae amf x3d wrl usda usdz dxf".split():
            with self.subTest(format=ext):
                path = self.root / ("plate." + ext)
                save(self.b, path)
                part = next(iter(load(path).values()))
                self.assertTrue(part.mesh.is_volume)
                self.assertAlmostEqual(part.volume, 48, places=4)
                np.testing.assert_allclose(stats(part)["size"], [6, 4, 2], atol=1.0e-5)
                if ext == "usdz":
                    with ZipFile(path) as z:
                        info = z.infolist()[0]
                        self.assertEqual((30 + len(info.filename) + len(info.extra)) % 64, 0)
        path = self.root / "box.vox"
        save(self.b, path)
        self.assertTrue(next(iter(load(path).values())).mesh.is_volume)
        path = self.root / "plate.svg"
        save(self.b, path)
        self.assertIn("6.000", "".join(ET.parse(path).getroot().itertext()))
        path.write_text('<svg><rect width="10" height="5"/><circle r="1" cx="5" cy="2"/></svg>')
        self.assertAlmostEqual(load(path, 2)["plate"].volume, 100 - 2 * math.pi, places=1)
        path = self.root / "slice.dxf"
        save(self.b, path, section=0)
        self.assertAlmostEqual(load(path, 2)["slice"].volume, 48, places=4)
        path = self.root / "recovered.stp"
        save(load(self.root / "plate.glb"), path)
        self.assertAlmostEqual(load(path)["recovered"].volume, 48, places=4)

    @unittest.skipUnless(shutil.which("blender"), "Install Blender for editor conversion tests")
    def test_editor_conversion(self):
        for suffix in ("fbx", "blend"):
            file = self.root / ("assembly." + suffix)
            save(self.b, file)
            part = next(iter(load(file).values()))
            np.testing.assert_allclose(stats(part)["size"], [6, 4, 2], atol=2e-4)

    def test_examples(self):
        scene = self.scene
        scene.run(Path("examples/seat.sculta").read_text())
        seat = scene.parts()["seat"]
        self.assertAlmostEqual(seat.volume, load("examples/seat.step")["seat"].volume, places=5)
        scene.run(Path("examples/rover.sculta").read_text())
        rover = load("examples/rover.glb")
        self.assertEqual(len(rover), 13)
        for name, part in rover.items():
            np.testing.assert_allclose(part.bbox, scene.values[name].bbox, atol=0.045)
        self.assertGreater(len(audit({"first": self.b["slab"], "other": brep.box(1, 1, 1)})), 0)
        self.assertIn(
            "small gap",
            [
                i["problem"]
                for i in audit({"one": brep.box(1, 1, 1), "two": brep.box(1, 1, 1).move((1.02, 0, 0))})
            ],
        )

    def test_protocols(self):
        exe = Path("target/debug/cutplane").resolve()
        reqs = [
            ("initialize", {}),
            ("tools/list", {}),
            ("tools/call", {"name": "cad_eval", "arguments": {"code": 'units("mm")\np=box(3,4,5)'}}),
            ("tools/call", {"name": "cad_eval", "arguments": {"code": "p=box(5,10,3)\nassert 2==3"}}),
            ("tools/call", {"name": "cad_render", "arguments": {}}),
            ("tools/call", {"name": "cad_export", "arguments": {"out": ["a.obj", "b.abc"]}}),
        ]
        payload = "".join(
            json.dumps({"jsonrpc": "2.0", "id": i, "method": m, "params": a}) + "\n"
            for i, (m, a) in enumerate(reqs)
        )
        proc = subprocess.run(
            [exe, "studio", "--root", self.root],
            text=True,
            capture_output=True,
            input=payload,
            timeout=45,
            check=True,
        )
        replies = [json.loads(line)["result"] for line in proc.stdout.splitlines()]
        self.assertGreaterEqual(len(replies[1]["tools"]), 12)
        self.assertTrue(replies[3]["isError"])
        content = replies[4]["content"]
        self.assertEqual(json.loads(content[0]["text"])["parts"]["p"]["volume"], 60.0)
        self.assertEqual(Image.open(io.BytesIO(base64.b64decode(content[1]["data"]))).size, (840, 560))
        self.assertTrue(replies[5]["isError"])
        self.assertFalse((self.root / "a.obj").exists())
        srv = http(self.root, 0)
        worker = threading.Thread(target=srv.handle_request, daemon=True)
        worker.start()
        try:
            url = f"http://127.0.0.1:{srv.server_port}/model"
            req = Request(
                url,
                json.dumps({"code": "a=box(3,2,1)", "unit": "cm"}).encode(),
                {"Content-Type": "application/json"},
            )
            with urlopen(req, timeout=8) as response:
                self.assertEqual(json.load(response)["parts"]["a"]["volume"], 6000)
        finally:
            worker.join(3)
            srv.server_close()
