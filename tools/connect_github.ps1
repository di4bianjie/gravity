# Gravity · 一键连接 GitHub
#
# 【v8r3 / 组织 Fork 模式】仓库归组织 di4bianjie 所有，四位队员只有 Read 角色：
#   做五件事：验证 token → 确认仓库归属 → 推送 main 与标签 → 把 A/B/C/D 设为 Read → 开 Fork 开关
#   token 只在内存里，不写 .git/config、不写文件、不进日志。
#   绝不在组织里自动新建空库：转移没做完就安全地停下并打印网页步骤。
#   v8r3（11-19）：纠正「组织层 Fork 开关无 API、必须网页勾」的错误口径。
#   官方 PATCH /orgs/{org} 的 members_can_fork_private_repositories 可直接设置，
#   GET /orgs/{org} 可回读；脚本现在自动写入并验证，网页入口仅作人工核对备选。
#   v8r2（20:35）：修正「名单外 = zhiyuanqing」误报。E 本人是组织 Owner，必然出现在
#   协作者列表，之前提示「确认是旧号再移除」会诱导把仓库主自己踢掉；现在自动排除。
#   另注：权限页显示的 Vertin / LiuHaoyu_LITTLEFOX 是 A、B 账号的【显示名】，
#   不是旧号、不是多余账号，5 条记录正好 5 个人，谁都不要移除。
# 【v5】token 必须同时有 repo 和 workflow 两个 scope（仓库含 .github/workflows/software-lab.yml）。
# 【v6/v7】分支保护/规则集在 Free 私有库必然 403；学生包认证走不通，已放弃。
#   v8 不再尝试分支保护 —— 队员连 push 权限都没有，比保护 main 更彻底。见 docs/17。
#
# 用法（直接双击桌面 Gravity_一键推送.bat）：
#   .\tools\connect_github.ps1 -Owner di4bianjie -Repo gravity
#
# 参数都可省略：Owner 默认 di4bianjie，Repo 默认 gravity（实际私有库名）；
# Collaborators 默认已带 A/B/C/D 四位同学账号，需要换名单才显式传入（逗号分隔）。

