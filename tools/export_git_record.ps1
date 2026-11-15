# Gravity · 个人 Git 记录导出（附件硬性项）
#
# 用法（在仓库根目录）：
#   .\tools\export_git_record.ps1 -Name "张三" -Role "B"
#   .\tools\export_git_record.ps1 -Name "李四" -Role "C" -OutDir "evidence\git"
#
# 产出（evidence\git\ 下）：
#   <角色>_Git记录.txt      本人全部提交：短哈希 / 日期 / 分支 / 改动统计 / message
#   <角色>_贡献统计.txt     shortlog 与增删行数合计
#   <角色>_PR清单.csv       PR 台账模板（远端 PR 需手工补编号与复核人）
#   <角色>_提交前检查.txt   工作树是否干净、是否混入敏感文件
#   Git记录_团队图.txt      全队提交图（五分支与合并点）
#
# 合格判据：git log --all --author="<姓名>" 能查到本文件列出的每一条。

param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Role,
    [string]$OutDir = "evidence\git"
)

$ErrorActionPreference = "Stop"
# PowerShell 5.1 默认按 GBK 解码 Git 的 UTF-8 输出，不设这两行中文会写成乱码
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

# 确认在仓库内；不在的话自动切到脚本所在的仓库根（双击 .bat 也能用）
$ErrorActionPreference = "Continue"
$inside = (& git rev-parse --is-inside-work-tree 2>$null | Out-String).Trim()
if ($inside -ne "true") {
    $candidate = Split-Path -Parent $PSScriptRoot
    if (Test-Path (Join-Path $candidate ".git")) {
        Set-Location $candidate
        Write-Host "已切换到仓库根：$candidate"
    }
    else {
        Write-Error "当前目录不是 Git 仓库，也没在脚本上一级找到 .git。请把本脚本放在仓库的 tools/ 下。"
        exit 1
    }
}
$ErrorActionPreference = "Stop"

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
& git config core.quotepath false     # 路径显示中文，不再输出 \344\273\223 这类转义
$stamp = Get-Date -Format "yyyy-MM-dd HH:mm"
$head = git rev-parse --short HEAD

function Write-Section([string]$file, $text) {
    # git 命令返回字符串数组；不 join 的话 [string] 会用空格拼成一大行
    if ($text -is [System.Array]) { $text = $text -join "`n" }
    Add-Content -Path $file -Value $text -Encoding UTF8
}

# ---------- 1. 个人提交明细 ----------
$logFile = Join-Path $OutDir "${Role}_Git记录.txt"
Set-Content -Path $logFile -Value "" -Encoding UTF8
Write-Section $logFile "Gravity 个人 Git 记录"
Write-Section $logFile "====================="
Write-Section $logFile "姓名：$Name"
Write-Section $logFile "岗位：$Role"
Write-Section $logFile "仓库：$(git rev-parse --show-toplevel)"
Write-Section $logFile "当前 HEAD：$head"
Write-Section $logFile "导出时间：$stamp"
Write-Section $logFile ""

