# Gravity · 把占位提交身份换成真名（E 本机只跑一次）
#
# 用法：
#   .\tools\set_real_name.ps1 -Name "张三" -Email "zhangsan@example.com"
#   或直接双击 tools\set_real_name.bat 后按提示输入
#
# 做四件事：
#   1. 把 user.name / user.email 换成真名真邮箱
#   2. 把已有全部提交的作者/提交者一并换掉，提交时间与说明原样保留
#   3. 重建 v0.1.0-scaffold 标签（连 tagger 一起换），清掉旧身份残留对象
#   4. 用真名重新导出 E 的 Git 记录，覆盖原来那份「Gravity E」假记录
#
# 安全边界：只有远端还没有提交时才重写历史；一旦 push 过，只改本机身份，
#           绝不动已经共享给队友的历史。

param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Email,
    [string]$Role = "E"
)

# 全程 Continue：Git 常把进度/提示写 stderr，PS 5.1 的 Stop 模式会把 native stderr
# 误判成致命错误并终止整个进程。成败一律靠输出与 $LASTEXITCODE 判断。
$ErrorActionPreference = "Continue"
# PowerShell 5.1 默认按 GBK 读 Git 的 UTF-8 输出，不设这两行中文会变乱码
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
if ([string]::IsNullOrWhiteSpace($root)) { $root = (Get-Location).Path }
if (-not (Test-Path (Join-Path $root ".git"))) {
    Write-Host "[ERROR] 没在 $root 找到 .git，请把脚本放在仓库的 tools/ 下。" -ForegroundColor Red
    return
}
Set-Location $root

if ([string]::IsNullOrWhiteSpace($Name) -or $Name -eq "Gravity E" -or $Name -match "占位") {
    Write-Host "[ERROR] 请填真实姓名（不能是 Gravity E 或「占位」）。" -ForegroundColor Red
    return
}
if ($Email -notmatch "@") {
    Write-Host "[ERROR] 邮箱格式不对：$Email" -ForegroundColor Red
    return
}

$old = (& git config --local --get user.name 2>$null | Out-String).Trim()
Write-Host "当前身份：$old"
Write-Host "改为：$Name <$Email>`n" -ForegroundColor Cyan

# 身份先设好，重建标签时 tagger 才会用真名
& git config user.name $Name
& git config user.email $Email
& git config core.quotepath false

# ---- 判断是否已经 push ----
# Git 会把进度/提示写到 stderr；PS 5.1 在 Stop 模式下会把 native stderr 当致命错误，
# 所以这一段必须切到 Continue，靠输出与 $LASTEXITCODE 自行判断。
$ErrorActionPreference = "Continue"
# 不用 `git remote get-url`：没有 origin 时它会往 stderr 写 "No such remote"
$remoteUrl = (& git config --get remote.origin.url 2>$null | Out-String).Trim()
$pushed = $false
if ($remoteUrl) {
    $remoteHeads = (& git ls-remote --heads origin 2>$null | Out-String).Trim()
    if ($remoteHeads) { $pushed = $true }
}

