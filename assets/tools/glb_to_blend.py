"""把已发布的 00_scene.glb 导回 Blender 并另存为 .blend 源文件（D-1）。

用法（headless，不弹界面）：
    blender -b --python assets/tools/glb_to_blend.py -- <in.glb> <out.blend>

为什么是「导回」而不是「重做」：
  发布件 00_scene.glb 已经在前端 web/public/models/lab/ 里跑通了射线拾取，
  任何重新导出都会改变二进制、让 D-2 的哈希核对失去意义。所以源文件的做法是
  把同一份 GLB 导入 Blender 另存为 .blend —— 源与发布同版本、同几何、同命名。

脚本只做三件事：清空场景 → 导入 GLB → 统计并保存 .blend。不改几何、不改命名。
"""

import bpy
import sys
import json


def main() -> int:
    argv = sys.argv
    if "--" not in argv:
        print("ERROR: 需要两个参数: -- <in.glb> <out.blend>")
        return 2
    args = argv[argv.index("--") + 1:]
    if len(args) < 2:
        print("ERROR: 参数不足，需要 <in.glb> <out.blend>")
        return 2
    src, dst = args[0], args[1]

    # 空场景，避免默认立方体混进源文件
    bpy.ops.wm.read_factory_settings(use_empty=True)

    bpy.ops.import_scene.gltf(filepath=src)

    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    tris = 0
    verts = 0
    names = []
    for obj in meshes:
        me = obj.data
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        verts += len(me.vertices)
        names.append(obj.name)

    stats = {
        "source_glb": src,
        "meshes": len(meshes),
        "triangles": tris,
        "vertices": verts,
        "materials": len(bpy.data.materials),
        "images": len(bpy.data.images),
        "objects": sorted(names),
        "blender_version": bpy.app.version_string,
    }

    bpy.ops.wm.save_as_mainfile(filepath=dst, compress=True)
    print("STATS_JSON " + json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
