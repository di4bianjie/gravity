"""GLB 实测统计（D-4）：不加依赖，直接读 glTF 的 JSON 块与 accessor 计数。

用法：
    python assets/tools/glb_stats.py assets/gravity_lab_v0.1.0.glb
    python assets/tools/glb_stats.py <file.glb> --json

输出的是**实测值**，不是设计目标值：
  三角面 = 每个 primitive 的 indices.count / 3（无 indices 时取 POSITION.count / 3）
  顶点数 = POSITION accessor 的 count 之和（按 primitive 累加，不跨物件去重）
"""

import json
import struct
import sys


def load_gltf(path):
    with open(path, "rb") as fh:
        data = fh.read()
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != 0x46546C67:
        raise SystemExit("不是 GLB 文件（magic 不符）")
    off = 12
    js = None
    bin_len = 0
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        off += 8
        chunk = data[off:off + clen]
        off += clen
        if ctype == 0x4E4F534A:
            js = json.loads(chunk.decode("utf-8"))
        elif ctype == 0x004E4942:
            bin_len = clen
    return js, version, length, bin_len


def collect(path):
    gltf, glb_version, total, bin_len = load_gltf(path)
    accessors = gltf.get("accessors", [])
    meshes = gltf.get("meshes", [])

    per_object = []
    for node in gltf.get("nodes", []):
        if "mesh" not in node:
            continue
        mesh = meshes[node["mesh"]]
        tris = 0
        verts = 0
        prims = 0
        for prim in mesh.get("primitives", []):
            prims += 1
            idx = prim.get("indices")
            if idx is not None:
                tris += accessors[idx]["count"] // 3
            else:
                pos = prim.get("attributes", {}).get("POSITION")
                if pos is not None:
                    tris += accessors[pos]["count"] // 3
            pos = prim.get("attributes", {}).get("POSITION")
            if pos is not None:
                verts += accessors[pos]["count"]
        per_object.append({
            "name": node.get("name") or f"node_{node['mesh']}",
            "triangles": tris,
            "vertices": verts,
            "primitives": prims,
            "mesh": mesh.get("name", ""),
        })

    per_object.sort(key=lambda x: -x["triangles"])
    images = gltf.get("images", [])
    return {
        "file_bytes": total,
        "file_mib": round(total / 1048576, 2),
        "bin_bytes": bin_len,
        "glb_version": glb_version,
        "asset": gltf.get("asset", {}),
        "nodes": len(gltf.get("nodes", [])),
        "meshes": len(meshes),
        "materials": len(gltf.get("materials", [])),
        "textures": len(gltf.get("textures", [])),
        "images": len(images),
        "animations": len(gltf.get("animations", [])),
        "triangles_total": sum(o["triangles"] for o in per_object),
        "vertices_total": sum(o["vertices"] for o in per_object),
        "objects": per_object,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("用法: python glb_stats.py <file.glb> [--json]")
        return 2
    path = sys.argv[1]
    stats = collect(path)
    if "--json" in sys.argv:
        print(json.dumps(stats, ensure_ascii=False, indent=2))
        return 0

    print(f"文件: {path}")
    print(f"体积: {stats['file_bytes']:,} 字节 = {stats['file_mib']} MiB")
    print(f"生成器: {stats['asset'].get('generator')}")
    print(f"节点 {stats['nodes']} / 网格 {stats['meshes']} / 材质 {stats['materials']} "
          f"/ 贴图 {stats['textures']} / 图片 {stats['images']} / 动画 {stats['animations']}")
    print(f"三角面合计: {stats['triangles_total']:,}")
    print(f"顶点合计(按 primitive 累加): {stats['vertices_total']:,}")
    print()
    print(f"{'物件':<16}{'三角面':>10}{'占比':>9}{'顶点':>10}{'primitive':>11}")
    for obj in stats["objects"]:
        share = obj["triangles"] / stats["triangles_total"] * 100 if stats["triangles_total"] else 0
        print(f"{obj['name']:<16}{obj['triangles']:>10,}{share:>8.1f}%{obj['vertices']:>10,}{obj['primitives']:>11}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
