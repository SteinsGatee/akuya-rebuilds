"""Run by a local Blender background process for FBX and BLEND conversion."""

import sys
from pathlib import Path

import bpy


def convert(source, destination):
    fmt = source.suffix.lower()
    if fmt == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        if fmt == ".fbx":
            bpy.ops.import_scene.fbx(filepath=str(source), use_anim=False)
        elif fmt == ".glb":
            bpy.ops.import_scene.gltf(filepath=str(source))
        else:
            raise ValueError("Invalid input")
    if not any(obj.type == "MESH" for obj in bpy.context.scene.objects):
        raise ValueError("Blender file contains no mesh")
    if destination.suffix.lower() == ".blend":
        bpy.ops.wm.save_as_mainfile(filepath=str(destination), compress=True)
    elif destination.suffix.lower() == ".fbx":
        bpy.ops.export_scene.fbx(filepath=str(destination), object_types={"MESH"}, bake_anim=False)
    else:
        bpy.ops.export_scene.gltf(
            filepath=str(destination), export_format="GLB", export_animations=False
        )


if __name__ == "__main__":
    convert(*map(Path, sys.argv[sys.argv.index("--") + 1 :]))