if ($pushed) {
    Write-Warning "远端 $remoteUrl 已有提交：只改本机身份，不重写历史。"
    Write-Warning "历史里的 Gravity E 需要全队同意后才能改；本次个人记录只会包含新提交。"
}
else {
    # filter-branch 拒绝在脏工作树上运行；先给一句看得懂的提示再停
    $dirty = (& git status --porcelain 2>$null | Out-String).Trim()
    if ($dirty) {
        Write-Host "[ERROR] 工作树有未提交改动，Git 会拒绝改写历史。" -ForegroundColor Red
        Write-Host "        先执行：git add -A; git commit -m 'chore: 提交前整理'" -ForegroundColor Red
        Write-Host "        改动清单：" -ForegroundColor Red
        Write-Host $dirty
        return
    }

    # 0. 先清上次 filter-branch 留下的备份引用，否则 --all 会带旧身份提交
    $oldRefs = @(& git for-each-ref --format='%(refname)' refs/original 2>$null)
    foreach ($r in $oldRefs) { if ($r) { & git update-ref -d $r } }

    # 1. 记下标签的说明与原始时间，稍后按新身份重建
    $tagName = "v0.1.0-scaffold"
    $tagExists = (& git tag -l $tagName | Out-String).Trim()
    $tagMsg = ""
    $tagRawDate = ""
    if ($tagExists -eq $tagName) {
        $tagText = (& git cat-file -p "refs/tags/$tagName" 2>$null | Out-String)
        $m = [regex]::Match($tagText, 'tagger .*? (\d+ [+-]\d{4})')
        if ($m.Success) { $tagRawDate = $m.Groups[1].Value }
        $idx = $tagText.IndexOf("`n`n")
        if ($idx -ge 0) { $tagMsg = $tagText.Substring($idx + 2).Trim() }
        if (-not $tagMsg) { $tagMsg = "阶段0 冻结版：仓库骨架 + 文档基线 + 前端并入" }
    }

    # 2. 改写全部提交的作者/提交者；日期、说明、改动内容一律不动
    Write-Host "[1/3] 改写已有提交的作者（提交时间保持不变）…"
    $env:GRAVITY_NEW_NAME = $Name
    $env:GRAVITY_NEW_EMAIL = $Email
    $env:FILTER_BRANCH_SQUELCH_WARNING = "1"
    & git filter-branch -f --env-filter 'export GIT_AUTHOR_NAME="$GRAVITY_NEW_NAME"; export GIT_AUTHOR_EMAIL="$GRAVITY_NEW_EMAIL"; export GIT_COMMITTER_NAME="$GRAVITY_NEW_NAME"; export GIT_COMMITTER_EMAIL="$GRAVITY_NEW_EMAIL"' --tag-name-filter cat -- --all 2>$null
    if ($LASTEXITCODE -ne 0) { throw "改写历史失败，仓库未改动完成，请检查 git 版本。" }

    # 3. 重建 annotated tag（filter-branch 只换指向，不会换 tagger）
    if ($tagExists -eq $tagName -and $tagMsg) {
        $newTarget = (& git rev-parse "$tagName^{commit}" | Out-String).Trim()
        & git tag -d $tagName | Out-Null
        if ($tagRawDate) { $env:GIT_COMMITTER_DATE = $tagRawDate }
        & git tag -a $tagName -m $tagMsg $newTarget
        if ($LASTEXITCODE -ne 0) { throw "重建标签失败" }
        Remove-Item Env:\GIT_COMMITTER_DATE -ErrorAction SilentlyContinue
    }

    # 4. 清掉旧对象：不留 refs/original、不留 reflog 里的占位身份
    Write-Host "[2/3] 清理旧身份残留…"
    $oldRefs = @(& git for-each-ref --format='%(refname)' refs/original 2>$null)
    foreach ($r in $oldRefs) { if ($r) { & git update-ref -d $r } }
    & git reflog expire --expire=now --all 2>$null
    & git gc --prune=now --quiet 2>$null
    Write-Host "[3/3] 历史改写完成`n" -ForegroundColor Green
}

# ---- 校验 ----
Write-Host "== 最近 6 次提交（作者 / 时间 / 说明）==" -ForegroundColor Cyan
& git log --format='%h | %an <%ae> | %aI | %s' -6
Write-Host "`n== 标签 =="
& git tag -n
Write-Host "`n== 按真名能否检索到 =="
$n = (& git rev-list --all --count --author="$Name" | Out-String).Trim()
Write-Host "git log --author=""$Name"" → $n 条提交"
if ($n -eq "0") {
    Write-Warning "按真名查不到提交，附件会被退回。请检查上面的作者列。"
}

# ---- 用真名重新导出，覆盖原来占位身份的假记录 ----
$exporter = Join-Path $PSScriptRoot "export_git_record.ps1"
if (Test-Path $exporter) {
    Write-Host "`n== 重新导出本岗 Git 记录 ==" -ForegroundColor Cyan
    & $exporter -Name $Name -Role $Role
}

Write-Host "`n完成。接下来：" -ForegroundColor Green
Write-Host "  1) git add -A && git commit -m ""chore: 提交身份改为真名，重导 Git 记录"""
Write-Host "  2）提交后再跑一次 tools\export_git_record.bat ""$Name"" $Role 刷新记录里的 HEAD"
Write-Host "  3) 双击 tools\connect_github.bat 推到远端"
