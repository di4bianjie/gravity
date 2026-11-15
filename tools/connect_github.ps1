# Gravity · 一键连接 GitHub
#
# 做五件事：验证 token → 没有私有库就建一个 → 推送 main 与标签 → 邀请协作者 → 保护 main
# token 只在内存里，不写 .git/config、不写文件、不进日志。
#
# 用法（双击 connect_github.bat 即可）：
#   .\tools\connect_github.ps1 -Owner zhiyuanqing -Repo gravity -Collaborators "user3,user4"
#
# 参数都可省略：Owner 默认 zhiyuanqing，Repo 默认 gravity（实际私有库名），协作者留空表示今天不邀请。

param(
    [string]$Owner = "zhiyuanqing",
    [string]$Repo = "gravity",
    [string]$Collaborators = "",
    [string]$GitName = ""
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

# ---- 定位仓库根 ----
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root ".git"))) {
    Write-Error "没在 $root 找到 .git，请把脚本放在仓库的 tools/ 下。"
    exit 1
}
Set-Location $root

# 版本横幅：旧脚本没有这几行。跑起来先看到它，就不会误执行旧副本。
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Gravity · GitHub 连接脚本 v2（Basic 认证修复 / 2026-11-15）" -ForegroundColor Cyan
Write-Host " 脚本路径：$PSCommandPath" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "仓库：$root`n"

# 双保险：身份没改真名就不要推，否则历史里全是占位名，附件会退回来
$who = (& git config --local --get user.name 2>$null | Out-String).Trim()
if ([string]::IsNullOrWhiteSpace($who) -or $who -eq "Gravity E") {
    Write-Error "提交身份还是占位（$who）。请先双击 tools\set_real_name.bat 改成真名，或在 .bat 里启动本流程。"
    exit 1
}

# ---- 读 token（不回显、不落盘）----
Write-Host "请粘贴 Personal Access Token（输入不会显示，也不会保存）：" -ForegroundColor Cyan
$secure = Read-Host -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if ([string]::IsNullOrWhiteSpace($token)) {
    Write-Error "没有读到 token，已取消。"
    exit 1
}

$headers = @{
    Authorization = "Bearer $token"
    Accept = "application/vnd.github+json"
    "X-GitHub-Api-Version" = "2022-11-28"
    "User-Agent" = "gravity-e-setup"
}
$api = "https://api.github.com"

function Invoke-Gh {
    param([string]$Method, [string]$Path, $Body = $null)
    $params = @{ Method = $Method; Uri = "$api$Path"; Headers = $headers;
                 ContentType = "application/json" }
    if ($null -ne $Body) { $params.Body = ($Body | ConvertTo-Json -Depth 6) }
    return Invoke-RestMethod @params
}

