"""CAD interchange. Distances are millimetres, except glTF's metre/Y-up frame."""

import contextlib
import html
import json
import math
import os
import re
import shutil
import struct
import subprocess
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo

import numpy as np
import trimesh
from nanocct.BRep import BRep_Builder
from nanocct.IFSelect import IFSelect_ReturnStatus
from nanocct.STEPControl import (
    STEPControl_Reader,
    STEPControl_StepModelType,
    STEPControl_Writer,
)
from nanocct.TopoDS import TopoDS_Compound
from shapely import Polygon

from brep import Part, distance, extrude, from_mesh, integral

BASE = Path(__file__).resolve().parent
Y_UP = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]], float)
FORMATS = (
    "stl obj ply off glb gltf 3mf dae amf x3d wrl usda usdz vox step stp svg dxf png fbx blend".split()
)


@dataclass
class Imported:
    mesh: trimesh.Trimesh
    color: tuple = (0.26, 0.59, 0.73, 1.0)
    metal: float = 0.12
    rough: float = 0.52
    material: str = "imported"
    pivot: object = "origin"
    emissive: tuple = (0.0, 0.0, 0.0)

    @property
    def volume(self):
        return float(self.mesh.volume)

    @property
    def bbox(self):
        return self.mesh.bounds

    @cached_property
    def shape(self):
        return from_mesh(self.mesh).shape

    def scale(self, xyz):
        return from_mesh(self.mesh).scale(xyz)


