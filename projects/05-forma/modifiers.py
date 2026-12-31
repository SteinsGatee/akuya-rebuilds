"""Local solid edits, rail profiles, and deformation tools for the modelling language."""

from dataclasses import replace
from math import radians

import nanocct.TopoDS as topology
import numpy as np
from nanocct.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from nanocct.BRepExtrema import BRepExtrema_DistShapeShape
from nanocct.BRepFeat import BRepFeat_SplitShape
from nanocct.BRepFilletAPI import BRepFilletAPI_MakeFillet
from nanocct.BRepOffsetAPI import BRepOffsetAPI_MakeOffset, BRepOffsetAPI_ThruSections
from nanocct.BRepPrimAPI import BRepPrimAPI_MakePrism
from nanocct.GeomAbs import GeomAbs_JoinType
from nanocct.gp import gp_Vec
from nanocct.ShapeFix import ShapeFix_ShapeTolerance
from nanocct.TopAbs import TopAbs_ShapeEnum as Kind
from nanocct.TopExp import TopExp_Explorer
from scipy.interpolate import BSpline
from shapely import Polygon

import brep as geo

DIRECTIONS = {
    "right": (0, 1),
    "left": (0, -1),
    "front": (1, -1),
    "back": (1, 1),
    "top": (2, 1),
    "bottom": (2, -1),
}


def planes(part, selector):
    keys = (
        list(DIRECTIONS)
        if selector == "all"
        else (["left", "right", "front", "back"] if selector == "sides" else [selector])
    )
    chosen = []
    for key in keys:
        if key not in DIRECTIONS:
            raise ValueError("Unknown face selector: " + str(key))
        axis, sign = DIRECTIONS[key]
        plane = part.bbox[int(sign > 0), axis]
        for shape in TopExp_Explorer(part.shape, Kind.TopAbs_FACE):
            if np.allclose(geo.bounds(shape)[:, axis], plane, atol=1e-6, rtol=0):
                chosen.append((topology.Face(shape), np.eye(3)[axis] * sign))
    if not chosen:
        raise ValueError("No planar boundary face for " + str(selector))
    return chosen


def displaced(part, selected, depth):
    op = "cut" if depth < 0 else "add"
    for face, direction in selected:
        prism = BRepPrimAPI_MakePrism(face, gp_Vec(*(depth * direction)))
        part = part.boolean(geo.Part(prism.Shape()), op)
    return part


def extrude(part, faces, d):
    if not d:
        raise ValueError("Extrusion distance cannot be zero")
    return displaced(part, planes(part, faces), d)


def inset(part, faces, amt, depth=0):
    """Offset both exterior and interior wires. Keep the rim around existing holes."""
    geo.positive(amt)
    choose = planes(part, faces)
    split = BRepFeat_SplitShape(part.shape)
    for face, _ in choose:
        offset = BRepOffsetAPI_MakeOffset(face, GeomAbs_JoinType.GeomAbs_Intersection)
        offset.Perform(-amt)
        if not offset.IsDone() or offset.Shape().IsNull():
            raise ValueError("Inset reaches past the face boundary")
        # A closed circular offset can inherit a seam-vertex tolerance larger
        # than the entire part. Limit only newly built vertices, never the source.
        ShapeFix_ShapeTolerance().LimitTolerance(offset.Shape(), 0, 1e-6, Kind.TopAbs_VERTEX)
        if not geo.BRepCheck_Analyzer(offset.Shape()).IsValid():
            raise ValueError("The inset contour does not close within tolerance")
        for wire in TopExp_Explorer(offset.Shape(), Kind.TopAbs_WIRE):
            split.Add(topology.Wire(wire), face)
    split.Build()
    if not split.IsDone():
        raise ValueError("Inset did not produce a closed region")
    center = []
    for face, direction in choose:
        borders = list(TopExp_Explorer(face, Kind.TopAbs_EDGE))
        for patch in split.Modified(face):
            if all(BRepExtrema_DistShapeShape(patch, edge).Value() > 1e-6 for edge in borders):
                center.append((topology.Face(patch), direction))
    if not center:
        raise ValueError("No interior left after inset")
    if not depth:
        return replace(part, shape=split.Shape())
    return displaced(part, center, depth)


