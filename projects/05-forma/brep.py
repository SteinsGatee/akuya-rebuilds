"""Exact primitive, profile and Boolean operations in millimetres.

This module is independent of the script parser. An operation always returns
a new Part, allowing a failed batch of edits to leave the old assembly intact.
"""

import math
from dataclasses import dataclass, replace
from functools import cached_property
from math import cos, pi, radians, sin

import nanocct.TopoDS as TopoDS
import numpy as np
import shapely
import trimesh
from nanocct.Bnd import Bnd_Box
from nanocct.BRep import BRep_Tool
from nanocct.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from nanocct.BRepBndLib import BRepBndLib
from nanocct.BRepBuilderAPI import (
    BRepBuilderAPI_GTransform,
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakePolygon,
    BRepBuilderAPI_MakeSolid,
    BRepBuilderAPI_Sewing,
    BRepBuilderAPI_Transform,
)
from nanocct.BRepCheck import BRepCheck_Analyzer
from nanocct.BRepExtrema import BRepExtrema_DistShapeShape
from nanocct.BRepFilletAPI import BRepFilletAPI_MakeChamfer, BRepFilletAPI_MakeFillet
from nanocct.BRepGProp import BRepGProp
from nanocct.BRepMesh import BRepMesh_IncrementalMesh
from nanocct.BRepOffsetAPI import (
    BRepOffsetAPI_MakeThickSolid,
    BRepOffsetAPI_ThruSections,
)
from nanocct.BRepPrimAPI import (
    BRepPrimAPI_MakeBox,
    BRepPrimAPI_MakeCone,
    BRepPrimAPI_MakeCylinder,
    BRepPrimAPI_MakePrism,
    BRepPrimAPI_MakeRevol,
    BRepPrimAPI_MakeSphere,
    BRepPrimAPI_MakeTorus,
)
from nanocct.gp import gp_Ax1, gp_Ax2, gp_Dir, gp_GTrsf, gp_Pnt, gp_Trsf, gp_Vec
from nanocct.GProp import GProp_GProps
from nanocct.NCollection import NCollection_List__TopoDS_Shape
from nanocct.TopAbs import TopAbs_Orientation
from nanocct.TopAbs import TopAbs_ShapeEnum as Kind
from nanocct.TopExp import TopExp_Explorer
from nanocct.TopLoc import TopLoc_Location
from shapely import Polygon


def vector(v):
    p = np.asarray(v, dtype=float)
    if p.shape != (3,) or not np.isfinite(p).all():
        raise ValueError("Expected a finite 3D vector")
    return p


def axis(name):
    return np.eye(3)["xyz".index(name)] if isinstance(name, str) else vector(name)


def positive(*values):
    if not all(math.isfinite(x) and x > 0 for x in values):
        raise ValueError("All dimensions must be positive")


def bounds(shape):
    b = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, b, False, False)
    if b.IsVoid():
        raise ValueError("Shape has no bounds")
    size = b.Get()
    return np.array([[size.Xmin, size.Ymin, size.Zmin], [size.Xmax, size.Ymax, size.Zmax]])


def integral(shape, surface=False):
    props = GProp_GProps()
    if surface:
        BRepGProp.SurfaceProperties_s(shape, props)
    else:
        BRepGProp.VolumeProperties_s(shape, props)
    return props.Mass()


def tessellate(shape, tolerance=0.045):
    BRepMesh_IncrementalMesh(shape, tolerance, False, 0.14, True)
    vertices = []
    indices = []
    base = 0
    for entity in TopExp_Explorer(shape, Kind.TopAbs_FACE):
        frame = TopLoc_Location()
        face = TopoDS.Face(entity)
        tri = BRep_Tool.Triangulation_s(face, frame)
        if tri is None:
            raise ValueError("Could not triangulate a face")
        local = np.asarray(tri.InternalNodes()).copy()
        if not frame.IsIdentity():
            m = frame.Transformation()
            transform = np.array([[m.Value(i, j) for j in range(1, 5)] for i in range(1, 4)])
            local = local @ transform[:, :3].T + transform[:, 3]
        faces = np.asarray(tri.InternalTriangles(), dtype=np.int64) - 1
        if face.Orientation() == TopAbs_Orientation.TopAbs_REVERSED:
            faces = faces[:, ::-1]
        vertices.append(local)
        indices.append(faces + base)
        base += len(local)
    if not indices:
        raise ValueError("No surfaces to triangulate")
    mesh = trimesh.Trimesh(np.vstack(vertices), np.vstack(indices), process=False)
    mesh.merge_vertices(digits_vertex=7)
    mesh.update_faces(mesh.nondegenerate_faces(height=1e-9))
    mesh.remove_unreferenced_vertices()
    return mesh


def wire3(points):
    points = [vector(p) for p in points]
    if len(points) > 1 and np.allclose(points[0], points[-1], rtol=0, atol=1e-10):
        points = points[:-1]
    if len(points) < 3:
        raise ValueError("A closed wire needs three points")
    builder = BRepBuilderAPI_MakePolygon()
    for point in points:
        builder.Add(gp_Pnt(*point))
    builder.Close()
    if not builder.IsDone():
        raise ValueError("Invalid contour")
    return builder.Wire()


