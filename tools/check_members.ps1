# Gravity · 成员邀请接受情况【只读查询】v3
# 只发 GET 请求：不改任何设置、不邀请、不撤销、不推送、不合并。
# token 只在内存里，不写文件、不写日志、不打印。
# 用法：双击 tools\check_members.bat 或桌面 Gravity_查看成员接受情况.bat
#   也可手动： .\tools\check_members.ps1 -Owner di4bianjie -Repo gravity
#
# 【v3 / 2026-11-15 20:35】重要更正：权限页显示的是账号【显示名 name】，不是登录名 login。
#   匿名 API 核实：zhumohan632-rgb 的 name=Vertin；haoyuliu109 的 name=LiuHaoyu__LITTLEFOX。
#   所以页面上 "Vertin" / "LiuHaoyu_LITTLEFOX" 就是 A、B 本人，不是「旧号」，更不是多余账号；
#   移除会把本人踢出仓库。名单只保留 5 位真人各一行，E 本人也计入 known，不再误报名单外。

param(
    [string]$Owner = "di4bianjie",
    [string]$Repo  = "gravity"
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root ".git"))) {
    Write-Error "没在 $root 找到 .git，请把脚本放在仓库的 tools/ 下。"
    exit 1
}
Set-Location $root

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Gravity · 成员接受情况 只读查询 v3（不会改动仓库 / 组织 di4bianjie）" -ForegroundColor Cyan
Write-Host " 脚本路径：$PSCommandPath" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "仓库：$Owner/$Repo`n"

# ---- 名单（一人一行，共 5 位）----
# 权限页的 Vertin / LiuHaoyu_LITTLEFOX 是显示名，不是账号，不再单列、不再提示移除。
$mainUsers = @("zhumohan632-rgb", "haoyuliu109", "2641215315-hub", "davidggg314")
$roster = @(
    @{ Role = "A"; Name = "朱墨涵"; User = "zhumohan632-rgb";   Kind = "主账号(显示名 Vertin)" },
    @{ Role = "B"; Name = "刘昊昱"; User = "haoyuliu109";        Kind = "主账号(显示名 LiuHaoyu_LITTLEFOX)" },
    @{ Role = "C"; Name = "练晓莹"; User = "2641215315-hub";     Kind = "主账号" },
    @{ Role = "D"; Name = "官文婧"; User = "davidggg314";        Kind = "主账号" },
    @{ Role = "E"; Name = "刘慧";   User = "zhiyuanqing";        Kind = "仓库主-无需邀请" }
)

# ---- 读 token（不回显、不落盘）----
Write-Host "请粘贴 Personal Access Token（输入不会显示，也不会保存）：" -ForegroundColor Cyan
Write-Host "只读查询只需 repo 权限，不需要 workflow；30 天有效即可。" -ForegroundColor DarkGray
$secure = Read-Host -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if ([string]::IsNullOrWhiteSpace($token)) {
    Write-Error "没有读到 token，已退出（仓库没有被改动）。"
    exit 1
}
$token = $token.Trim()

$api = "https://api.github.com"
$headers = @{
    "Authorization" = "Bearer $token"
    "User-Agent"    = "gravity-members-check"
    "Accept"        = "application/vnd.github+json"
}

function Clean([string]$s) {
    # 兜底：任何报错文本里都不允许出现 token 明文
    return ($s -replace 'ghp_[A-Za-z0-9]+', '<redacted>' -replace 'github_pat_[A-Za-z0-9_]+', '<redacted>')
}

