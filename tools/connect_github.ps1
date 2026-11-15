# Gravity · 一键连接 GitHub
#
# 做五件事：验证 token → 没有私有库就建一个 → 推送 main 与标签 → 邀请协作者 → 保护 main
# token 只在内存里，不写 .git/config、不写文件、不进日志。
# 【v5】token 必须同时有 repo 和 workflow 两个 scope：仓库含 .github/workflows/software-lab.yml，
#       只勾 repo 会被服务端拒绝推送（2026-11-15 实测）。网址见 .bat 打印的链接。
# 【v6】[5/5] 的 403 是套餐限制（GitHub Free + 私有库不提供分支保护/规则集），
#       不是 token 权限、不是空库、不是脚本写错，重跑不会生效。改为打印准确诊断与三条可行路径。
# 【v7】18:40 学生包（学校邮箱 / Education 认证）确认走不通，不再推荐它。
#       403 诊断改为指向 docs/17 的新三条路：免费组织 + Read + Fork PR（首选）/ 买 Pro / 人工兜底。
#       另修正非 403 分支里「重跑就能补设」的残留误导（Free 私有库仍会 403）。
#
# 用法（直接双击桌面 Gravity_一键推送.bat 或 tools\connect_github.bat 即可）：
#   .\tools\connect_github.ps1 -Owner zhiyuanqing -Repo gravity
#
# 参数都可省略：Owner 默认 zhiyuanqing，Repo 默认 gravity（实际私有库名）；
# Collaborators 默认已带 A/B/C/D 四位同学账号，需要换名单才显式传入（逗号分隔）。

param(
    [string]$Owner = "zhiyuanqing",
    [string]$Repo = "gravity",
    # A/B/C/D 四位同学 2026-11-15 报上来的账号，双击即可自动补邀请。
    # 脚本只加人、不删人；名单外的账号会打印出来提醒人工核对。
    [string]$Collaborators = "zhumohan632-rgb,haoyuliu109,2641215315-hub,davidggg314",
    [string]$GitName = ""
)

