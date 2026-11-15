#!/usr/bin/env python3
"""环境体检：一条命令看清「换台电脑还能不能跑」。

只做检查，不改任何文件（除了往 evidence/ 写一份报告）。
用法：
    python integration/doctor.py
    python integration/doctor.py --no-write     # 只在终端输出

退出码：0 全部通过（允许 WARN）；1 有 FAIL。
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import shutil
import socket
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_PORT = 8000
WEB_PORT = 5180

results: list[tuple[str, str, str]] = []  # (状态, 项目, 说明)


def add(status: str, item: str, note: str) -> None:
    results.append((status, item, note))


def run(cmd: list[str]) -> tuple[int, str]:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=20,
                           encoding="utf-8", errors="replace")
        return p.returncode, (p.stdout or p.stderr or "").strip()
    except FileNotFoundError:
        return 127, "命令不存在"
    except Exception as exc:  # noqa: BLE001
        return 1, str(exc)


def version_tuple(text: str) -> tuple[int, ...]:
    digits = "".join(c if c.isdigit() or c == "." else " " for c in text).split()
    for token in digits:
        if "." in token:
            try:
                return tuple(int(x) for x in token.split(".")[:3])
            except ValueError:
                continue
    return ()


def check_git() -> None:
    code, out = run(["git", "--version"])
    if code != 0:
        add("FAIL", "git", "未安装或不在 PATH")
    else:
        add("OK", "git", out)


def check_node() -> None:
    if not shutil.which("node"):
        add("FAIL", "node", "未安装或不在 PATH（需 ≥22.12）")
        return
    code, out = run(["node", "--version"])
    ver = version_tuple(out) if code == 0 else ()
    if ver >= (22, 12, 0):
        add("OK", "node", out)
    else:
        add("FAIL", "node", f"{out}，低于基线 22.12")


def check_python() -> None:
    v = sys.version_info
    cur = f"{v.major}.{v.minor}.{v.micro}"
    if (v.major, v.minor) == (3, 12):
        add("OK", "python", f"{cur}（与后端基线一致）")
    else:
        add("WARN", "python", f"{cur}，后端基线要求 3.12；本脚本可用任意 3.10+，"
                               f"启动服务请用 py -3.12 建的虚拟环境")


def check_files() -> None:
    checks = [
        ("web/package-lock.json", "OK", "前端锁文件"),
        ("web/package.json", "OK", "前端清单"),
        ("backend/requirements-lock.txt", "WARN", "后端锁文件（B 并入后应为 OK）"),
        ("docs/04_接口契约.md", "OK", "接口契约"),
        ("docs/02_附件整合清单.md", "OK", "附件整合清单"),
    ]
    for rel, ok_level, label in checks:
        p = ROOT / rel
        if p.exists():
            add("OK", label, rel)
        else:
            add(ok_level, label, f"缺少 {rel}")

    ino = list((ROOT / "firmware").rglob("*.ino")) if (ROOT / "firmware").exists() else []
    if ino:
        add("OK", "固件工程", f"{len(ino)} 个 .ino")
    else:
        add("WARN", "固件工程", "尚无 .ino（A 的包未并入）")

    glbs = list((ROOT / "assets").rglob("*.glb")) if (ROOT / "assets").exists() else []
    web_glbs = list((ROOT / "web" / "public" / "models").rglob("*.glb"))
    if glbs:
        add("OK", "建模发布件", f"assets/ 下 {len(glbs)} 个 GLB")
    else:
        add("WARN", "建模发布件", f"assets/ 下无 GLB；前端 public/models 有 {len(web_glbs)} 个")

    if (ROOT / "assets" / "SHA256.txt").exists():
        add("OK", "模型哈希清单", "assets/SHA256.txt")
    else:
        add("WARN", "模型哈希清单", "缺 assets/SHA256.txt（D-2）")

    if (ROOT / "web" / "dist" / "index.html").exists():
        add("OK", "前端构建产物", "web/dist 已构建")
    else:
        add("WARN", "前端构建产物", "web/dist 未构建（npm run build）")


def check_secrets() -> None:
    code, out = run(["git", "ls-files"])
    if code != 0:
        add("WARN", "凭据扫描", "不是 git 仓库或 git 不可用，跳过")
        return
    tracked = [line for line in out.splitlines() if line.strip()]
    bad = [f for f in tracked if f.endswith((".env", ".sqlite", ".sqlite3", ".db", ".pem", ".key"))]
    if bad:
        add("FAIL", "凭据扫描", f"已入库敏感文件：{', '.join(bad[:5])}")
    else:
        add("OK", "凭据扫描", f"已跟踪 {len(tracked)} 个文件，无 .env/数据库/密钥")


def port_state(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.6)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_ports() -> None:
    if port_state(BACKEND_PORT):
        add("OK", f"端口 {BACKEND_PORT}", "已被监听（后端可能在跑）")
        try:
            from urllib.request import urlopen

            with urlopen(f"http://127.0.0.1:{BACKEND_PORT}/api/v1/health", timeout=3) as r:
                body = r.read(200).decode("utf-8", "replace")
            add("OK", "健康检查", f"HTTP {r.status} {body[:80]}")
        except Exception as exc:  # noqa: BLE001
            add("WARN", "健康检查", f"端口开着但 /api/v1/health 不通：{exc}")
    else:
        add("WARN", f"端口 {BACKEND_PORT}", "未监听（B 未起服务，当前走 mock 属正常）")

    if port_state(WEB_PORT):
        add("WARN", f"端口 {WEB_PORT}", "已被占用，npm run dev 会因 strictPort 失败")
    else:
        add("OK", f"端口 {WEB_PORT}", "空闲，可用于前端开发")


def render() -> str:
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    lines = [f"# 环境体检报告", "", f"- 时间：{stamp}", f"- 仓库：`{ROOT}`",
             f"- 主机：{socket.gethostname()}", ""]
    lines += ["| 状态 | 项目 | 说明 |", "| --- | --- | --- |"]
    for status, item, note in results:
        lines.append(f"| {status} | {item} | {note} |")
    fails = sum(1 for s, _, _ in results if s == "FAIL")
    warns = sum(1 for s, _, _ in results if s == "WARN")
    lines += ["", f"**FAIL {fails} 项 / WARN {warns} 项 / 共 {len(results)} 项**"]
    if fails:
        lines.append("\n> 有 FAIL 时不要继续联调：先解决环境，否则后面每个失败都无法归因。")
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description="Gravity 环境体检")
    ap.add_argument("--no-write", action="store_true", help="不写 evidence 报告")
    args = ap.parse_args()

    for fn in (check_git, check_node, check_python, check_files, check_secrets, check_ports):
        try:
            fn()
        except Exception as exc:  # noqa: BLE001
            add("FAIL", fn.__name__, f"检查本身出错：{exc}")

    report = render()
    print(report)
    if not args.no_write:
        out_dir = ROOT / "evidence"
        out_dir.mkdir(parents=True, exist_ok=True)
        path = out_dir / f"env-{dt.date.today():%Y%m%d}.md"
        path.write_text(report, encoding="utf-8")
        print(f"已写入：{path.relative_to(ROOT)}")

    fails = sum(1 for s, _, _ in results if s == "FAIL")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