def stats(part):
    m = part.mesh
    verts = np.asarray(m.vertices)
    if not np.isfinite(verts).all():
        raise ValueError("Non-finite vertices")
    counts = np.bincount(m.edges_unique_inverse)
    pieces = m.body_count
    return {
        "size": np.ptp(part.bbox, axis=0).round(7).tolist(),
        "bounds": part.bbox.round(7).tolist(),
        "volume": round(part.volume, 8),
        "surface": round(integral(part.shape, True) if isinstance(part, Part) else float(m.area), 7),
        "triangles": len(m.faces),
        "vertices": len(verts),
        "bodies": int(pieces),
        "boundary_edges": int((counts == 1).sum()),
        "non_manifold_edges": int((counts > 2).sum()),
        "degenerate_faces": int((m.area_faces < 1e-12).sum()),
        "consistent_winding": bool(m.is_winding_consistent),
        "watertight": bool(m.is_watertight),
        "genus": int(pieces - m.euler_number // 2) if m.is_watertight else None,
    }


def audit(parts, wall=0.8, gap=0.1):
    warnings = []
    for name, p in parts.items():
        info = stats(p)
        if not info["watertight"] or not info["consistent_winding"] or info["degenerate_faces"]:
            warnings.append({"part": name, "problem": "invalid triangle topology"})
        if min(info["size"]) < wall:
            warnings.append(
                {"part": name, "problem": "thin bounding dimension", "mm": min(info["size"])}
            )
    names = list(parts)
    for i, k in enumerate(names):
        for other in names[:i]:
            a, b = parts[k], parts[other]
            overlap = np.minimum(a.bbox[1], b.bbox[1]) - np.maximum(a.bbox[0], b.bbox[0])
            if overlap.min() < -gap:
                continue
            d = distance(a, b)
            if 1e-6 < d < gap:
                warnings.append({"parts": [k, other], "problem": "small gap", "mm": d})
            elif d <= 1e-6 and overlap.min() > 1e-6:
                from nanocct.BRepAlgoAPI import BRepAlgoAPI_Common

                inter = BRepAlgoAPI_Common(a.shape, b.shape).Shape()
                if not inter.IsNull() and (vol := integral(inter)) > 1e-8:
                    warnings.append({"parts": [k, other], "problem": "overlap", "mm3": vol})
    return warnings


def scene(parts, metres=False):
    out = trimesh.Scene()
    for name, p in parts.items():
        m = p.mesh.copy()
        m.visual = trimesh.visual.TextureVisuals(
            material=trimesh.visual.material.PBRMaterial(
                name=p.material,
                baseColorFactor=np.round(np.array(p.color) * 255).astype("uint8"),
                metallicFactor=p.metal,
                roughnessFactor=p.rough,
                emissiveFactor=p.emissive,
                alphaMode="BLEND" if p.color[3] < 1 else "OPAQUE",
            )
        )
        offset = np.zeros(3)
        if p.pivot == "center":
            offset = p.bbox.mean(0)
        elif p.pivot == "base":
            offset = np.r_[p.bbox.mean(0)[:2], p.bbox[0, 2]]
        elif not isinstance(p.pivot, str):
            offset = np.asarray(p.pivot, float)
        m.apply_translation(-offset)
        xf = np.eye(4)
        xf[:3, 3] = offset
        if metres:
            m.apply_scale(0.001)
            xf[:3, 3] *= 0.001
            xf = Y_UP @ xf
        out.add_geometry(m, node_name=name, geom_name=name, transform=xf)
    return out


def compound(parts):
    if len(parts) == 1:
        return next(iter(parts.values())).shape
    builder = BRep_Builder()
    root = TopoDS_Compound()
    builder.MakeCompound(root)
    for part in parts.values():
        builder.Add(root, part.shape)
    return root


@contextlib.contextmanager
def _cad_output():
    # Some versions of OCCT print STEP translation statistics to fd 1.
    # Keep the JSON-RPC response stream independent of those messages.
    fd = os.dup(1)
    try:
        os.dup2(2, 1)
        yield
    finally:
        os.dup2(fd, 1)
        os.close(fd)


def step_write(parts, path):
    with _cad_output():
        transfer = STEPControl_Writer()
        if (
            transfer.Transfer(compound(parts), STEPControl_StepModelType.STEPControl_AsIs)
            != IFSelect_ReturnStatus.IFSelect_RetDone
        ):
            raise ValueError("STEP transfer failed")
        if transfer.Write(str(path)) != IFSelect_ReturnStatus.IFSelect_RetDone:
            raise ValueError("STEP write failed")


def step_read(path):
    with _cad_output():
        reader = STEPControl_Reader()
        if (
            reader.ReadFile(str(path)) != IFSelect_ReturnStatus.IFSelect_RetDone
            or not reader.TransferRoots()
        ):
            raise ValueError("Invalid STEP file")
        return Part(reader.OneShape())


def render(parts, eye=(0.76, -1.15, 1.06)):
    xyz = []
    faces = []
    colors = []
    for p in parts.values():
        m = p.mesh
        faces.extend((m.faces + len(xyz)).tolist())
        xyz.extend(m.vertices.tolist())
        colors.extend([[round(255 * c) for c in p.color[:3]]] * len(m.faces))
    packet = json.dumps(
        dict(points=xyz, faces=faces, colors=colors, eye=eye), separators=(",", ":")
    ).encode()
    binary = Path(os.environ.get("CUTPLANE_BIN", BASE / "target/debug/cutplane"))
    if not binary.exists():
        raise ValueError("Run cargo build --locked before rendering")
    return subprocess.check_output([str(binary), "raster"], input=packet)


def polylines(m, z):
    section = m.section(plane_origin=(0, 0, z), plane_normal=(0, 0, 1))
    if section is None:
        return []
    return [a[:, :2] for a in section.discrete]


def drawing(parts, cut=None):
    mesh = trimesh.util.concatenate([p.mesh for p in parts.values()])
    low, high = mesh.bounds
    dx, dy, dz = high - low
    scale = min(730 / max(dx, 0.001), 370 / max(dy, 0.001), 150 / max(dz, 0.001))
    svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 790" width="960" height="790">',
        '<rect width="960" height="790" fill="#faf9f4"/>',
        '<g font-family="monospace" font-size="16" fill="#163b44">',
        '<text x="42" y="44" font-weight="bold">CUTPLANE  /  '
        + html.escape(" + ".join(parts.keys())[:65])
        + "</text>",
        '<text x="915" y="44" text-anchor="end">mm</text>',
        '<path stroke="#163b44" d="M42 61H918"/></g>',
    ]

    def draw(points, mid):
        xy = np.column_stack(
            [
                480 + (points[:, 0] - (high[0] + low[0]) * 0.5) * scale,
                mid[0] - (points[:, 1] - mid[1]) * scale,
            ]
        )
        return "M" + "L".join(f"{x:.3f},{y:.3f}" for x, y in xy)

    for plane, cy, dimension, title in [
        (1, 294, dy, "PLAN" if cut is None else f"CUT Z={cut:g}"),
        (2, 645, dz, "FRONT"),
    ]:
        mid = (cy, (low[plane] + high[plane]) * 0.5)
        svg.append(
            f'<text font-family="monospace" font-size="14" x="42" y="{cy - 6:.2f}" fill="#43707a">{title}</text>'
        )
        edges = []
        if plane == 1 and cut is not None:
            edges = polylines(mesh, cut)
            if not edges:
                raise ValueError("Section does not intersect any geometry")
        else:
            # Draw silhouettes and creases. Full curves come from tessellation.
            for p in parts.values():
                m = p.mesh
                adj = m.face_adjacency
                axis = 2 if plane == 1 else 1
                n = m.face_normals[:, axis] * (1 if plane == 1 else -1)
                visible = n[adj] > 0.0001
                mask = (visible[:, 0] != visible[:, 1]) | (
                    (m.face_adjacency_angles > 0.22) & visible.any(axis=1)
                )
                edges.extend(m.vertices[m.face_adjacency_edges[mask]][:, :, [0, plane]])
        svg.append(
            '<path stroke="#153946" fill="none" stroke-width="1.45" stroke-linejoin="round" d="'
            + "".join(draw(edge, mid) for edge in edges)
            + '"/>'
        )
        x = 480 + dx * scale * 0.5 + 34
        y = cy - dimension * scale * 0.5
        y2 = cy + dimension * scale * 0.5
        svg.append(
            f'<path fill="none" stroke="#b54a20" d="M{x} {y}V{y2} M{x - 7} {y}h14 M{x - 7} {y2}h14"/>'
        )
        svg.append(
            f'<text x="{x + 10}" y="{cy + 5}" fill="#973510" font-family="monospace" font-size="16">{dimension:.3f}</text>'
        )
    x1, x2 = 480 - dx * scale * 0.5, 480 + dx * scale * 0.5
    svg.extend(
        [
            f'<path stroke="#b54a20" fill="none" d="M{x1} 91H{x2} M{x1} 84v14 M{x2} 84v14"/>',
            f'<text x="480" y="84" text-anchor="middle" fill="#973510" font-family="monospace" font-size="16">{dx:.3f}</text>',
            '<path stroke="#163b44" d="M42 525H918 M42 752H918"/>',
            '<text x="42" y="778" font-family="monospace" font-size="14" fill="#43707a">ORTHOGRAPHIC / DIMENSIONS IN MILLIMETRES</text></svg>',
        ]
    )
    return "".join(svg).encode()