# 兼容旧入口：老版 .bat 会显式传 -Collaborators ""，把默认名单覆盖成空，
# 结果「名单外」把全队都算进去，又误报「四位都已发出」。空值一律回落到默认名单。
if ([string]::IsNullOrWhiteSpace($Collaborators)) {
    $Collaborators = "zhumohan632-rgb,haoyuliu109,2641215315-hub,davidggg314"
}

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
Write-Host " Gravity · GitHub 连接脚本 v7（学生包不可用 → docs/17 新三条路 / 2026-11-15）" -ForegroundColor Cyan
Write-Host " 脚本路径：$PSCommandPath" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "仓库：$root`n"
Write-Host "Token 必须勾选 repo 和 workflow 两项（仓库含 .github/workflows/）。`n" -ForegroundColor Yellow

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
    $shownScope = if ($scope) { $scope } else { "(响应头无 scopes，无法提前校验)" }
    Write-Host "[1/5] 已登录为 $($me.login)；token 权限：$shownScope" -ForegroundColor Green
    if ($scope -and $scope -notmatch "repo") {
        Write-Error "这把 token 没有 repo 权限，推代码必然失败。请重新生成并勾选 repo 后重跑。"
        exit 1
    }
    # 【2026-11-15 实测】只勾 repo 会被服务端拒绝：仓库含 .github/workflows/software-lab.yml，
    # 改工作流文件必须额外要 workflow scope，报错是
    # "refusing to allow a Personal Access Token to create or update workflow ... without 'workflow' scope"。
    # 提前在这里拦下，免得三条推送路线白跑一遍才看到原因。
    if ($scope -and $scope -notmatch "workflow") {
        Write-Error "token 缺少 workflow 权限：本仓库含 .github/workflows/software-lab.yml，GitHub 会拒绝推送。请打开 https://github.com/settings/tokens/new?scopes=repo,workflow&description=gravity-setup 重新生成（勾 repo + workflow 两项），再重跑本脚本。"
        exit 1
    }
    if (-not $scope) {
        Write-Warning "没读到 scopes 响应头。若后面报 'without workflow scope'，请按上面的网址重新生成 token。"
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
    # git push 会把进度写到 stderr；PS 5.1 的 Stop 模式会把 native stderr
    # 误判成致命错误，因此这一段切到 Continue，靠 $LASTEXITCODE 判断成败。
    #
    # 【2026-11-15 实测教训】曾用 GIT_CONFIG_NOSYSTEM=1 绕开系统级
    # credential.helper=manager，结果连系统级 http.sslbackend=schannel 一起丢掉，
    # 报 schannel: CRYPT_E_NO_REVOCATION_CHECK，连公开仓库都读不到。
    # 实测：默认配置 ls-remote 公开仓库 ExitCode=0；设了 NOSYSTEM 则 128。
    # 结论：绝不能忽略系统配置；只用 GCM_INTERACTIVE=Never 防弹窗挂死即可，
    # 系统级 manager 只在服务端返回 401 后才会被调用，token 有效时不会触发。
    $ErrorActionPreference = "Continue"
    $env:GIT_CONFIG_NOSYSTEM = $null
    $env:GCM_INTERACTIVE = "Never"
    $env:GIT_TERMINAL_PROMPT = "0"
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
    $basic = [Convert]::ToBase64String(
        [Text.Encoding]::ASCII.GetBytes("x-access-token:$token"))
    $gitAuth = @(
        "-c", "credential.helper=",
        "-c", "http.extraheader=AUTHORIZATION: basic $basic"
    )

    # 统一执行 git：捕获 stdout+stderr 拿到真实报错，输出前把 token / base64 打码。
    # 之前用 2>$null 把错误全吞了，只剩一句「认证或网络」，无法定位；
    # 打码是为了用户截图时不会把明文 token 发出来。
    function Invoke-Git([string[]]$Argv) {
        # native stderr 在 PS 5.1 里会变成 ErrorRecord，直接 Out-String 会带上
        # 「所在位置 行:xxx / CategoryInfo」一堆包装；先转成纯文本再拼接。
        $lines = & git @Argv 2>&1 | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.ToString() }
            else { [string]$_ }
        }
        $code = $LASTEXITCODE
        $raw = ($lines -join "`n")
        $safe = $raw.Replace($token, "***TOKEN***").Replace($basic, "***BASIC***")
        return @{ Code = $code; Text = $safe }
    }

    # 用已经验证能通的 REST API 判断远端是否为空库，替代 git ls-remote。
    # git 探测一旦因证书/网络失败，输出同样是空的，容易被误判成「空库」继续推。
    $ErrorActionPreference = "Stop"
    $remoteBranches = @()
    $rawBranches = ""
    try {
        $remoteBranches = @(Invoke-Gh Get "/repos/$Owner/$Repo/branches?per_page=100")
        $rawBranches = (@($remoteBranches) | ConvertTo-Json -Depth 2 -Compress) -join ""
        if (-not $rawBranches) { $rawBranches = "[]" }
    }
    catch {
        Write-Warning "读取远端分支列表失败（空库常返回 409，按空库继续）：$($_.Exception.Message)"
        $rawBranches = "(读取失败)"
    }
    $branchNames = @($remoteBranches | Where-Object { $_ -and $_.name } | ForEach-Object { $_.name })
    if ($branchNames.Count -gt 0) { Write-Warning "API 报告远端已有分支：$($branchNames -join ', ')。" }
    Write-Host "    远端分支 API 原始返回：$rawBranches"
    # 【v4】不再因为「API 说有分支」就提前 return。
    # 理由：git push 默认拒绝非快进推送，本身就不会覆盖他人历史；提前停止反而在
    # API 返回非分支对象（如空库 409 的响应体）时误判，把真正的推送挡在门外 ——
    # v3 就是这样停在「远端已有分支: 。」（冒号后是空的）。
    # 若远端确有初始化提交，push 会明确报 fetch first / non-fast-forward，
    # 那时按报错做安全合并（fetch + merge --allow-unrelated-histories），绝不强推。
    $ErrorActionPreference = "Continue"

    # 三条认证路径依次尝试，任一成功即停。每条都打印 Git 的原始报错（已打码）。
    $pushOk = $false
    $used = ""
    $authUrl = "https://x-access-token:$token@github.com/$Owner/$Repo.git"

    # A：Basic extraheader，remote 保持干净，push -u 可自然建立 upstream 跟踪
    $rA = Invoke-Git (@($gitAuth) + @("push", "-u", "origin", "main"))
    if ($rA.Code -eq 0) { $pushOk = $true; $used = "A/Basic" }
    else {
        Write-Warning "路线 A（Basic extraheader）失败，Git 原始输出：`n$($rA.Text)"
        # B：把 token 放进 URL。git 会直接采用 URL 里的凭据，不再询问用户名，
        #    也彻底绕开 credential.helper。该 URL 只在内存与本次命令行里，
        #    不写入 .git/config；且 git 自己会在输出中隐藏 URL 的用户信息。
        $rB = Invoke-Git @("-c", "credential.helper=", "push", $authUrl, "main:main")
        if ($rB.Code -eq 0) {
            $pushOk = $true; $used = "B/URL"
            # 建立本地远端跟踪引用（不含任何凭据），让 git branch -vv 能看到 [origin/main]
            & git update-ref refs/remotes/origin/main HEAD 2>$null
            & git branch --set-upstream-to=origin/main main 2>$null | Out-Null
        }
        else {
            Write-Warning "路线 B（URL 内嵌凭据）失败，Git 原始输出：`n$($rB.Text)"
            # C：交回 Windows 凭据管理器 / 浏览器授权
            Write-Warning "最后改用凭据管理器重试（可能弹浏览器，按提示登录）…"
            $env:GCM_INTERACTIVE = $null
            $rC = Invoke-Git @("push", "-u", "origin", "main")
            if ($rC.Code -eq 0) { $pushOk = $true; $used = "C/GCM" }
            else { Write-Warning "路线 C 失败，Git 原始输出：`n$($rC.Text)" }
        }
    }

    if ($pushOk) {
        Write-Host "    推送方式：$used"
        $tagArgs = if ($used -eq "B/URL") {
            @("-c", "credential.helper=", "push", $authUrl, "v0.1.0-scaffold")
        }
        elseif ($used -eq "C/GCM") { @("push", "origin", "v0.1.0-scaffold") }
        else { @($gitAuth) + @("push", "origin", "v0.1.0-scaffold") }
        $rT = Invoke-Git $tagArgs
        if ($rT.Code -ne 0) { Write-Warning "标签推送失败（不影响代码）：`n$($rT.Text)" }

        # API 复核：远端 main 的 sha 必须等于本地 HEAD，这是推送成功最硬的证据
        $ErrorActionPreference = "Stop"
        $localSha = (& git rev-parse HEAD 2>$null | Out-String).Trim()
        $remoteSha = ""
        try { $remoteSha = [string](Invoke-Gh Get "/repos/$Owner/$Repo/commits/main").sha }
        catch { }
        if ($remoteSha -and $remoteSha -eq $localSha) {
            Write-Host "[3/5] 已推送 main 与标签；远端 main = $($localSha.Substring(0,7))，与本地一致 ✓" -ForegroundColor Green
        }
        else {
            Write-Warning "[3/5] 代码已推送，但 API 复核未对上（本地 $($localSha.Substring(0,7)) / 远端 $remoteSha）。请到 GitHub 网页确认。"
        }
    }
    else {
        # 不中断：协作者与分支保护只依赖 REST API，推送失败也先把它们做完
        $errText = ""
        foreach ($v in @("rA", "rB", "rC")) {
            $item = Get-Variable -Name $v -ErrorAction SilentlyContinue
            if ($item -and $item.Value.Text) { $errText += $item.Value.Text + "`n" }
        }
        # 顺序很重要：workflow scope 拒绝也含 "remote rejected"，必须放在非快进判断之前，
        # 否则会被误报成「远端已有提交」，把人引去 fetch / merge。
        if ($errText -match "without 'workflow' scope|workflow.*scope") {
            Write-Warning "[3/5] token 缺少 workflow 权限：仓库含 .github/workflows/software-lab.yml。"
            Write-Warning "请打开 https://github.com/settings/tokens/new?scopes=repo,workflow&description=gravity-setup"
            Write-Warning "重新生成一把（勾 repo + workflow 两项，30 天）后重跑。这是权限问题，不是网络或认证失败。"
        }
        elseif ($errText -match "fetch first|non-fast-forward") {
            Write-Warning "[3/5] 远端有本地没有的提交，被 Git 的非快进保护挡下（保护生效，不是认证失败）。"
            Write-Warning "多半是建库时勾了 Add a README。请把窗口截图发 E，按安全合并处理："
            Write-Warning "  git fetch origin main → git merge --allow-unrelated-histories -X ours FETCH_HEAD → 重跑本脚本"
            Write-Warning "绝不强推，双方提交历史都会保留。"
        }
        else {
            Write-Warning "[3/5] 代码尚未推送（三条认证路径都没通）。上面已打印 Git 原始报错，请把它发给 E。"
        }
    }

    # API 段恢复 Stop，让 Invoke-Gh 的失败能被外层 catch 捕获
    $ErrorActionPreference = "Stop"

    # ---- 4. 核对已有协作者 + 待接受邀请，补请剩下的 ----
    # GitHub 的 collaborators 接口只返回「已接受」的人；待接受的在 invitations 接口。
    # 少算 invitations 会把「已邀请 3 人」误判成「只有 1 人、还差 3 人」，重复发邀请。
    $existing = @(Invoke-Gh Get "/repos/$Owner/$Repo/collaborators?per_page=100")
    $names = @($existing | ForEach-Object { $_.login })
    $pending = @()
    try { $pending = @(Invoke-Gh Get "/repos/$Owner/$Repo/invitations?per_page=100") }
    catch { Write-Warning "读取待接受邀请失败（不影响推送）：$($_.Exception.Message)" }
    $pendNames = @($pending | ForEach-Object { $_.invitee.login })
    $allInvited = @($names + $pendNames | Where-Object { $_ } | Select-Object -Unique)
    Write-Host "    已接受 $($names.Count) 人：$($names -join ', ')"
    Write-Host "    待接受 $($pendNames.Count) 人：$($pendNames -join ', ')（需本人去邮箱点 Accept）"
    # 以「名单」为准，不再按人数猜。名单外的账号（旧号 / 误邀请）只提醒，绝不自动删。
    $expected = @($Collaborators.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" })
    $missing = @($expected | Where-Object { $allInvited -notcontains $_ })
    if ($missing.Count -gt 0) {
        Write-Host "    名单内还差 $($missing.Count) 人未发出邀请：$($missing -join ', ')（脚本会自动邀请）"
    }
    else {
        Write-Host "    四位同学的邀请都已发出 ✓"
    }
    $extra = @($allInvited | Where-Object { $expected -notcontains $_ })
    if ($extra.Count -gt 0) {
        Write-Warning "    名单外但已邀请/已接受：$($extra -join ', ')。请到 https://github.com/$Owner/$Repo/settings/access 人工核对，确认是旧号再移除；脚本不会自动删人。"
    }

    $todo = $missing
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
        $protMsg = $_.Exception.Message
        Write-Warning "[5/5] main 保护未设置成功：$protMsg"

        # 顺便读回仓库可见性，用来区分「套餐限制」和「空库还没有 main 分支」
        $vis = "未知"
        try {
            $repoInfo = Invoke-Gh Get "/repos/$Owner/$Repo"
            $vis = if ($repoInfo.private) { "私有 (private)" } else { "公开 (public)" }
        } catch { }
        Write-Host "    仓库可见性：$vis" -ForegroundColor Yellow

        if ($protMsg -match "Upgrade to GitHub Pro|make this repository public|403|Forbidden") {
            Write-Warning "    这是【套餐限制】，不是 token 权限不够、不是脚本写错、也不是空库。"
            Write-Warning "    GitHub Free + 私有库不提供 Branch Protection / Rulesets，重跑本脚本多少次都不会生效。"
            Write-Warning "    个人账号的私有库协作者也只能被授予 Write，网页里没有 Read 选项，降权这条路同样不通。"
            Write-Host "    学生包（学校邮箱 / Education 认证）已确认走不通，不要再试。当前三条路详见 docs/17_学生包不可用时的替代方案.md：" -ForegroundColor Cyan
            Write-Host "      A' 免费组织 + Read 角色 + Fork 发 PR：零成本、仍私有、服务端强制『队员不能 WRITE』（首选）" -ForegroundColor Cyan
            Write-Host "      C  直接买 GitHub Pro（约 4 USD/月）：地址不变、全队无感，生效后重跑本脚本即可设保护" -ForegroundColor Cyan
            Write-Host "      B  保持私有免费：人工 PR 复核 + 自动告警，E 每次合并记进 docs/项目记录.md（兜底，非系统强制）" -ForegroundColor Cyan
            Write-Host "      改 Public 不推荐：会公开教材 PDF、真名邮箱台账与提交历史" -ForegroundColor Cyan
        }
        else {
            Write-Warning "    多半是 main 还没推上去（空库没有这个分支）。先把代码推上去；但 Free 私有库仍会 403，替代方案见 docs/17。"
        }
        Write-Warning "    手动设置入口：Settings → Branches → Add rule → 勾 Require a pull request before merging + Require approvals(1)"
    }

    # ---- 收尾 ----
    if ($pushOk) {
        Write-Host "`n完成。当前状态：" -ForegroundColor Cyan
    }
    else {
        Write-Host "`n部分完成（代码未推送）。当前状态：" -ForegroundColor Yellow
    }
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
    Write-Host "`n用完请回 GitHub 把这把 token Delete（Revoke）。"
}
catch {
    Write-Error "出错了：$($_.Exception.Message)"
    Write-Host "请把本窗口从上到下的内容截图发给 E（token 已被打码，不会泄露）。"
    exit 1
}
finally {
    $token = $null
    $secure = $null
    [GC]::Collect()
}