def blend(part, other, r, operation):
    """Round only the seam made by the Boolean, leaving pre-existing edges alone."""
    geo.positive(r)
    maker = {"add": BRepAlgoAPI_Fuse, "cut": BRepAlgoAPI_Cut, "intersect": BRepAlgoAPI_Common}[
        operation
    ]
    result = maker(part.shape, other.shape)
    if not result.IsDone() or not len(result.SectionEdges()):
        raise ValueError("A rolling fillet requires intersecting boundaries")
    rounded = BRepFilletAPI_MakeFillet(result.Shape())
    for edge in result.SectionEdges():
        rounded.Add(r, topology.Edge(edge))
    rounded.Build()
    if not rounded.IsDone():
        raise ValueError("Fillet does not fit the intersection")
    return replace(part, shape=rounded.Shape())


def nurbs(points, degree=3, segs=32, weights=None):
    """Clamped uniform rational B-spline with homogeneous control points."""
    controls = np.array([geo.vector(p) for p in points])
    n = len(controls)
    if not 1 <= degree < n or not 1 <= segs <= 1024:
        raise ValueError("Invalid spline order or subdivision count")
    w = np.ones(n) if weights is None else np.asarray(weights, float)
    if w.shape != (n,) or np.any(w <= 0) or not np.isfinite(w).all():
        raise ValueError("Each control point needs a positive weight")
    knots = np.r_[np.zeros(degree), np.linspace(0, 1, n - degree + 1), np.ones(degree)]
    values = np.column_stack((controls * w[:, None], w))
    curve = BSpline(knots, values, degree)(np.linspace(0, 1, segs + 1))
    return (curve[:, :3] / curve[:, 3:]).tolist()


def frames(points):
    """Parallel transport a perpendicular frame, including through an inflection."""
    delta = np.diff(points, axis=0)
    lengths = np.linalg.norm(delta, axis=1)
    if not len(lengths) or np.any(lengths < 1e-8):
        raise ValueError("The rail needs two or more distinct consecutive points")
    tangent = delta / lengths[:, None]
    directions = np.vstack([tangent[0], tangent[1:] + tangent[:-1], tangent[-1]])
    mag = np.linalg.norm(directions, axis=1)
    if np.any(mag < 1e-8):
        raise ValueError("The rail reverses direction at a point")
    directions /= mag[:, None]
    axis = directions[0]
    u = np.eye(3)[np.argmin(abs(axis))]
    u -= u.dot(axis) * axis
    u /= np.linalg.norm(u)
    basis = []
    for nxt in directions:
        cross = np.cross(axis, nxt)
        denom = 1 + axis.dot(nxt)
        if denom < 1e-9:
            raise ValueError("Add rail samples around this bend")
        u = u + np.cross(cross, u) + np.cross(cross, np.cross(cross, u)) / denom
        v = np.cross(nxt, u)
        basis.append([u, v])
        axis = nxt
    return np.r_[0, np.cumsum(lengths)] / lengths.sum(), np.array(basis)


def sweep(profile2d, path3d, scale_end=1, twist=0):
    geo.positive(scale_end)
    p = profile2d if isinstance(profile2d, Polygon) else Polygon(profile2d)
    if p.is_empty or not p.is_valid:
        raise ValueError("Expected one valid polygonal profile")
    path = np.stack([geo.vector(x) for x in path3d])
    steps, basis = frames(path)
    angle = steps * radians(twist)
    c, s = np.cos(angle), np.sin(angle)
    rotation = np.stack([c, s, -s, c], axis=1).reshape(-1, 2, 2)
    basis = (rotation @ basis) * (1 + (scale_end - 1) * steps[:, None, None])

    def shell(ring):
        builder = BRepOffsetAPI_ThruSections(True, True, 1e-6)
        builder.CheckCompatibility(False)
        profile = np.asarray(ring.coords)[:-1]
        for pos, frame in zip(path, basis):
            builder.AddWire(geo.wire3(pos + profile @ frame))
        builder.Build()
        if not builder.IsDone():
            raise ValueError("Rail does not produce a valid solid")
        return geo.Part(builder.Shape())

    rod = shell(p.exterior)
    for hole in p.interiors:
        rod = rod.boolean(shell(hole), "cut")
    return rod


