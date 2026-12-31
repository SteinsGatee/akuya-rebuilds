"""Small, non-executable modelling language. Only listed operations can run."""

import ast
import math
import operator
import re
from dataclasses import replace
from math import cos, pi, radians, sin
from pathlib import Path

import numpy as np
import trimesh
from shapely import LineString, Point, Polygon, affinity
from shapely.geometry import box as rect

import brep as geo
import modifiers
from brep import Part, vector

UNITS = {"um": 0.001, "mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4, "ft": 304.8}
BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
COMPARE = {
    ast.Lt: operator.lt,
    ast.Gt: operator.gt,
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.LtE: operator.le,
    ast.GtE: operator.ge,
}
SYMBOLS = "x y z top_rim bottom_rim all vertical horizontal center min max round miter base origin top bottom front back left right sides".split()
SYMBOLS = {**{k: k for k in SYMBOLS}, "pi": pi, "true": True, "false": False}


def rectangle(w, h, at=(0, 0), r=0, segs=32):
    geo.positive(w, h)
    if not 0 <= r < min(w, h) * 0.5:
        raise ValueError("Corner radius too large")
    x, y = at
    sketch = rect(x - w / 2 + r, y - h / 2 + r, x + w / 2 - r, y + h / 2 - r)
    return sketch.buffer(r, quad_segs=max(int(segs) // 4, 1)) if r else sketch


def disk(r, at=(0, 0), segs=64):
    geo.positive(r)
    return Point(at).buffer(r, quad_segs=max(int(segs) // 4, 1))


def slot(length, width, at=(0, 0), segs=32):
    geo.positive(width)
    if width > length:
        raise ValueError("Slot length must cover width")
    x, y = at
    half = (length - width) / 2
    return LineString([(x - half, y), (x + half, y)]).buffer(
        width / 2, quad_segs=max(int(segs) // 4, 1)
    )


def regular(n, r, at=(0, 0), rot=0):
    if not 3 <= n <= 2048:
        raise ValueError("Polygon needs 3..2048 sides")
    return Polygon(
        [
            (
                at[0] + cos(i * 2 * pi / n + radians(rot)) * r,
                at[1] + sin(i * 2 * pi / n + radians(rot)) * r,
            )
            for i in range(n)
        ]
    )


def extruded(profile, z0, z1, holes=()):
    return geo.extrude(
        profile
        if hasattr(profile, "exterior") or hasattr(profile, "geoms")
        else Polygon(profile, holes),
        z0,
        z1,
    )


def bearing(ro, ri, h):
    if ri >= ro:
        raise ValueError("Inner radius must be smaller than outer radius")
    return geo.cylinder(ro, h).boolean(geo.cylinder(ri, 2 * h), "cut")


def arc_tube(rx, rz, start=-90, end=90, r=0.08, center=(0, 0, 0), segs=16):
    angles = np.linspace(radians(start), radians(end), segs + 1)
    return geo.tube([vector(center) + [rx * cos(a), 0, rz * sin(a)] for a in angles], r)


def thread(r0, r1, pitch, turns):
    geo.positive(r0, r1, pitch, turns)
    if r1 <= r0:
        raise ValueError("Thread outer radius must exceed inner radius")
    # Triangular crest swept along a helix. Input and output ends are capped.
    builder = geo.BRepOffsetAPI_ThruSections(True, True, 1e-6)
    for phase in np.linspace(0, turns, math.ceil(turns * 24) + 1):
        a = phase * 2 * pi
        points = [
            (r * cos(a), r * sin(a), pitch * (phase + offset))
            for r, offset in ((r0, -0.37), (r1, 0), (r0, 0.37))
        ]
        builder.AddWire(geo.wire3(points))
    builder.Build()
    return Part(builder.Shape())


def bezier(points, segs=24):
    p = np.asarray(points, dtype=float)
    n = len(points) - 1
    return [
        sum((math.comb(n, i) * t**i * (1 - t) ** (n - i)) * a for i, a in enumerate(p)).tolist()
        for t in np.linspace(0, 1, segs + 1)
    ]


def facets(points, faces):
    indexes = [(face[0], face[i], face[i + 1]) for face in faces for i in range(1, len(face) - 1)]
    mesh = trimesh.Trimesh(points, indexes)
    mesh.fix_normals(multibody=True)
    return geo.from_mesh(mesh)


def tint(
    part, name="custom", color=None, metallic=0, roughness=0.5, alpha=None, emissive=(0, 0, 0)
):
    rgba = list(part.color if color is None else color)
    if len(rgba) == 3:
        rgba.append(1.0)
    if alpha is not None:
        rgba[-1] = alpha
    if len(rgba) != 4 or not all(0 <= v <= 1 for v in (*rgba, metallic, roughness, *emissive)):
        raise ValueError("Expected colour and material values in [0,1]")
    return replace(
        part,
        color=tuple(rgba),
        material=str(name),
        metal=metallic,
        rough=roughness,
        emissive=tuple(emissive),
    )


def repeated(part, n, step):
    if not 1 <= n <= 256:
        raise ValueError("Expected 1..256 copies")
    return geo.combine(part.move(vector(step) * i) for i in range(n))


def radial(part, n, r=0, axis="z"):
    if not 1 <= n <= 256:
        raise ValueError("Expected 1..256 copies")
    direction = (0, r, 0) if axis == "x" else (r, 0, 0)
    part = part.move(direction)
    return geo.combine(part.rotate(axis, 360 * i / n) for i in range(n))


def align(part, axis, side, val=0):
    index = "xyz".index(axis)
    low, high = part.bbox[:, index]
    offset = val - {"min": low, "max": high, "center": 0.5 * (low + high)}[side]
    return part.move(geo.axis(axis) * offset)


def csg(part, b, operation, at=None):
    if at is None:
        return part.boolean(b, operation)
    offsets = [at] if isinstance(at[0], (int, float)) else at
    return part.boolean(geo.combine(b.move(p) for p in offsets), operation)


def section_loops(part, z):
    contours = part.mesh.section(plane_origin=(0, 0, z), plane_normal=(0, 0, 1))
    return len(contours.discrete) if contours is not None else 0


def motion_clear(moving, obstacle, steps, tol, placement):
    if not 1 <= steps <= 256:
        raise ValueError("Choose 1..256 motion steps")
    return all(
        geo.distance(placement(moving, float(t)), obstacle) > tol
        for t in np.linspace(0, 1, steps + 1)
    )


OPS = {
    "rect2d": rectangle,
    "circle2d": disk,
    "slot2d": slot,
    "regpoly2d": regular,
    "ellipse2d": lambda rx, ry, at=(0, 0), segs=64: affinity.scale(disk(1, at, segs), rx, ry),
    "offset2d": lambda a, d, join="miter": a.buffer(d, join_style={"miter": 2, "round": 1}[join]),
    "fillet2d": lambda a, r: a.buffer(-r).buffer(r),
    "chamfer2d": lambda a, d: a.buffer(-d).buffer(d, join_style=3),
    "union2d": lambda a, b: a.union(b),
    "cut2d": lambda a, b: a.difference(b),
    "intersect2d": lambda a, b: a.intersection(b),
    "extrude2d": extruded,
    "extrude": modifiers.extrude,
    "inset": modifiers.inset,
    "nurbs": modifiers.nurbs,
    "sweep": modifiers.sweep,
    "subsurf": modifiers.subdivide,
    "deform": modifiers.deform,
    "smooth_add": lambda a, b, r: modifiers.blend(a, b, r, "add"),
    "smooth_cut": lambda a, b, r: modifiers.blend(a, b, r, "cut"),
    "smooth_intersect": lambda a, b, r: modifiers.blend(a, b, r, "intersect"),
    "box": geo.box,
    "cyl": geo.cylinder,
    "cone": geo.cone,
    "sphere": geo.ball,
    "torus": geo.torus,
    "pipe": bearing,
    "revolve": geo.revolve,
    "loft": geo.loft,
    "gear": geo.gear,
    "icosphere": lambda r, subdiv=1: geo.from_mesh(
        trimesh.creation.icosphere(subdivisions=subdiv, radius=r)
    ),
    "thread": thread,
    "tube": geo.tube,
    "arc_tube": arc_tube,
    "bezier": bezier,
    "facets": facets,
    "add": lambda a, b, at=None: csg(a, b, "add", at),
    "cut": lambda a, b, at=None: csg(a, b, "cut", at),
    "intersect": lambda a, b, at=None: csg(a, b, "intersect", at),
    "move": lambda p, *args: p.move(args[0] if len(args) == 1 else args),
    "rot": lambda p, rx=0, ry=0, rz=0: p.rotate("x", rx).rotate("y", ry).rotate("z", rz),
    "scale": lambda p, sx, sy=None, sz=None: p.scale(
        [sx, sx if sy is None else sy, sx if sz is None else sz]
    ),
    "mirror": Part.mirror,
    "align": align,
    "align_z0": lambda p, z=0: align(p, "z", "min", z),
    "on": lambda p, base, gap=0: align(p, "z", "min", base.bbox[1, 2] + gap),
    "array": repeated,
    "pattern_linear": repeated,
    "radial": radial,
    "pattern_radial": radial,
    "bevel": lambda p, edges, w, segs=1: p.round_edges(edges, w, bevel=segs == 1),
    "fillet": Part.round_edges,
    "shell": Part.shell,
    "mat": tint,
    "color": lambda p, *channels: tint(p, color=channels),
    "pivot": lambda p, mode: replace(p, pivot=mode),
    "clearance": geo.distance,
    "volume": lambda p: p.volume,
    "area": lambda p: geo.integral(p.shape, True),
    "size": lambda p: (p.bbox[1] - p.bbox[0]).tolist(),
    "section_loops": section_loops,
    "grounded": lambda p, z=0, tol=1e-4: abs(p.bbox[0, 2] - z) <= tol,
    "connected": lambda ps, tol=1e-4: connected(ps, tol),
    "swing_clear": lambda a, b, origin, axis, deg, steps=24, tol=0: motion_clear(
        a, b, steps, tol, lambda p, t: p.rotate(axis, t * deg, origin)
    ),
    "slide_clear": lambda a, b, dir, dist, steps=24, tol=0: motion_clear(
        a, b, steps, tol, lambda p, t: p.move(vector(dir) * dist * t)
    ),
    "len": len,
    "range": lambda *args: (
        list(range(*args))
        if len(range(*args)) <= 1024
        else (_ for _ in ()).throw(ValueError("Range is too long"))
    ),
    "abs": abs,
    "min": min,
    "max": max,
    "sum": sum,
    "clamp": lambda x, a, b: min(b, max(a, x)),
    "round": lambda x: math.copysign(math.floor(abs(x) + 0.5), x),
    "deg": math.degrees,
    "rad": math.radians,
    **{
        n: getattr(math, n)
        for n in (
            "sin",
            "cos",
            "tan",
            "asin",
            "acos",
            "atan",
            "atan2",
            "sqrt",
            "floor",
            "ceil",
            "pow",
        )
    },
}


def connected(parts, tolerance):
    if not parts:
        return False
    seen = {0}
    grew = True
    while grew:
        old = len(seen)
        for i, a in enumerate(parts):
            if i not in seen and any(geo.distance(a, parts[j]) <= tolerance for j in seen):
                seen.add(i)
        grew = len(seen) > old
    return len(seen) == len(parts)


def preprocess(code):
    # Fold continued pipes before parsing, preserving '#' in quoted strings.
    import io
    import tokenize

    # A trailing inline comment must not swallow the next pipe.
    source = tokenize.generate_tokens(io.StringIO(code).readline)
    code = tokenize.untokenize(t for t in source if t.type != tokenize.COMMENT)
    out = []
    for line in code.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("|") and out:
            out[-1] += " " + line
        else:
            out.append(line)
    body = "\n".join(out)
    body = re.sub(r"\bdel\s*\(", "drop(", body)
    return re.sub(r"(?m)^def (\w+)\((.*?)\)\s*=\s*(.+)$", r"def \1(\2):\n    return \3", body)


class Scene:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.unit = "m"
        self.values = {}
        self.macros = {}
        self.history = []
        self.current = None
        self.snapshots = {}

    def path(self, file):
        target = (self.root / file).resolve()
        if not target.is_relative_to(self.root):
            raise ValueError("File outside project root")
        return target

    def state(self):
        return self.unit, self.values.copy(), self.macros.copy(), self.current

    def restore(self, state):
        self.unit, self.values, self.macros, self.current = state
        self.values = self.values.copy()
        self.macros = self.macros.copy()

    def parts(self, all_parts=False, name=None):
        if name is not None:
            selection = {name: self.values[name]}
        elif all_parts:
            selection = {
                k: v
                for k, v in self.values.items()
                if isinstance(v, Part) and not k.startswith("_")
            }
        elif self.current:
            selection = {self.current: self.values[self.current]}
        else:
            selection = {}
        if not selection or any(not isinstance(v, Part) for v in selection.values()):
            raise ValueError("No part selected")
        return selection

    def undo(self):
        if not self.history:
            raise ValueError("Nothing to undo")
        self.restore(self.history.pop())

    def _call(self, name, args, kwargs):
        if name in self.macros:
            sig, defaults, body = self.macros[name]
            if len(args) > len(sig) or set(kwargs) - set(sig):
                raise ValueError("Bad macro arguments")
            local = {**defaults, **dict(zip(sig, args)), **kwargs}
            if set(local) != set(sig):
                raise ValueError(f"Missing argument for {name}")
            before = self.values
            self.values = {**before, **local}
            try:
                return self._expr(body)
            finally:
                self.values = before
        if name == "units":
            if len(args) != 1 or args[0] not in UNITS:
                raise ValueError("Expected um, mm, cm, m, in or ft")
            self.unit = args[0]
            return None
        if name == "drop":
            del self.values[args[0]]
            if self.current == args[0]:
                self.current = next(
                    (k for k in reversed(self.values) if isinstance(self.values[k], Part)), None
                )
            return None
        if name == "load":
            from interchange import load

            parts = load(self.path(args[0]))
            return geo.combine(p.scale([1 / UNITS[self.unit]] * 3) for p in parts.values())
        if name not in OPS:
            raise ValueError(f"Unknown operator {name}")
        primitive = name in {
            "box",
            "sphere",
            "cyl",
            "cone",
            "torus",
            "pipe",
            "gear",
            "icosphere",
            "tube",
            "revolve",
            "loft",
            "facets",
            "thread",
        }
        center = kwargs.pop("at", None) if primitive else None
        z0 = kwargs.pop("z0", None) if primitive else None
        direction = kwargs.pop("axis", "z") if name in {"cyl", "pipe", "cone"} else "z"
        if primitive and name != "icosphere":
            segs = kwargs.pop("segs", None)
            if segs is not None and not 3 <= segs <= 512:
                raise ValueError("Invalid segmentation")
            if name == "cyl" and segs is not None and segs < 32:
                radius, height = args
                part = geo.extrude(regular(segs, radius), -height / 2, height / 2)
            else:
                part = OPS[name](*args, **kwargs)
        else:
            part = OPS[name](*args, **kwargs)
        if direction in ("x", "y"):
            part = part.rotate("y", 90) if direction == "x" else part.rotate("x", -90)
        elif direction != "z":
            raise ValueError("Unknown axis")
        if center is not None:
            part = part.move(center)
        if z0 is not None:
            part = align(part, "z", "min", z0)
        return part

    def _expr(self, node, previous=None):
        if isinstance(node, ast.Constant) and isinstance(node.value, (str, int, float, bool)):
            return node.value
        if isinstance(node, ast.Name):
            if node.id in self.values:
                return self.values[node.id]
            if node.id in SYMBOLS:
                return SYMBOLS[node.id]
            if previous is not None:
                return self._call(node.id, [previous], {})
            raise ValueError("Unknown name " + node.id)
        if isinstance(node, (ast.Tuple, ast.List)):
            return [self._expr(x) for x in node.elts]
        if isinstance(node, ast.BinOp):
            a = self._expr(node.left)
            if isinstance(node.op, ast.BitOr):
                return self._expr(node.right, a)
            b = self._expr(node.right)
            if isinstance(node.op, ast.Add) and (isinstance(a, str) or isinstance(b, str)):
                return str(a) + str(b)
            if type(node.op) not in BINARY:
                raise ValueError("Unsupported expression")
            if isinstance(node.op, ast.Pow) and abs(b) > 64:
                raise ValueError("Exponent too large")
            return BINARY[type(node.op)](a, b)
        if isinstance(node, ast.UnaryOp):
            if isinstance(node.op, ast.USub):
                return -self._expr(node.operand)
            if isinstance(node.op, ast.UAdd):
                return self._expr(node.operand)
            if isinstance(node.op, ast.Not):
                return not self._expr(node.operand)
        if isinstance(node, ast.Compare):
            a = self._expr(node.left)
            for op, rhs in zip(node.ops, node.comparators):
                b = self._expr(rhs)
                if not COMPARE[type(op)](a, b):
                    return False
                a = b
            return True
        if isinstance(node, ast.Subscript):
            return self._expr(node.value)[self._expr(node.slice)]
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            args = [self._expr(a) for a in node.args]
            if previous is not None:
                args.insert(0, previous)
            return self._call(
                node.func.id, args, {k.arg: self._expr(k.value) for k in node.keywords}
            )
        if isinstance(node, ast.ListComp) and len(node.generators) == 1:
            gen = node.generators[0]
            targets = [gen.target] if isinstance(gen.target, ast.Name) else gen.target.elts
            old = self.values
            result = []
            try:
                for item in self._expr(gen.iter):
                    items = [item] if isinstance(gen.target, ast.Name) else item
                    self.values = {**old, **{t.id: v for t, v in zip(targets, items, strict=True)}}
                    if all(self._expr(cond) for cond in gen.ifs):
                        result.append(self._expr(node.elt))
            finally:
                self.values = old
            return result
        raise ValueError("Expression is not part of the modelling language")

    def run(self, code):
        before = self.state()
        replies = []
        try:
            for statement in ast.parse(preprocess(code)).body:
                if (
                    isinstance(statement, ast.FunctionDef)
                    and len(statement.body) == 1
                    and isinstance(statement.body[0], ast.Return)
                ):
                    params = [n.arg for n in statement.args.args]
                    default = [self._expr(v) for v in statement.args.defaults]
                    self.macros[statement.name] = (
                        params,
                        dict(zip(params[len(params) - len(default) :], default)),
                        statement.body[0].value,
                    )
                elif (
                    isinstance(statement, ast.Assign)
                    and len(statement.targets) == 1
                    and isinstance(statement.targets[0], ast.Name)
                ):
                    name = statement.targets[0].id
                    value = self._expr(statement.value)
                    self.values[name] = value
                    if isinstance(value, Part):
                        self.current = name
                elif isinstance(statement, ast.Assert):
                    if not self._expr(statement.test):
                        raise ValueError(
                            self._expr(statement.msg) if statement.msg else "Part contract failed"
                        )
                elif isinstance(statement, ast.Expr):
                    value = self._expr(statement.value)
                    if isinstance(value, Part):
                        self.values["result"] = value
                        self.current = "result"
                    elif value is not None:
                        replies.append(value.item() if isinstance(value, np.generic) else value)
                else:
                    raise ValueError("Only assignments, modelling calls and checks are allowed")
        except Exception:
            self.restore(before)
            raise
        self.history.append(before)
        return replies