param(
    [string]$Owner = "di4bianjie",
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
Write-Host " Gravity · GitHub 连接脚本 v8r3（组织 Fork 模式 / di4bianjie / 2026-11-19）" -ForegroundColor Cyan
Write-Host " 脚本路径：$PSCommandPath" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "仓库：$root"
Write-Host "目标远端：https://github.com/$Owner/$Repo`n"
Write-Host "Token 必须勾选 repo 和 workflow 两项（仓库含 .github/workflows/）。" -ForegroundColor Yellow
Write-Host "本版不会在组织里新建空库；若尚未完成网页 Transfer，会安全停止。`n" -ForegroundColor Yellow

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
    # 组织仓库的 Owner 是组织名，token 却属于个人账号 zhiyuanqing，
    # 所以不能再用 "$me.login -eq $Owner" 判断。要改权限/开 Fork 必须是 E 本人的 admin token。
    if ($me.login -ne "zhiyuanqing") {
        Write-Error "这把 token 属于 $($me.login)，不是仓库主 zhiyuanqing。改 Read 角色与 Fork 开关需要组织 Owner 权限，请用 zhiyuanqing 的 token 重跑。"
        exit 1
    }

    # ---- 2. 确认仓库归属（组织模式）----
    # 【v8 关键改动】旧逻辑用 /user/repos?affiliation=owner 找库，转移到组织后
    # 组织仓库不在这个列表里，脚本会误判「没有仓库」并 POST /user/repos 新建一个
    # 个人空库 —— 那会把 remote 指到错误的库。现在直接按 owner/repo 精确认库，
    # 找不到就安全地停下，绝不自动新建。
    $inOrg = $false
    $chosen = $null
    try {
        $probeRepo = Invoke-Gh Get "/repos/$Owner/$Repo"
        if ($probeRepo -and $probeRepo.full_name) { $chosen = $probeRepo; $inOrg = $true }
    }
    catch {
        Write-Warning "读取组织仓库 $Owner/$Repo 失败（带 token 仍 404 = 尚未 Transfer）：$($_.Exception.Message)"
    }

    if ($null -eq $chosen) {
        $personal = $null
        try { $personal = Invoke-Gh Get "/repos/zhiyuanqing/$Repo" } catch { }
        if ($personal -and $personal.full_name) {
            if ($personal.owner.login -eq $Owner) {
                # 旧 owner 路径被 GitHub 301 重定向到组织仓库 —— 转移其实已经完成，
                # 只是直接 GET 组织路径那一次因缓存/网络失败。别误判成「还没转移」。
                Write-Host "[2/5] 旧地址已重定向到组织仓库 $($personal.full_name)，按组织模式继续" -ForegroundColor Green
                $chosen = $personal
                $inOrg = $true
            }
            else {
                Write-Warning "============================================================"
                Write-Warning " 仓库还在个人账号 zhiyuanqing/$Repo 下，尚未转移到组织 $Owner。"
                Write-Warning " 本次只把代码推到旧地址（转移后旧 URL 会自动重定向）；"
                Write-Warning " 【不会】设置 Read 角色，【不会】开 Fork 开关，【不会】新建空库。"
                Write-Warning " 请到旧仓库 Settings → General → Danger Zone → Transfer，"
                Write-Warning " New owner 选 $Owner，输入 $Repo 确认，然后重跑本脚本（v8）。"
                Write-Warning "============================================================"
                $chosen = $personal
                $Owner = "zhiyuanqing"
                $inOrg = $false
            }
        }
        else {
            throw "找不到组织仓库 $Owner/$Repo，也找不到个人仓库 zhiyuanqing/$Repo。请先完成网页 Transfer；脚本不会自动新建空库。"
        }
    }
    else {
        $Repo = $chosen.name
        $Owner = $chosen.owner.login
        $vis = if ($chosen.private) { "私有" } else { "公开" }
        Write-Host "[2/5] 沿用组织仓库 $($chosen.full_name)（$vis），不新建、不覆盖" -ForegroundColor Green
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
    $accDetail = @($existing | ForEach-Object { "$($_.login)($($_.role_name))" })
    Write-Host "    已接受 $($names.Count) 人：$($accDetail -join ', ')"
    Write-Host "    待接受 $($pendNames.Count) 人：$($pendNames -join ', ')（需本人去邮箱点 Accept）"
    if ($inOrg) { Write-Host "    组织模式：下面把名单内的人统一设为 Read（不能 push 主仓库，但可 Fork + 发 PR）" -ForegroundColor Yellow }
    # 以「名单」为准，不再按人数猜。名单外的账号（旧号 / 误邀请）只提醒，绝不自动删。
    $expected = @($Collaborators.Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" })
    $missing = @($expected | Where-Object { $allInvited -notcontains $_ })
    if ($missing.Count -gt 0) {
        Write-Host "    名单内还差 $($missing.Count) 人未发出邀请：$($missing -join ', ')（脚本会自动邀请）"
    }
    else {
        Write-Host "    四位同学的邀请都已发出 ✓"
    }
    # v8r2（2026-11-15 20:30）修正误报：组织仓库的协作者列表里必然包含
    # E 本人 zhiyuanqing（组织 Owner，role_name=admin）。之前把它算成「名单外/旧号」
    # 并提示「确认是旧号再移除」，若照做会把仓库主自己踢掉，属于危险误导。
    # 现在把自己永久排除，且警告里明确「绝不要移除 E 本人」。
    $self = @($me.login, "zhiyuanqing") | Select-Object -Unique
    $extra = @($allInvited | Where-Object { $expected -notcontains $_ -and $self -notcontains $_ })
    if ($extra.Count -gt 0) {
        Write-Warning "    名单外但已邀请/已接受：$($extra -join ', ')。请到 https://github.com/$Owner/$Repo/settings/access 人工核对；脚本不会自动删人。"
        Write-Warning "    注意：E 本人 zhiyuanqing 是组织 Owner，属正常条目，绝不要移除。"
    }
    else {
        Write-Host "    名单外账号：无（E 本人 zhiyuanqing 已排除，不是旧号）" -ForegroundColor Green
    }

    $todo = $missing
    # 【2026-11-15 查证 GitHub REST 官方文档 · Add a repository collaborator】
    #   PUT /repos/{owner}/{repo}/collaborators/{username} 的请求体只有 permission 一个参数，
    #   且原文写明 "Only valid on organization-owned repositories"；
    #   合法取值：pull / triage / moderate / push / maintain / admin（+ 组织自定义角色名）。
    #   pull = 标准 Read 角色，push = Write，默认就是 push。
    #   ⚠ "read" / "write" / role_name 都不是合法请求值，写 "read" 会 422；
    #     role_name 只出现在【响应】里（这也是上面 $accDetail 读它的原因）。
    #   个人私有库不接受这些档位，只能给 push。
    $perm = if ($inOrg) { "pull" } else { "push" }

    # 【v8 核心】转移会原样保留协作者（角色仍是 Write），也会保留 pending invitation。
    # 因此不能只处理「名单里还缺的人」，也不能只处理「已接受的人」：
    # 名单内四种状态（已接受 / 待接受 / 未邀请）都必须统一 PUT 成 pull，
    # 否则队员照样能直接 push 主仓库，整个 Fork 方案等于白做。
    # PUT 对已存在者是降权、对 pending 者是改邀请权限、对不存在者是新建邀请，三次都安全。
    $downgraded = 0
    if ($inOrg) {
        foreach ($u in $expected) {
            try {
                $null = Invoke-Gh Put "/repos/$Owner/$Repo/collaborators/$u" @{ permission = $perm }
                $state = if ($names -contains $u) { "已接受 → 降为 Read" }
                         elseif ($pendNames -contains $u) { "待接受 → 邀请权限改为 Read" }
                         else { "已发出邀请（Read）" }
                Write-Host "  ✓ $u：$state" -ForegroundColor Green
                $downgraded++
            }
            catch {
                Write-Warning "  ✗ $u 设置 Read 失败：$($_.Exception.Message)"
                Write-Warning "    请到 https://github.com/$Owner/$Repo/settings/access 把 Role 手动改成 Read。"
            }
        }
        Write-Host "[4/5] 名单内 $downgraded/$($expected.Count) 人已设为 Read（API 值 pull）；名单外账号未改动" -ForegroundColor Green
    }
    else {
        if ($todo.Count -eq 0) {
            Write-Host "[4/5] 名单里没有需要新邀请的人（个人模式，暂不降权）" -ForegroundColor Green
        }
        else {
            foreach ($u in $todo) {
                try {
                    $null = Invoke-Gh Put "/repos/$Owner/$Repo/collaborators/$u" @{ permission = $perm }
                    Write-Host "  已邀请 $u（push；完成 Transfer 后重跑 v8 会自动降为 Read）"
                }
                catch {
                    Write-Warning "邀请 $u 失败：$($_.Exception.Message)。请到 settings/access → Add people 手动加。"
                }
            }
            Write-Host "[4/5] 协作者处理完毕（个人模式，尚未降权）" -ForegroundColor Green
        }
    }

    # ---- 5. Fork PR 模式配置（v8：不再尝试必然 403 的分支保护）----
    # 免费私有库没有 Branch Protection / Rulesets；靠第 4 步的 Read 角色，
    # 队员连主仓库的 push 权限都没有，比「保护 main」更彻底。
    $orgPrivUrl = "https://github.com/organizations/$Owner/settings/member_privileges"
    $repoSetUrl = "https://github.com/$Owner/$Repo/settings"
    if ($inOrg) {
        # 【v8r3 修正】组织层 Fork 开关其实有官方 API：
        #   PATCH /orgs/{org}  body {"members_can_fork_private_repositories": true}
        #   GET   /orgs/{org}  响应里同名布尔字段可读回
        # 旧版误以为「无公开 API、必须本人网页勾」，让 E 白折腾了很久；
        # 实测该组织从 2026-11-15 起就是 true，队员当天已成功 Fork。
        # 现在脚本自动设置 + 回读确认，网页入口只作为人工核对备选。
        try {
            $null = Invoke-Gh Patch "/repos/$Owner/$Repo" @{ allow_forking = $true }
            Write-Host "[5/5] 仓库级 Allow forking 已开启 ✓" -ForegroundColor Green
        }
        catch {
            Write-Warning "[5/5] 仓库级 Allow forking 自动设置失败：$($_.Exception.Message)"
            Write-Warning "     请到 $repoSetUrl → Features → 勾 Allow forking"
        }
        try {
            $org = Invoke-Gh Patch "/orgs/$Owner" @{ members_can_fork_private_repositories = $true }
            $orgAfter = Invoke-Gh Get "/orgs/$Owner"
            if ($orgAfter.members_can_fork_private_repositories -eq $true) {
                Write-Host "[5/5] 组织层 Allow forking of private repositories = True ✓（API 已写入并回读确认）" -ForegroundColor Green
            }
            else {
                Write-Warning "[5/5] 组织层开关回读仍非 true，请到 $orgPrivUrl 人工确认"
            }
        }
        catch {
            Write-Warning "[5/5] 组织层开关自动设置失败：$($_.Exception.Message)"
            Write-Warning "     多为 token 缺 admin:org 权限；可到 $orgPrivUrl 人工勾选："
            Write-Warning "     Settings → Access → Member privileges → Repository forking"
            Write-Warning "     ☑ Allow forking of private repositories → Save"
        }
        Write-Host ""
        Write-Host "    验证清单（docs/17 第 2.6 节）：" -ForegroundColor Cyan
        Write-Host "      1) 换队员账号打开 https://github.com/$Owner/$Repo，应看到 Fork 按钮"
        Write-Host "      2) 队员 Fork 到自己的个人账号，在 fork 里建分支并提交"
        Write-Host "      3) 队员执行 git push https://github.com/$Owner/$Repo.git main"
        Write-Host "         应返回 Permission denied —— 这是服务端强制，不是口头约定"
        Write-Host "      4) 队员能从 fork 开 PR；E 用 Create a merge commit 合并（别用 Squash）"
        Write-Host "    口径：不要说『已启用分支保护』；本方案靠 Read 角色，见 docs/17 第 2.5 节。" -ForegroundColor Yellow
        Write-Host "    桌面入口 Gravity_开Fork开关_双击.bat 可直接打开这两个设置页。" -ForegroundColor Cyan
    }
    else {
        Write-Host "[5/5] 仓库仍在个人账号下，跳过 Read/Fork 配置；完成网页 Transfer 后重跑本脚本（v8）。" -ForegroundColor Yellow
        Write-Host "    转移入口：旧仓库 Settings → General → Danger Zone → Transfer → New owner 选 di4bianjie。" -ForegroundColor Yellow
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
    Write-Host "`n下一步（组织 Fork 模式）：主仓库 https://github.com/$Owner/$Repo"
    Write-Host "  队员各自 Fork 到个人账号 → 在自己的 fork 里设 git config user.name / user.email"
    Write-Host "  → 建 feat 分支提交 → 从 fork 开 PR → 非作者复核 → E 用 Merge Commit 合并。"
    Write-Host "  把 docs/10（可直接转发）发群里；E 每次合并记一行到 docs/项目记录.md。"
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
