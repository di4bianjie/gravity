#!/usr/bin/env python3
"""静态托管 web/dist（不接后端时的演示路径）。

比 `python -m http.server` 多三件事：
  1. 给 .glb 补 model/gltf-binary、给 .js 补 text/javascript（Windows 注册表常把 .js 弄成 text/plain，浏览器会拒绝执行）
  2. 未知路径回落到 index.html（深链接刷新不 404）
  3. 默认只监听 127.0.0.1，避免把演示页面暴露到整栋楼

用法：
    python tools/serve_web.py                 # http://127.0.0.1:5199
    python tools/serve_web.py --port 8080
    python tools/serve_web.py --host 0.0.0.0  # 同网手机要访问时才开
"""

from __future__ import annotations

import argparse
import functools
import mimetypes
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "web" / "dist"

EXTRA_TYPES = {
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
}


class Handler(SimpleHTTPRequestHandler):
    def guess_type(self, path):  # noqa: D102
        suffix = Path(str(path)).suffix.lower()
        if suffix in EXTRA_TYPES:
            return EXTRA_TYPES[suffix]
        return super().guess_type(path)

    def send_head(self):
        """文件不存在且不像资源请求时，回落到 index.html。"""
        target = Path(self.translate_path(self.path))
        if not target.exists() and "." not in Path(self.path).suffix:
            self.path = "/index.html"
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # noqa: A003
        sys.stderr.write("%s\n" % (fmt % args))


def serve(root: Path = DIST, port: int = 5199, host: str = "127.0.0.1") -> ThreadingHTTPServer:
    if not (root / "index.html").exists():
        raise SystemExit(f"未找到 {root}/index.html：先在 web/ 执行 npm run build")
    for suffix, mime in EXTRA_TYPES.items():
        mimetypes.add_type(mime, suffix)
    handler = functools.partial(Handler, directory=str(root))
    httpd = ThreadingHTTPServer((host, port), handler)
    print(f"静态服务：http://{host}:{port}  （目录 {root}）")
    print("提示：界面处于 mock 模式，数据来自浏览器，不会发出任何请求。")
    return httpd


def main() -> int:
    ap = argparse.ArgumentParser(description="托管 Gravity 前端构建产物")
    ap.add_argument("--port", type=int, default=5199)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    httpd = serve(DIST, args.port, args.host)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