try {
    # ---- 1. 验证 token，并打印它到底有哪些权限 ----
    $me = Invoke-Gh Get "/user"
    $scope = ""
    try {
        $probe = Invoke-WebRequest -Uri "$api/user" -Headers $headers -UseBasicParsing
        $scope = [string]$probe.Headers["X-OAuth-Scopes"]
    }
    catch { $scope = "" }
    $shownScope = if ($scope) { $scope } else { "(响应头无 scopes，按普通 PAT 继续)" }
    Write-Host "[1/5] 已登录为 $($me.login)；token 权限：$shownScope" -ForegroundColor Green
    if ($scope -and $scope -notmatch "repo") {
        Write-Error "这把 token 没有 repo 权限，推代码必然失败。请重新生成并勾选 repo 后重跑。"
        exit 1
    }
    if ($Owner -eq "zhiyuanqing" -and $me.login -ne "zhiyuanqing") {
        Write-Warning "token 属于 $($me.login)，但 Owner 写的是 $Owner。如不对请用 -Owner 指定。"
    }

    # ---- 2. 找出已有仓库（含私有），找不到才新建 ----
    $all = @(Invoke-Gh Get "/user/repos?per_page=100&affiliation=owner")
    $chosen = $null
    $exact = @($all | Where-Object { $_.name -eq $Repo })
    if ($exact.Count -ge 1) {
        $chosen = $exact[0]
    }
    elseif ($all.Count -eq 1) {
        $chosen = $all[0]
        Write-Host "只找到一个仓库 $($chosen.full_name)，自动采用（默认名 $Repo 与实际不同）"
    }
    elseif ($all.Count -gt 1) {
        Write-Host "账号下有多个仓库，请选一个："
        for ($i = 0; $i -lt $all.Count; $i++) {
            $vis = if ($all[$i].private) { "私有" } else { "公开" }
            Write-Host ("  {0}. {1} ({2})" -f ($i + 1), $all[$i].full_name, $vis)
        }
        $pick = Read-Host "输入序号（直接回车则新建 $Repo）"
        if ($pick -match '^\d+$' -and [int]$pick -ge 1 -and [int]$pick -le $all.Count) {
            $chosen = $all[[int]$pick - 1]
        }
    }

    if ($null -eq $chosen) {
        $chosen = Invoke-Gh Post "/user/repos" @{
            name = $Repo
            private = $true
            auto_init = $false
            description = "Gravity · 学术引力实验室 | 东南大学新生团队 | AI 创客大赛"
        }
        Write-Host "[2/5] 已新建私有空库 $($chosen.full_name)" -ForegroundColor Green
    }
    else {
        $Repo = $chosen.name
        $Owner = $chosen.owner.login
        $vis = if ($chosen.private) { "私有" } else { "公开" }
        Write-Host "[2/5] 沿用已有仓库 $($chosen.full_name)（$vis），不覆盖任何内容" -ForegroundColor Green
    }

    # ---- 3. 设置 remote 并推送 ----
    # git push / ls-remote 会把进度写到 stderr；PS 5.1 的 Stop 模式会把 native stderr
    # 误判成致命错误，因此这一段切到 Continue，靠 $LASTEXITCODE 判断成败。
    $ErrorActionPreference = "Continue"
    $url = "https://github.com/$Owner/$Repo.git"
    # 不用 `git remote get-url`：还没设 origin 时会往 stderr 写 "No such remote"
    $current = (& git config --get remote.origin.url 2>$null | Out-String).Trim()
    if ([string]::IsNullOrWhiteSpace($current)) {
        & git remote add origin $url
    }
    elseif ($current -ne $url) {
        Write-Host "原 remote 为 $current，改为 $url"
        & git remote set-url origin $url
    }
    Write-Host "[3/5] remote = $url（地址里不含 token）"

    # git 的 smart HTTP 只认 Basic（用户名任意 + token 当密码）；Bearer 只对 REST API 有效。
    # 同时显式禁用 credential.helper：Windows 的 Git Credential Manager 会另塞一份凭据，
    # 与 extraheader 里的 Authorization 冲突，GitHub 会回 "remote: invalid credentials"。
    # 本机 PortableGit 的 system 级 gitconfig 写死了 credential.helper=manager，
    # 用 -c 追加空值未必压得住，故让本次进程直接忽略 system 配置；
    # GCM_INTERACTIVE=Never 保证万一残留也不会弹浏览器把窗口挂死。
    $env:GIT_CONFIG_NOSYSTEM = "1"
    $env:GCM_INTERACTIVE = "Never"
    $basic = [Convert]::ToBase64String(
        [Text.Encoding]::ASCII.GetBytes("x-access-token:$token"))
    $gitAuth = @(
        "-c", "credential.helper=",
        "-c", "http.extraheader=AUTHORIZATION: basic $basic"
    )
    $helpers = (& git config --get-all credential.helper 2>$null | Out-String).Trim()
    if ($helpers) { Write-Warning "仍有凭据管理器：$helpers（可能干扰推送）" }

    # 先探远端：必须看退出码。认证失败时输出同样是空的，不能误判成「空库」继续推。
    $refs = (& git @gitAuth ls-remote origin 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "读取远端失败（认证或网络）。token 需勾 repo 权限且未过期；若仍失败请检查网络/代理。"
    }
    if (-not [string]::IsNullOrWhiteSpace($refs)) {
        Write-Warning "远端不是空库，已有提交。为避免覆盖他人历史，脚本停止推送。"
        Write-Warning "请先人工审阅：git fetch origin → git log origin/main，再决定 merge 或 rebase。"
        Write-Host "`n远端内容：`n$refs"
        return
    }

    $pushAuth = $gitAuth
    & git @pushAuth push -u origin main
    if ($LASTEXITCODE -ne 0) {
        # 双保险：若 Basic 这条路仍不通，退回 Windows 凭据管理器（浏览器已授权过）
        Write-Warning "Basic 推送失败，改用凭据管理器重试一次（可能再弹浏览器，按提示登录）…"
        $env:GIT_CONFIG_NOSYSTEM = $null
        $env:GCM_INTERACTIVE = $null
        $pushAuth = @()
        & git push -u origin main
        if ($LASTEXITCODE -ne 0) {
            throw "推送 main 失败（Basic 与凭据管理器两条路都不通）"
        }
        Write-Host "[3/5] 已用凭据管理器推送成功" -ForegroundColor Green
    }
    & git @pushAuth push origin v0.1.0-scaffold
    if ($LASTEXITCODE -ne 0) { Write-Warning "标签推送失败（不影响代码）" }
    Write-Host "[3/5] 已推送 main 与标签 v0.1.0-scaffold" -ForegroundColor Green

    # API 段恢复 Stop，让 Invoke-Gh 的失败能被外层 catch 捕获
    $ErrorActionPreference = "Stop"

    # ---- 4. 核对已有协作者，补请剩下的 ----
    $existing = @(Invoke-Gh Get "/repos/$Owner/$Repo/collaborators?per_page=100")
    $names = @($existing | ForEach-Object { $_.login })
    Write-Host "    已有协作者 $($names.Count) 人：$($names -join ', ')"
    $teamSize = 4    # A/B/C/D 四位同学；E 本人是仓库主，不用邀请自己
    $left = $teamSize - $names.Count
    if ($left -gt 0) {
        Write-Host "    按五人团队还差 $left 人（把用户名用 -Collaborators 传进来会自动邀请）"
    }
    else {
        Write-Host "    四位同学都齐了"
    }

    $people = @($Collaborators.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" })
    $todo = @($people | Where-Object { $names -notcontains $_ })
    if ($todo.Count -eq 0) {
        Write-Host "[4/5] 没有需要新邀请的人" -ForegroundColor Green
    }
    else {
        foreach ($u in $todo) {
            try {
                $null = Invoke-Gh Put "/repos/$Owner/$Repo/collaborators/$u" @{ permission = "push" }
                Write-Host "  已邀请 $u"
            }
            catch {
                Write-Warning "邀请 $u 失败：$($_.Exception.Message)。请到 Settings → Collaborators 手动加。"
            }
        }
        Write-Host "[4/5] 协作者处理完毕" -ForegroundColor Green
    }

    # ---- 5. 保护 main ----
    $protection = @{
        required_status_checks = $null
        enforce_admins = $false
        required_pull_request_reviews = @{
            required_approving_review_count = 1
            dismiss_stale_reviews = $true
        }
        restrictions = $null
        required_linear_history = $false
        allow_force_pushes = $false
        allow_deletions = $false
    }
    try {
        $null = Invoke-Gh Put "/repos/$Owner/$Repo/branches/main/protection" $protection
        Write-Host "[5/5] main 已保护：必须 PR + 1 人复核，禁止强推" -ForegroundColor Green
    }
    catch {
        Write-Warning "自动设保护失败（免费私有库常见 403）：$($_.Exception.Message)"
        Write-Warning "手动做：Settings → Branches → Add rule → 勾 Require a pull request + 1 approval"
        Write-Warning "若账号不支持保护，由 E 按 docs/05 的清单人工审核并记在 docs/项目记录.md。"
    }

    # ---- 收尾 ----
    Write-Host "`n完成。当前状态：" -ForegroundColor Cyan
    & git remote -v
    & git log --oneline --decorate -1
    Write-Host "`n下一步：让每人在自己电脑上 clone，并设自己的 git config user.name / user.email。"
    $finalName = (& git config --local --get user.name 2>$null | Out-String).Trim()
    if ($finalName -and $finalName -ne "Gravity E") {
        Write-Host "本地提交身份：$finalName（历史提交已一并改为真名）"
    }
    else {
        Write-Warning "本地身份仍是占位的 Gravity E。请执行：git config user.name `"你的真名`""
    }
}
catch {
    Write-Error "出错了：$($_.Exception.Message)"
    Write-Host "排查顺序：① token 是否勾了 repo 且未过期 ② 网络/代理是否正常 ③ 远端已有他人提交时脚本会主动停下（不是失败）"
    exit 1
}
finally {
    $token = $null
    $secure = $null
    [GC]::Collect()
}