def from_mesh(mesh):
    if not mesh.is_volume:
        raise ValueError("Need a closed, oriented mesh for CAD conversion")
    sewing = BRepBuilderAPI_Sewing(1e-6)
    for tri in mesh.triangles:
        sewing.Add(BRepBuilderAPI_MakeFace(wire3(tri)).Face())
    sewing.Perform()
    solids = []
    for shell in TopExp_Explorer(sewing.SewedShape(), Kind.TopAbs_SHELL):
        solids.append(Part(BRepBuilderAPI_MakeSolid(TopoDS.Shell(shell)).Solid()))
    if not solids:
        raise ValueError("Could not sew a solid")
    return combine(solids)


@dataclass(frozen=True)
class Part:
    shape: object
    color: tuple = (0.26, 0.59, 0.73, 1.0)
    metal: float = 0.15
    rough: float = 0.44
    material: str = "alloy"
    pivot: object = "origin"
    emissive: tuple = (0.0, 0.0, 0.0)

    def __post_init__(self):
        if self.shape.IsNull() or not BRepCheck_Analyzer(self.shape).IsValid():
            raise ValueError("Open Cascade rejected invalid geometry")
        if self.volume <= 1e-10:
            raise ValueError("Part is empty or has zero volume")

    @cached_property
    def bbox(self):
        return bounds(self.shape)

    @cached_property
    def volume(self):
        return integral(self.shape)

    @cached_property
    def mesh(self):
        return tessellate(self.shape)

    def boolean(self, other, op):
        fn = {"add": BRepAlgoAPI_Fuse, "cut": BRepAlgoAPI_Cut, "intersect": BRepAlgoAPI_Common}[op]
        job = fn(self.shape, other.shape)
        if not job.IsDone():
            raise ValueError(f"Boolean {op} failed")
        job.SimplifyResult(True, True)
        return replace(self, shape=job.Shape())

    def transform(self, xf):
        fn = BRepBuilderAPI_GTransform if isinstance(xf, gp_GTrsf) else BRepBuilderAPI_Transform
        return replace(self, shape=fn(self.shape, xf, True).Shape())

    def move(self, v):
        xf = gp_Trsf()
        xf.SetTranslation(gp_Vec(*vector(v)))
        return self.transform(xf)

    def rotate(self, direction, angle, origin=(0, 0, 0)):
        xf = gp_Trsf()
        xf.SetRotation(gp_Ax1(gp_Pnt(*vector(origin)), gp_Dir(*axis(direction))), radians(angle))
        return self.transform(xf)

    def scale(self, xyz):
        xyz = vector(xyz)
        positive(*xyz)
        if np.allclose(xyz, xyz[0]):
            xf = gp_Trsf()
            xf.SetScale(gp_Pnt(0, 0, 0), float(xyz[0]))
        else:
            xf = gp_GTrsf()
            for i, v in enumerate(xyz, 1):
                xf.SetValue(i, i, v)
        return self.transform(xf)

    def mirror(self, direction):
        xf = gp_Trsf()
        xf.SetMirror(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(*axis(direction))))
        return self.transform(xf)

    def round_edges(self, selector, width, bevel=False):
        positive(width)
        lo, hi = self.bbox
        maker = (BRepFilletAPI_MakeChamfer if bevel else BRepFilletAPI_MakeFillet)(self.shape)
        seen = []
        for entry in TopExp_Explorer(self.shape, Kind.TopAbs_EDGE):
            edge = TopoDS.Edge(entry)
            if BRep_Tool.Degenerated_s(edge) or any(e.IsSame(edge) for e in seen):
                continue
            a, b = bounds(edge)
            span = b - a
            match = {
                "all": True,
                "top_rim": abs(a[2] - hi[2]) < 1e-5,
                "bottom_rim": abs(b[2] - lo[2]) < 1e-5,
                "vertical": span[0] < 1e-5 and span[1] < 1e-5 and span[2] > 1e-5,
                "horizontal": span[2] < 1e-5,
                "x": span[1] < 1e-5 and span[2] < 1e-5,
                "y": span[0] < 1e-5 and span[2] < 1e-5,
            }
            if match.get(selector, False):
                maker.Add(width, edge)
                seen.append(edge)
        if not seen:
            raise ValueError(f"No edges for {selector}")
        maker.Build()
        if not maker.IsDone():
            raise ValueError("Requested radius does not fit the selected edges")
        return replace(self, shape=maker.Shape())

    def shell(self, thickness, open_top=True):
        positive(thickness)
        faces = NCollection_List__TopoDS_Shape()
        if open_top:
            for e in TopExp_Explorer(self.shape, Kind.TopAbs_FACE):
                if abs(bounds(e)[0, 2] - self.bbox[1, 2]) < 1e-5:
                    faces.Append(e)
            if faces.IsEmpty():
                raise ValueError("No flat top face to open")
        tool = BRepOffsetAPI_MakeThickSolid()
        tool.MakeThickSolidByJoin(self.shape, faces, -thickness, 1.0e-5)
        if not tool.IsDone():
            raise ValueError("Shell cannot fit the requested wall")
        core = tool.Shape()
        if not open_top:
            return self.boolean(Part(core), "cut")
        return replace(self, shape=core)