def _amf(m):
    obj = ET.Element("amf", unit="millimeter")
    container = ET.SubElement(ET.SubElement(obj, "object", id="0"), "mesh")
    verts = ET.SubElement(container, "vertices")
    for v in m.vertices:
        coord = ET.SubElement(ET.SubElement(verts, "vertex"), "coordinates")
        for k, value in zip("xyz", v):
            ET.SubElement(coord, k).text = str(value)
    volume = ET.SubElement(container, "volume")
    for f in m.faces:
        tri = ET.SubElement(volume, "triangle")
        for k, v in enumerate(f, 1):
            ET.SubElement(tri, "v" + str(k)).text = str(v)
    return ET.tostring(obj, encoding="utf-8", xml_declaration=True)


def _textmesh(m, kind):
    # Coordinates in mm. USD explicitly declares its up axis and unit scale.
    xyz = [", ".join(f"{v:.9g}" for v in pt) for pt in m.vertices]
    idx = [", ".join(str(i) for i in face) for face in m.faces]
    if kind == "usda":
        return (
            '#usda 1.0\n(\n    upAxis = "Z"\n    metersPerUnit = 0.001\n    defaultPrim = "Part"\n)\n'
            'def Mesh "Part" {\n    point3f[] points = [(' + "), (".join(xyz) + ")]\n"
            "    int[] faceVertexCounts = [" + ", ".join(["3"] * len(idx)) + "]\n"
            "    int[] faceVertexIndices = ["
            + ", ".join(idx)
            + ']\n    uniform token subdivisionScheme = "none"\n}\n'
        ).encode()
    if kind == "wrl":
        return (
            "#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ "
            + ", ".join(p.replace(",", "") for p in xyz)
            + " ] } coordIndex [ "
            + ", -1, ".join(idx)
            + ", -1 ] } }"
        ).encode()
    return (
        '<?xml version="1.0" encoding="UTF-8"?><X3D profile="Interchange" version="3.3"><Scene><Shape>'
        '<IndexedTriangleSet index="'
        + " ".join(idx).replace(",", "")
        + '"><Coordinate point="'
        + " ".join(xyz).replace(",", "")
        + '"/></IndexedTriangleSet></Shape></Scene></X3D>'
    ).encode()