function Invoke-Gh {
    param([string]$Path)
    $r = Invoke-WebRequest -Method Get -Uri "$api$Path" -Headers $headers `
        -UseBasicParsing -TimeoutSec 25
    return ($r.Content | ConvertFrom-Json)
}

$lines = New-Object System.Collections.Generic.List[string]
function Emit([string]$s, [string]$color = "Gray") {
    Write-Host $s -ForegroundColor $color
    $lines.Add($s)
}

# ---- 1. 登录账号 ----
try {
    $probe = Invoke-WebRequest -Uri "$api/user" -Headers $headers -UseBasicParsing -TimeoutSec 25
    $me = ($probe.Content | ConvertFrom-Json).login
    $scopes = [string]$probe.Headers["X-OAuth-Scopes"]
    Emit ("[1/4] 登录账号：$me ；token 权限：" + $(if ($scopes) { $scopes } else { "(响应头未返回 scopes)" })) "Green"
    # Owner 现在是组织名 di4bianjie，token 属于个人账号 zhiyuanqing，两者本来就不相等；
    # 只要 token 是 E 本人（组织 Owner）的，就能读到组织仓库的成员列表。
    if ($me -ne "zhiyuanqing") {
        Emit ("     注意：这把 token 属于 $me，不是 E 的账号 zhiyuanqing；可能读不到组织仓库成员列表。") "Yellow"
    }
}
catch {
    Write-Warning ("登录校验失败：" + (Clean $_.Exception.Message))
    Write-Warning "多半是 token 复制不全 / 已撤销 / 已过期。重新生成一把（勾 repo）再试。"
    exit 1
}

# ---- 2. 仓库可见性 ----
try {
    $repoInfo = Invoke-Gh "/repos/$Owner/$Repo"
    $vis = if ($repoInfo.private) { "Private（私有，搜索框搜不到属正常）" } else { "Public（公开）" }
    Emit ("[2/4] 仓库 https://github.com/$Owner/$Repo ：$vis") "Green"
}
catch {
    Write-Warning ("读取仓库信息失败：" + (Clean $_.Exception.Message))
    Write-Warning "常见原因：登录错账号、token 没有 repo 权限、或仓库还未转移到组织（临时用 -Owner zhiyuanqing 查旧地址）。"
    exit 1
}

# ---- 3. 已接受 / 待接受 ----
$accepted = @()
$pending  = @()
try {
    $accepted = @(Invoke-Gh "/repos/$Owner/$Repo/collaborators?per_page=100")
}
catch {
    Write-Warning ("读取已接受协作者失败：" + (Clean $_.Exception.Message))
}
try {
    $pending = @(Invoke-Gh "/repos/$Owner/$Repo/invitations?per_page=100")
}
catch {
    Write-Warning ("读取待接受邀请失败：" + (Clean $_.Exception.Message))
}

$accNames = @($accepted | ForEach-Object { $_.login })
$penNames = @($pending  | ForEach-Object { $_.invitee.login })

Emit "" "Gray"
Emit ("[3/4] 已接受 " + $accNames.Count + " 人；待接受 " + $penNames.Count + " 人") "Cyan"
foreach ($c in $accepted) {
    $role = if ($c.role_name) { $c.role_name } else { "?" }
    Emit ("     [已接受] " + $c.login + "  (角色: $role)")
}
foreach ($p in $pending) {
    $who = $p.invitee.login
    $when = if ($p.created_at) { $p.created_at } else { "?" }
    Emit ("     [待接受] " + $who + "  (发出时间 $when)") "Yellow"
}

# ---- 4. 对照名单 ----
Emit "" "Gray"
Emit "[4/4] 按 docs/12 名单一一核对：" "Cyan"
$missing = @()
foreach ($r in $roster) {
    $u = $r.User
    if ($r.Kind -eq "仓库主-无需邀请") {
        Emit ("     E  $($r.Name)  $u  仓库主，无需邀请")
        continue
    }
    if ($accNames -contains $u) {
        $state = "已接受"
        $col = "Green"
    }
    elseif ($penNames -contains $u) {
        $state = "待接受（本人去 https://github.com/invitations 点 Accept）"
        $col = "Yellow"
        if ($r.Kind -eq "主账号") { $missing += "$($r.Role) $($r.Name) $u" }
    }
    else {
        $state = "既不在已接受、也不在待接受（可能未邀请或已被移除）"
        $col = "Red"
        if ($r.Kind -eq "主账号") { $missing += "$($r.Role) $($r.Name) $u" }
    }
    Emit ("     $($r.Role)  $($r.Name)  $u  [$($r.Kind)]  ->  $state") $col
}

# 名单外账号核对：E 本人已计入 $known（组织 Owner 必然出现在协作者列表里）。
$known = @($roster | ForEach-Object { $_.User })
$outside = @(($accNames + $penNames) | Where-Object { $_ -and ($known -notcontains $_) } | Sort-Object -Unique)
if ($outside.Count -gt 0) {
    Emit "" "Gray"
    Emit ("     名单外但已在协作者/邀请里：" + ($outside -join ", ")) "Yellow"
    Emit "     请到 https://github.com/$Owner/$Repo/settings/access 人工核对；脚本不会自动删人。" "Yellow"
}
else {
    Emit "" "Gray"
    Emit "     名单外账号：无（页面上的 Vertin / LiuHaoyu_LITTLEFOX 是 A、B 的显示名，不是多余账号，勿删）" "Green"
}

Emit "" "Gray"
if ($missing.Count -eq 0) {
    Emit "结论：A/B/C/D 四位主账号都已接受。下一步核对每个人的角色是否为 Read（组织模式），然后各自 Fork + 发 PR。" "Green"
}
else {
    Emit ("结论：还有 " + $missing.Count + " 位主账号未接受 → " + ($missing -join "；")) "Yellow"
    Emit "     催本人点 Accept invitation；不要重复发邀请，也不要撤销那封 Pending 邀请。" "Yellow"
}
Emit "" "Gray"
Emit "网页复核（不用 token）：https://github.com/$Owner/$Repo/settings/access" "Cyan"
Emit "队员接受入口：https://github.com/invitations" "Cyan"
Emit "本工具只读：没有邀请、撤销、改权限、推送或合并任何东西。" "DarkGray"

# ---- 留痕（不含 token）----
$stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
$header = @(
    "Gravity 成员接受情况 · 实时快照",
    "查询时间：$stamp",
    "仓库：https://github.com/$Owner/$Repo",
    "查询账号：$me",
    "说明：本文件由 tools/check_members.ps1 生成，不含任何 token 或密码。",
    "------------------------------------------------------------"
) -join "`r`n"
$text = $header + "`r`n" + ($lines -join "`r`n") + "`r`n"
$dir = Join-Path $root "evidence"
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$out = Join-Path $dir "成员接受状态_最新.txt"
[IO.File]::WriteAllText($out, $text, (New-Object System.Text.UTF8Encoding($true)))
Write-Host "`n已留痕到：$out" -ForegroundColor Green
Write-Host "用完请到 https://github.com/settings/tokens 把这把 token 删除（Delete）。`n" -ForegroundColor Yellow
