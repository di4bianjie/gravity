#!/usr/bin/env bash
# Gravity · 个人 Git 记录导出（macOS / Linux / Git Bash）
#
# 用法（仓库根目录）：
#   bash tools/export_git_record.sh "张三" "B"
#   bash tools/export_git_record.sh "张三" "B" "evidence/git"
#
set -euo pipefail

NAME="${1:?用法: export_git_record.sh <姓名> <岗位> [输出目录]}"
ROLE="${2:?缺少岗位，如 A/B/C/D/E}"
OUT="${3:-evidence/git}"

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "当前目录不是 Git 仓库"; exit 1; }
mkdir -p "$OUT"

STAMP="$(date '+%Y-%m-%d %H:%M')"
HEAD="$(git rev-parse --short HEAD)"

{
  echo "Gravity 个人 Git 记录"
  echo "====================="
  echo "姓名：$NAME"
  echo "岗位：$ROLE"
  echo "仓库：$(git rev-parse --show-toplevel)"
  echo "当前 HEAD：$HEAD"
  echo "导出时间：$STAMP"
  echo
  if git log --all --author="$NAME" --oneline | grep -q .; then
    git log --all --author="$NAME" --date=format:'%Y-%m-%d %H:%M' \
        --pretty=format:'%h|%ad|%d|%s' --numstat
    echo
    echo "----"
    echo "提交总数：$(git rev-list --all --count --author="$NAME")"
  else
    echo ">> 未找到作者为「$NAME」的提交。"
    echo ">> 常见原因：提交时 user.name 不是本名（见 docs/05_Git协作.md 第 5 节）。"
    echo ">> 这不是可以提交的状态：先修正提交身份，再重新导出。"
  fi
} > "$OUT/${ROLE}_Git记录.txt"

{
  echo "Gravity 贡献统计（$NAME / 岗位 $ROLE）"
  echo "导出时间：$STAMP"
  echo
  echo "[全队提交数排序]"
  git shortlog -sn --all
  echo
  echo "[本人增删行数]"
  git log --all --author="$NAME" --numstat --pretty=format:"" \
    | awk 'NF==3 {a+=$1; d+=$2} END {printf "新增 %d 行 / 删除 %d 行\n", a, d}'
} > "$OUT/${ROLE}_贡献统计.txt"

if [ ! -f "$OUT/${ROLE}_PR清单.csv" ]; then
  printf 'PR编号,标题,角色,发起人,合并时间,复核人,CI结果,链接\n' > "$OUT/${ROLE}_PR清单.csv"
  printf '#011,示例：feat(x)-端口改为8000,%s,%s,2026-11-18,待填,待填,https://...\n' "$ROLE" "$NAME" \
    >> "$OUT/${ROLE}_PR清单.csv"
fi

{
  echo "提交前检查（$NAME / $ROLE）  $STAMP"
  if [ -z "$(git status --porcelain)" ]; then
    echo "[OK] 工作树干净"
  else
    echo "[注意] 有未提交改动："
    git status --porcelain
  fi
  echo
  RISKY="$(git ls-files | grep -E '\.(env|sqlite|sqlite3|db|pem|key)$|(^|/)node_modules/' || true)"
  if [ -n "$RISKY" ]; then
    echo "[FAIL] 已入库敏感/不该入库的文件："
    echo "$RISKY"
    echo "处理：git rm --cached <文件> 并清理历史；若含口令，先轮换。"
  else
    echo "[OK] 已跟踪文件中无 .env / 数据库 / 密钥 / node_modules"
  fi
} > "$OUT/${ROLE}_提交前检查.txt"

{
  echo "Gravity 全队提交图   导出时间：$STAMP"
  echo
  git log --graph --oneline --decorate --all --max-count=200
  echo
  echo "[标签]"
  git tag -n
} > "$OUT/Git记录_团队图.txt"

echo "导出完成 → $OUT"
ls -1 "$OUT"
