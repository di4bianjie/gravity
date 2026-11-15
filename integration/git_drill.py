#!/usr/bin/env python3
"""五分支冲突演练（阶段 1 的可复现证据）。

在临时仓库里创建五条分支：A、B 改同一行（制造真实冲突），C、D、E 各交一个文件。
先合 A，再合 B 时 Git 要求人工决定如何保留两条交付记录。最后打本地标签。

用法：
    python integration/git_drill.py
    python integration/git_drill.py --keep    # 保留临时仓库，便于手工翻看

产出：一张合并图 + 五个合并提交的断言结果。把输出贴进 evidence/git/。
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path
from tempfile import mkdtemp

SHARED = "handoff.txt"


def git(root: Path, *args: str, expected: int = 0) -> str:
    result = subprocess.run(
        ["git", *args], cwd=root, text=True, encoding="utf-8",
        capture_output=True,
    )
    if result.returncode != expected:
        raise RuntimeError(
            f"git {' '.join(args)} 退出码 {result.returncode}（期望 {expected}）\n"
            f"{result.stdout}\n{result.stderr}"
        )
    return result.stdout.strip()


def commit(root: Path, role: str, message: str) -> None:
    git(root, "-c", f"user.name=Gravity {role}", "-c",
        f"user.email={role.lower()}@gravity.invalid", "commit", "-m", message)


def drill(root: Path) -> None:
    git(root, "init", "-b", "main")
    git(root, "config", "user.name", "Gravity E")
    git(root, "config", "user.email", "e@gravity.invalid")
    git(root, "config", "commit.gpgsign", "false")
    git(root, "config", "core.autocrlf", "false")

    shared = root / SHARED
    shared.write_text("pending\n", encoding="utf-8")
    git(root, "add", SHARED)
    commit(root, "E", "chore: 建立交付记录占位")

    for role in "ABCDE":
        git(root, "switch", "-c", f"exercise/{role.lower()}", "main")
        if role in "AB":
            filename = SHARED
            shared.write_text(f"{role}: sample available\n", encoding="utf-8")
        else:
            filename = f"{role}.txt"
            (root / filename).write_text(f"Review evidence by {role}\n", encoding="utf-8")
        git(root, "add", filename)
        commit(root, role, f"feat: {role} 的交付记录")
        git(root, "switch", "main")

    git(root, "merge", "--no-ff", "exercise/a", "-m", "merge: 接受 A")
    git(root, "merge", "--no-ff", "exercise/b", expected=1)  # 预期冲突，退出码 1

    conflicted = git(root, "diff", "--name-only", "--diff-filter=U")
    assert conflicted == SHARED, f"期望只有 {SHARED} 冲突，实际：{conflicted}"

    # 人工解决：保留双方记录
    shared.write_text("A: sample available\nB: sample available\n", encoding="utf-8")
    git(root, "add", SHARED)
    commit(root, "E", "merge: 保留 A 与 B 双方的交付记录")

    for role in "cde":
        git(root, "merge", "--no-ff", f"exercise/{role}", "-m", f"merge: 接受 {role.upper()}")

    git(root, "tag", "-a", "v0.1.0-rehearsal.1", "-m", "五岗位本地演练")

    assert git(root, "status", "--porcelain") == "", "工作树应为干净"
    merges = git(root, "rev-list", "--count", "--merges", "main")
    assert merges == "5", f"期望 5 个合并提交，实际 {merges}"

    print("合并图：")
    print(git(root, "log", "--graph", "--oneline", "--decorate", "--all"))
    print()
    print(f"断言通过：合并提交 {merges} 个，工作树干净，标签 v0.1.0-rehearsal.1 已创建")
    print(f"冲突文件：{SHARED}（已由 E 解决为双方记录共存）")


def main() -> int:
    ap = argparse.ArgumentParser(description="Gravity 五分支冲突演练")
    ap.add_argument("--keep", action="store_true", help="保留临时仓库路径")
    args = ap.parse_args()

    root = Path(mkdtemp(prefix="gravity-git-drill-"))
    try:
        drill(root)
    except Exception as exc:  # noqa: BLE001
        print(f"演练失败：{exc}", file=sys.stderr)
        print(f"临时仓库保留在：{root}", file=sys.stderr)
        return 1
    print(f"\n临时仓库：{root}" if args.keep else f"\n临时仓库已用（{root}），加 --keep 可保留")
    return 0


if __name__ == "__main__":
    sys.exit(main())
