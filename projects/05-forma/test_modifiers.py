"""Analytic and shape checks for local surface edits."""

import math
import unittest
from pipes import Scene

import numpy as np
from nanocct.TopAbs import TopAbs_ShapeEnum as Kind
from nanocct.TopExp import TopExp_Explorer

from modifiers import nurbs
from studio import compact


class LocalSolids(unittest.TestCase):
    def setUp(self):
        self.scene = Scene(".")

    def part(self, code):
        self.scene.run("model=" + code)
        solid = self.scene.values["model"]
        self.assertTrue(solid.mesh.is_volume)
        return solid

    def test_planar_faces(self):
        for side in ("top", "bottom", "left", "right", "front", "back"):
            area = {"top": 80, "bottom": 80, "left": 16, "right": 16, "front": 20, "back": 20}[side]
            for d in (-0.2, 0.7):
                solid = self.part(f"box(10,8,2) | extrude({side},{d})")
                self.assertAlmostEqual(solid.volume, 160 + d * area)
        self.assertAlmostEqual(self.part("box(10,8,2)|inset(top,1,-.5)").volume, 136)
        stamp = self.part("box(10,8,2)|inset(top,1)")
        self.assertAlmostEqual(stamp.volume, 160)
        self.assertEqual(len(list(TopExp_Explorer(stamp.shape, Kind.TopAbs_FACE))), 7)
        self.scene.run(compact("new p box 10 8 2\next p bottom 1\nins p top 1 -0.5"))
        self.assertAlmostEqual(self.scene.values["p"].volume, 216)

    def test_inset_hole_and_rollback(self):
        for depth in (-0.5, 0.5):
            result = self.part(f"box(10,8,2) | cut(cyl(1,4)) | inset(top,1,{depth})")
            self.assertAlmostEqual(result.volume, 160 - 2 * math.pi + depth * (48 - 4 * math.pi))
        self.assertAlmostEqual(self.part("pipe(5,1,2)|inset(bottom,1,.5)").volume, 54 * math.pi)
        original = self.scene.values["model"]
        with self.assertRaises(ValueError):
            self.scene.run("model=box(1,1,1) | inset(top,3,1)")
        self.assertIs(original, self.scene.values["model"])
        with self.assertRaises(ValueError):
            self.part("sphere(1) | extrude(top,1)")
        self.assertIs(original, self.scene.values["model"])

    def test_seam_fillet(self):
        for op, sign in [("smooth_add", 1), ("smooth_cut", -1), ("smooth_intersect", -1)]:
            ref = self.part(f"box(10,8,2) | {op[7:]}(cyl(2,3,at=(0,0,1)))")
            rounded = self.part(f"box(10,8,2) | {op}(cyl(2,3,at=(0,0,1)),.3)")
            self.assertGreater(sign * (rounded.volume - ref.volume), 0.01)

    def test_curve_and_sweeps(self):
        # A rational quadratic through two tangent endpoints describes a quarter circle.
        curve = nurbs(
            [(1, 0, 0), (1, 1, 0), (0, 1, 0)], degree=2, segs=16, weights=[1, math.sqrt(0.5), 1]
        )
        np.testing.assert_allclose(np.linalg.norm(curve, axis=1), 1, atol=1e-10)
        tapered = self.part("sweep(rect2d(4,2),[(0,0,0),(0,0,4)],scale_end=.5)")
        self.assertAlmostEqual(tapered.volume, 4 * (8 + 4 + 2) / 3)
        tube = self.part("sweep(rect2d(4,2)|cut2d(rect2d(2,1)),[(0,4,0),(0,9,0)])")
        self.assertAlmostEqual(tube.volume, 30)
        self.scene.run("rail=nurbs([(0,0,0),(0,0,3),(3,1,6),(4,3,6)],segs=10)")
        self.part("sweep(rect2d(.45,.35),rail,twist=90)")
        with self.assertRaises(ValueError):
            self.part("sweep(rect2d(1,2),[(1,0,0),(1,0,0)])")

    def test_local_deformation(self):
        self.assertAlmostEqual(self.part("box(2,1,4)|deform('taper',factor=.5)").volume, 14 / 3)
        self.assertAlmostEqual(self.part("box(2,1,4)|subsurf(1,true)").volume, 8)
        self.assertLess(self.part("box(2,1,4)|subsurf(1)").volume, 8)
        pts = [[x, y, z] for z in [0, 4] for y in [0, 2] for x in [0, 3]]
        self.assertAlmostEqual(self.part(f"box(2,1,4)|deform('lattice',corners={pts})").volume, 24)
        for kind in ("twist", "bend"):
            self.part(f"box(2,1,4)|deform('{kind}',angle=65,subdivs=2)")
        self.part("box(2,1,4)|deform('curve',path=[(0,0,0),(2,3,4),(3,5,8)],subdivs=2)")