def _readtext(data, suffix):
    def values(text, width, dtype=float):
        return np.fromstring(re.sub(r"[(),]", " ", text), sep=" ", dtype=dtype).reshape(-1, width)

    if suffix == "amf":
        doc = ET.fromstring(data)
        points = [[float(p.findtext(k)) for k in "xyz"] for p in doc.findall(".//coordinates")]
        faces = [[int(f.findtext(k)) for k in ("v1", "v2", "v3")] for f in doc.findall(".//triangle")]
    elif suffix == "x3d":
        doc = ET.fromstring(data)
        points = values(doc.find(".//Coordinate").attrib["point"], 3)
        faces = values(doc.find(".//IndexedTriangleSet").attrib["index"], 3, int)
    elif suffix == "usda":
        points = values(re.search(r"\bpoints\s*=\s*\[([^]]+)", data)[1], 3)
        faces = values(re.search(r"faceVertexIndices\s*=\s*\[([^]]+)", data)[1], 3, int)
    else:
        points = values(re.search(r"\bpoint\s*\[([^]]+)", data)[1], 3)
        faces = values(re.search(r"coordIndex\s*\[([^]]+)", data)[1], 4, int)[:, :3]
    return trimesh.Trimesh(points, faces)


def voxels(mesh, res=48):
    if not 4 <= res <= 128:
        raise ValueError("Voxel resolution must be 4..128")
    grid = mesh.voxelized(float(max(mesh.extents)) / (res - 1)).fill()
    indexes = grid.sparse_indices

    def chunk(name, payload=b"", children=b""):
        return name + struct.pack("<II", len(payload), len(children)) + payload + children

    xyzi = np.column_stack((indexes, np.ones(len(indexes)))).astype("uint8")
    children = chunk(b"SIZE", struct.pack("<3i", *grid.shape)) + chunk(
        b"XYZI", struct.pack("<I", len(indexes)) + xyzi.tobytes()
    )
    return b"VOX " + struct.pack("<I", 150) + chunk(b"MAIN", children=children)


def read_vox(data):
    if not data.startswith(b"VOX "):
        raise ValueError("Not a VOX file")
    start = data.index(b"XYZI") + 12
    n = struct.unpack_from("<I", data, start)[0]
    cells = np.frombuffer(data, dtype="uint8", count=n * 4, offset=start + 4).reshape(-1, 4)[:, :3]
    return trimesh.voxel.ops.multibox(cells.astype(float), pitch=1, remove_internal_faces=True)


def _dxf_mesh(path, mesh, cut):
    import ezdxf

    d = ezdxf.new("R2010")
    space = d.modelspace()
    if cut is not None:
        for line in polylines(mesh, cut):
            space.add_lwpolyline(line, close=True)
    else:
        for t in mesh.triangles:
            space.add_3dface(t)
    d.saveas(path)


def _profile(loops, height):
    shapes = sorted([Polygon(pts) for pts in loops if len(pts) >= 3], key=lambda s: -s.area)
    if not shapes:
        raise ValueError("Expected a closed polygon outline")
    poly = shapes[0]
    for item in shapes[1:]:
        poly = poly.symmetric_difference(item)
    return extrude(poly, 0, height)


def _read_svg(path, height):
    from svg.path import parse_path

    loops = []
    for node in ET.parse(path).iter():
        kind = node.tag.split("}")[-1]
        attr = node.attrib
        if kind == "path":
            line = []
            for seg in parse_path(attr["d"]):
                op = type(seg).__name__
                if op == "Move":
                    line = [(seg.end.real, -seg.end.imag)]
                elif op == "Close":
                    loops.append(line)
                    line = []
                else:
                    for i in range(1, (count := 1 if op == "Line" else 20) + 1):
                        pt = seg.point(i / count)
                        line.append((pt.real, -pt.imag))
            if len(line) > 2 and np.allclose(line[0], line[-1]):
                loops.append(line)
        if kind == "polygon":
            loops.append(
                np.fromstring(attr["points"].replace(",", " "), sep=" ").reshape(-1, 2) * [1, -1]
            )
        if kind == "rect":
            x, y, w, h = [float(attr.get(name, 0)) for name in ("x", "y", "width", "height")]
            loops.append([(x, -y), (x + w, -y), (x + w, -y - h), (x, -y - h)])
        if kind in ("circle", "ellipse"):
            x = float(attr.get("cx", 0))
            y = -float(attr.get("cy", 0))
            rx = float(attr.get("r", attr.get("rx")))
            ry = float(attr.get("r", attr.get("ry")))
            loops.append(
                [(x + rx * math.cos(a), y + ry * math.sin(a)) for a in np.arange(64) * math.pi / 32]
            )
    return _profile(loops, height)