def subdivide(part, levels=1, crease=False):
    if type(levels) is not int or not 1 <= levels <= 4:
        raise ValueError("Choose between one and four subdivisions")
    mesh = part.mesh
    if len(mesh.faces) * 4**levels > 30000:
        raise ValueError("Too many faces to sew. Reduce subdivision levels")
    for _ in range(levels):
        mesh = mesh.subdivide() if crease else mesh.subdivide_loop()
    return replace(part, shape=geo.from_mesh(mesh).shape)


def deform(part, kind, axis="z", angle=0, factor=1, subdivs=0, corners=None, path=None):
    mesh = part.mesh.copy()
    if type(subdivs) is not int or not 0 <= subdivs <= 5 or len(mesh.faces) * 4**subdivs > 30000:
        raise ValueError("Reduce the deformation subdivision count")
    for _ in range(subdivs):
        mesh = mesh.subdivide()
    points = np.asarray(mesh.vertices)
    if kind == "lattice":
        if not corners or len(corners) != 8:
            raise ValueError("The lattice needs eight corners")
        weights = (points - part.bbox[0]) / (part.bbox[1] - part.bbox[0])
        changed = np.zeros_like(points)
        for i, corner in enumerate(corners):
            bits = (i >> np.arange(3)) & 1
            changed += np.where(bits, weights, 1 - weights).prod(1)[:, None] * geo.vector(corner)
        mesh.vertices = changed
    elif axis in ("x", "y", "z"):
        i = "xyz".index(axis)
        a, b = (i + 1) % 3, (i + 2) % 3
        local = points - part.bbox.mean(0)
        length = part.bbox[1, i] - part.bbox[0, i]
        t = local[:, i] / length + 0.5
        u, v = local[:, a].copy(), local[:, b].copy()
        if kind == "twist":
            phi = radians(angle) * t
            local[:, a] = np.cos(phi) * u - np.sin(phi) * v
            local[:, b] = np.sin(phi) * u + np.cos(phi) * v
        elif kind == "bend":
            if not angle or abs(angle) >= 360:
                raise ValueError("Choose a nonzero bend below a full turn")
            radius = length / radians(angle)
            if abs(radius) <= abs(u).max():
                raise ValueError("Bend folds the section onto itself")
            phi = radians(angle) * t
            local[:, a] = radius - (radius - u) * np.cos(phi)
            local[:, i] = (radius - u) * np.sin(phi) - length * 0.5
        elif kind == "taper":
            geo.positive(factor)
            local[:, [a, b]] *= (1 + t * (factor - 1))[:, None]
        elif kind == "curve":
            spine = np.array([geo.vector(p) for p in path])
            steps, basis = frames(spine)
            hi = np.searchsorted(steps, t).clip(1, len(steps) - 1)
            alpha = ((t - steps[hi - 1]) / (steps[hi] - steps[hi - 1]))[:, None]

            def warped(index):
                return spine[index] + u[:, None] * basis[index, 0] + v[:, None] * basis[index, 1]

            local = warped(hi - 1) * (1 - alpha) + warped(hi) * alpha - part.bbox.mean(0)
        else:
            raise ValueError("Unknown deformation")
        mesh.vertices = local + part.bbox.mean(0)
    else:
        raise ValueError("Expected x, y or z")
    return replace(part, shape=geo.from_mesh(mesh).shape)