def combine(parts):
    it = iter(parts)
    out = next(it, None)
    if out is None:
        raise ValueError("No parts to combine")
    for part in it:
        out = out.boolean(part, "add")
    return out


def box(x, y, z):
    positive(x, y, z)
    return Part(BRepPrimAPI_MakeBox(gp_Pnt(-x / 2, -y / 2, -z / 2), x, y, z).Shape())


def cylinder(r, h, bottom=None, direction="z"):
    positive(r, h)
    direction = axis(direction)
    direction = direction / np.linalg.norm(direction)
    start = -0.5 * h * direction if bottom is None else vector(bottom)
    return Part(BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(*start), gp_Dir(*direction)), r, h).Shape())


def cone(r0, r1, h):
    positive(h)
    if min(r0, r1) < 0 or max(r0, r1) <= 0:
        raise ValueError("Invalid cone radii")
    if r0 == r1:
        return cylinder(r0, h)
    return Part(BRepPrimAPI_MakeCone(r0, r1, h).Shape()).move((0, 0, -h / 2))


def torus(major, minor):
    positive(major, minor)
    if minor >= major:
        raise ValueError("Ring radius must exceed tube radius")
    return Part(BRepPrimAPI_MakeTorus(major, minor).Shape())


def ball(r):
    positive(r)
    return Part(BRepPrimAPI_MakeSphere(r).Shape())


def extrude(profile, z0, z1):
    positive(z1 - z0)
    if not profile.is_valid or profile.is_empty:
        raise ValueError("Invalid two-dimensional contour")
    if isinstance(profile, shapely.MultiPolygon):
        return combine(extrude(p, z0, z1) for p in profile.geoms)
    p = shapely.geometry.polygon.orient(profile, sign=1.0)

    def path(r):
        return wire3([(x, y, z0) for x, y in r.coords])

    face = BRepBuilderAPI_MakeFace(path(p.exterior))
    for r in p.interiors:
        face.Add(path(r))
    return Part(BRepPrimAPI_MakePrism(face.Face(), gp_Vec(0, 0, z1 - z0)).Shape())


def loft(sections):
    builder = BRepOffsetAPI_ThruSections(True, True, 1e-6)
    if len(sections) < 2:
        raise ValueError("Loft needs two or more sections")
    for z, points in sections:
        builder.AddWire(wire3([(x, y, z) for x, y in points]))
    builder.Build()
    if not builder.IsDone():
        raise ValueError("Incompatible loft sections")
    return Part(builder.Shape())


def revolve(profile):
    p = list(profile)
    if p[0] != p[-1]:
        if p[-1][0] != 0:
            p.append((0, p[-1][1]))
        if p[0][0] != 0:
            p.append((0, p[0][1]))
    if min(x for x, z in p) < 0:
        raise ValueError("Profile crosses revolution axis")
    face = BRepBuilderAPI_MakeFace(wire3([(r, 0, z) for r, z in p])).Face()
    turn = gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1))
    return Part(BRepPrimAPI_MakeRevol(face, turn).Shape())


def tube(points, r):
    positive(r)
    pts = [vector(p) for p in points]
    if len(pts) < 2:
        raise ValueError("A tube needs at least two points")
    sections = []
    for a, b in zip(pts, pts[1:]):
        sections.append(cylinder(r, np.linalg.norm(b - a), a, b - a))
    return combine(sections + [ball(r).move(p) for p in pts[1:-1]])


def gear(teeth, module=1.0, h=1.0, pressure_angle=20.0, bore=0.0):
    if not 6 <= teeth <= 160 or not 0 < pressure_angle < 50:
        raise ValueError("Invalid gear parameters")
    positive(module, h)
    pitch = module * teeth * 0.5
    base = pitch * cos(radians(pressure_angle))
    root = pitch - 1.25 * module
    tip = pitch + module
    if bore < 0 or bore / 2 >= root:
        raise ValueError("Bore does not fit")

    def involute(r):
        angle = math.acos(min(1.0, base / r))
        return math.tan(angle) - angle

    half = pi / (2 * teeth) + involute(pitch)
    if half <= involute(tip):
        raise ValueError("Gear teeth would cross")
    pts = []
    for i in range(teeth):
        center = 2 * pi * i / teeth
        for sign in (-1, 1):
            radii = np.linspace(max(base, root), tip, 6)
            if base > root:
                radii = np.insert(radii, 0, root)
            for radius in radii if sign < 0 else radii[::-1]:
                a = center + sign * (half - involute(radius))
                pts.append((radius * cos(a), radius * sin(a)))
    blank = extrude(Polygon(pts), -h / 2, h / 2)
    return blank.boolean(cylinder(bore / 2, h + 1), "cut") if bore else blank


def distance(a, b):
    job = BRepExtrema_DistShapeShape(a.shape, b.shape)
    if not job.IsDone():
        raise ValueError("Cannot compute clearance")
    return job.Value()