def blender(source, destination):
    exe = shutil.which("blender")
    if not exe:
        raise ValueError("FBX and BLEND import/export require Blender on PATH")
    subprocess.run(
        [
            exe,
            "--background",
            "--factory-startup",
            "--disable-autoexec",
            "--python-exit-code",
            "1",
            "--python",
            str(BASE / "blender_io.py"),
            "--",
            str(source.resolve()),
            str(destination.resolve()),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=120,
    )


def save(parts, path, section=None):
    path = Path(path)
    fmt = path.suffix[1:].lower()
    if fmt in ("fbx", "blend"):
        with TemporaryDirectory() as td:
            temp = Path(td) / "scene.glb"
            save(parts, temp)
            return blender(temp, path)
    if fmt in ("step", "stp"):
        return step_write(parts, path)
    if fmt == "png":
        data = render(parts)
    elif fmt == "svg":
        data = drawing(parts, section)
    elif fmt in ("glb", "gltf"):
        gltf = scene(parts, True)
        if fmt == "glb":
            data = trimesh.exchange.gltf.export_glb(gltf)
        else:
            files = trimesh.exchange.gltf.export_gltf(gltf, embed_buffers=True)
            data = next(v for k, v in files.items() if k.endswith(".gltf"))
    else:
        mesh = trimesh.util.concatenate([p.mesh for p in parts.values()])
        if fmt in ("usda", "x3d", "wrl"):
            data = _textmesh(mesh, fmt)
        elif fmt == "usdz":
            item = ZipInfo("part.usda")
            gap = 64 - (30 + len(item.filename)) % 64
            item.extra = struct.pack("<HH", 0x1986, gap - 4) + bytes(gap - 4)
            with ZipFile(path, "w") as z:
                z.writestr(item, _textmesh(mesh, "usda"))
            return
        elif fmt == "amf":
            data = _amf(mesh)
        elif fmt == "vox":
            data = voxels(mesh)
        elif fmt == "dxf":
            return _dxf_mesh(path, mesh, section)
        elif fmt == "3mf":
            data = scene(parts).export(file_type="3mf")
        elif fmt in ("obj", "ply", "stl", "off", "dae"):
            data = mesh.export(file_type=fmt)
        else:
            raise ValueError("Unsupported file type " + fmt)
    path.write_bytes(data.encode() if isinstance(data, str) else data)


def load(path, extrusion=1.0):
    path = Path(path)
    ext = path.suffix[1:].lower()
    if ext in ("fbx", "blend"):
        with TemporaryDirectory() as td:
            temp = Path(td) / "scene.glb"
            blender(path, temp)
            return load(temp)
    if ext in ("step", "stp"):
        return {path.stem: step_read(path)}
    if ext == "svg":
        return {path.stem: _read_svg(path, extrusion)}
    if ext == "dxf":
        import ezdxf

        space = ezdxf.readfile(path).modelspace()
        faces = [list(f.wcs_vertices())[:3] for f in space.query("3DFACE")]
        if not faces:
            loops = [list(line.get_points("xy")) for line in space.query("LWPOLYLINE") if line.closed]
            for c in space.query("CIRCLE"):
                loops.append([(p.x, p.y) for p in c.flattening(0.02)])
            return {path.stem: _profile(loops, extrusion)}
        triangles = np.asarray(faces, dtype=float).reshape(-1, 3)
        mesh = trimesh.Trimesh(triangles, np.arange(len(triangles)).reshape(-1, 3))
    elif ext in ("wrl", "amf", "x3d", "usda"):
        mesh = _readtext(path.read_text(), ext)
    elif ext == "usdz":
        with ZipFile(path) as z:
            name = next(s for s in z.namelist() if s.endswith(".usda"))
            mesh = _readtext(z.read(name).decode(), "usda")
    elif ext == "vox":
        mesh = read_vox(path.read_bytes())
    elif ext in ("glb", "gltf", "3mf", "stl", "obj", "ply", "off", "dae"):
        source = trimesh.load_scene(path, allow_remote=False)
        result = {}
        for name in source.graph.nodes_geometry:
            xf, geometry = source.graph[name]
            m = source.geometry[geometry].copy()
            m.apply_transform(xf)
            if ext in ("glb", "gltf"):
                m.apply_transform(Y_UP.T)
                m.apply_scale(1000)
            surface = getattr(m.visual, "material", None)
            rgba = getattr(surface, "baseColorFactor", None)
            p = Imported(m)
            if rgba is not None:
                p.color = tuple(np.array(rgba) / 255)
                p.metal = getattr(surface, "metallicFactor", None) or 0
                p.rough = getattr(surface, "roughnessFactor", None) or 0.5
            result[name] = p
        if not result:
            raise ValueError("No mesh in input")
        return result
    else:
        raise ValueError("Unsupported input format " + ext)
    return {path.stem: Imported(mesh)}
