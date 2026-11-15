#!/usr/bin/env bash
# Gravity · 把占位提交身份换成真名（与 set_real_name.ps1 等价，Git Bash 路径）
#
# 用法：bash tools/set_real_name.sh "张三" "zhang@example.com" E
# 作用：设身份 + 改写已有提交的作者（时间不变）+ 重建标签 + 清旧对象 + 重导 Git 记录
# 安全：远端已有提交时只改本机身份，绝不重写共享历史。必须在第一次 push 前跑。

set -euo pipefail

NAME="${1:-}"
EMAIL="${2:-}"
ROLE="${3:-E}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [[ ! -d .git ]]; then
  echo "[ERROR] 没在 $root 找到 .git，请把脚本放在仓库的 tools/ 下。" >&2
  exit 1
fi
if [[ -z "$NAME" || "$NAME" == "Gravity E" ]]; then
  echo "[ERROR] 请填真实姓名（不能是 Gravity E）。" >&2
  exit 1
fi
if [[ "$EMAIL" != *@* ]]; then
  echo "[ERROR] 邮箱格式不对：$EMAIL" >&2
  exit 1
fi

# filter-branch 拒绝在脏工作树上运行，先说清楚再停，别让它报一句晦涩的英文
if [[ -n "$(git status --porcelain)" ]]; then
  echo "[ERROR] 工作树有未提交改动，Git 会拒绝改写历史。" >&2
  echo "        先执行：git add -A && git commit -m \"chore: 提交前整理\"" >&2
  echo "        或临时收起：git stash -u，跑完本脚本再 git stash pop" >&2
  echo "        当前改动（前 15 条）：" >&2
  git status --short | head -15 >&2
  exit 1
fi

old="$(git config --local --get user.name || true)"
echo "当前身份：${old:-（未设）}"
echo "改为：$NAME <$EMAIL>"
echo

# 身份先设好，重建标签时 tagger 才会用真名
git config user.name "$NAME"
git config user.email "$EMAIL"
git config core.quotepath false

# ---- 判断是否已经 push ----
remote_url="$(git config --get remote.origin.url || true)"
pushed=0
if [[ -n "$remote_url" && -n "$(git ls-remote --heads origin 2>/dev/null || true)" ]]; then
  pushed=1
fi

if (( pushed )); then
  echo "[WARN] 远端 $remote_url 已有提交：只改本机身份，不重写历史。"
  echo "[WARN] 历史里的占位名需要全队同意后才能改。"
else
  # 0. 清掉上次 filter-branch 的备份引用，否则 --all 会带旧身份
  while IFS= read -r r; do
    [[ -n "$r" ]] && git update-ref -d "$r"
  done < <(git for-each-ref --format='%(refname)' refs/original)

  # 1. 记下标签说明与原始时间，稍后按新身份重建
  tag="v0.1.0-scaffold"
  tag_msg=""
  tag_date=""
  if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
    tag_text="$(git cat-file -p "refs/tags/$tag")"
    tag_date="$(printf '%s\n' "$tag_text" | sed -n 's/^tagger .* \([0-9][0-9]* [+-][0-9][0-9]*\)$/\1/p')"
    tag_msg="$(printf '%s\n' "$tag_text" | awk 'blank==1{print} /^$/{blank=1}' | sed '/^[[:space:]]*$/d')"
    [[ -n "$tag_msg" ]] || tag_msg="阶段0 冻结版：仓库骨架 + 文档基线 + 前端并入"
  fi

  # 2. 改写全部提交的作者/提交者；日期、说明、改动一律不动
  echo "[1/3] 改写已有提交的作者（提交时间保持不变）…"
  FILTER_BRANCH_SQUELCH_WARNING=1 \
  GRAVITY_NEW_NAME="$NAME" GRAVITY_NEW_EMAIL="$EMAIL" \
    git filter-branch -f --env-filter 'export GIT_AUTHOR_NAME="$GRAVITY_NEW_NAME"; export GIT_AUTHOR_EMAIL="$GRAVITY_NEW_EMAIL"; export GIT_COMMITTER_NAME="$GRAVITY_NEW_NAME"; export GIT_COMMITTER_EMAIL="$GRAVITY_NEW_EMAIL"' \
    --tag-name-filter cat -- --all >/dev/null 2>&1

  # 3. 重建 annotated tag（filter-branch 只换指向，不会换 tagger）
  if [[ -n "$tag_msg" ]]; then
    target="$(git rev-parse "$tag^{commit}")"
    git tag -d "$tag" >/dev/null
    if [[ -n "$tag_date" ]]; then
      GIT_COMMITTER_DATE="$tag_date" git tag -a "$tag" -m "$tag_msg" "$target"
    else
      git tag -a "$tag" -m "$tag_msg" "$target"
    fi
  fi

  # 4. 清掉旧对象：不留 refs/original、不留 reflog 里的占位身份
  echo "[2/3] 清理旧身份残留…"
  while IFS= read -r r; do
    [[ -n "$r" ]] && git update-ref -d "$r"
  done < <(git for-each-ref --format='%(refname)' refs/original)
  git reflog expire --expire=now --all
  git gc --prune=now --quiet
  echo "[3/3] 历史改写完成"
  echo
fi

echo "== 最近 6 次提交（作者 / 时间 / 说明）=="
git log --format='%h | %an <%ae> | %aI | %s' -6
echo
echo "== 标签 =="
git tag -n
echo
count="$(git rev-list --all --count --author="$NAME")"
echo "git log --author=\"$NAME\" → $count 条提交"
if [[ "$count" == "0" ]]; then
  echo "[WARN] 按真名查不到提交，附件会被退回。请检查上面的作者列。"
fi

# ---- 用真名重新导出，覆盖占位身份的假记录 ----
if [[ -f tools/export_git_record.sh ]]; then
  echo
  echo "== 重新导出本岗 Git 记录 =="
  bash tools/export_git_record.sh "$NAME" "$ROLE"
fi

cat <<EOF

完成。接下来：
  1) git add -A && git commit -m "chore: 提交身份改为真名，重导 Git 记录"
  2) 提交后再跑一次 bash tools/export_git_record.sh "$NAME" "$ROLE" 刷新记录里的 HEAD
  3) 双击 tools/connect_github.bat 推到远端
EOF