$commits = git log --all --author="$Name" --date=format:"%Y-%m-%d %H:%M" `
    --pretty=format:"%h|%ad|%d|%s" --numstat 2>$null

if ([string]::IsNullOrWhiteSpace($commits)) {
    Write-Section $logFile ">> 未找到作者为「$Name」的提交。"
    Write-Section $logFile ">> 常见原因：提交时 user.name 不是本名（见 docs/05_Git协作.md 第 5 节）。"
    Write-Section $logFile ">> 这不是可以提交的状态：请先修正提交身份，再重新导出。"
    Write-Warning "没有找到作者为 $Name 的提交，记录不可用。"
}
else {
    Write-Section $logFile $commits
    $count = (git rev-list --all --count --author="$Name")
    Write-Section $logFile ""
    Write-Section $logFile "----"
    Write-Section $logFile "提交总数：$count"
}

# ---------- 2. 贡献统计 ----------
$statFile = Join-Path $OutDir "${Role}_贡献统计.txt"
Set-Content -Path $statFile -Value "" -Encoding UTF8
Write-Section $statFile "Gravity 贡献统计（$Name / 岗位 $Role）"
Write-Section $statFile "导出时间：$stamp"
Write-Section $statFile ""
Write-Section $statFile "[全队提交数排序]"
Write-Section $statFile (git shortlog -sn --all)
Write-Section $statFile ""
Write-Section $statFile "[本人增删行数]"
$numstat = git log --all --author="$Name" --numstat --pretty=format:"" 2>$null
$added = 0; $removed = 0
foreach ($line in $numstat) {
    if ($line -match "^(\d+)\s+(\d+)\s+") {
        $added += [int]$Matches[1]
        $removed += [int]$Matches[2]
    }
}
Write-Section $statFile ("新增 {0} 行 / 删除 {1} 行" -f $added, $removed)
Write-Section $statFile ""
Write-Section $statFile "[本人参与的分支]"
Write-Section $statFile (git branch -a --contains HEAD 2>$null)

# ---------- 3. PR 台账模板 ----------
$prFile = Join-Path $OutDir "${Role}_PR清单.csv"
if (-not (Test-Path $prFile)) {
    Set-Content -Path $prFile -Value "PR编号,标题,角色,发起人,合并时间,复核人,CI结果,链接" -Encoding UTF8
    Add-Content -Path $prFile -Value "#011,示例：feat($Role.ToLower())-端口改为8000,$Role,$Name,2026-11-18,待填,待填,https://..." -Encoding UTF8
    Write-Host "已生成 PR 模板：$prFile （请删除示例行后填写真实 PR）"
}

# ---------- 4. 提交前检查 ----------
$checkFile = Join-Path $OutDir "${Role}_提交前检查.txt"
Set-Content -Path $checkFile -Value "" -Encoding UTF8
Write-Section $checkFile "提交前检查（$Name / $Role）  $stamp"

$status = git status --porcelain
if ([string]::IsNullOrWhiteSpace($status)) {
    Write-Section $checkFile "[OK] 工作树干净"
}
else {
    Write-Section $checkFile "[注意] 有未提交改动："
    Write-Section $checkFile ($status -join "`n")
}

$tracked = git ls-files
$risky = $tracked | Where-Object { $_ -match '\.(env|sqlite|sqlite3|db|pem|key)$' -or $_ -match '(^|/)node_modules/' }
if ($risky) {
    Write-Section $checkFile ""
    Write-Section $checkFile "[FAIL] 已入库敏感/不该入库的文件："
    Write-Section $checkFile ($risky -join "`n")
    Write-Section $checkFile "处理：git rm --cached <文件> 并从历史中清理；若含口令，先轮换。"
}
else {
    Write-Section $checkFile ""
    Write-Section $checkFile "[OK] 已跟踪文件中无 .env / 数据库 / 密钥 / node_modules"
}

# ---------- 5. 团队图 ----------
$graphFile = Join-Path $OutDir "Git记录_团队图.txt"
Set-Content -Path $graphFile -Value "" -Encoding UTF8
Write-Section $graphFile "Gravity 全队提交图   导出时间：$stamp"
Write-Section $graphFile ""
Write-Section $graphFile (git log --graph --oneline --decorate --all --max-count=200)
Write-Section $graphFile ""
Write-Section $graphFile "[标签]"
Write-Section $graphFile (git tag -n)

Write-Host ""
Write-Host "导出完成 → $OutDir" -ForegroundColor Green
Write-Host "  ${Role}_Git记录.txt / ${Role}_贡献统计.txt / ${Role}_PR清单.csv / ${Role}_提交前检查.txt / Git记录_团队图.txt"
Write-Host "下一步：把 $OutDir 整个目录放进附件包，并确认 docs/02 自查表逐项打勾。"
