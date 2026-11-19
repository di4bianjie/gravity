param([int]$Port = 8000, [string]$BindAddress = '0.0.0.0')
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
if ($env:GRAVITY_DB) {
    $configuredDb = [System.IO.Path]::GetFullPath($env:GRAVITY_DB)
    $safeRoot = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd('\') + '\'
    if (-not $configuredDb.StartsWith($safeRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw '独立开发版拒绝连接目录外的 GRAVITY_DB。请清除该环境变量，或先按 README 备份并恢复到本目录。'
    }
}
$pythonPath = Join-Path $projectRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $pythonPath)) { throw '请先运行 setup.ps1 安装依赖。' }
if ($Port -ne 8000) { throw '项目固定使用 8000；端口冲突请先确认占用服务，不切换其他端口。' }
$localPath = Join-Path $projectRoot '.local'
New-Item -ItemType Directory -Path $localPath -Force | Out-Null
$metadataPath = Join-Path $localPath 'server.json'
if (Test-Path -LiteralPath $metadataPath) {
    $saved = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
    $existing = Get-Process -Id $saved.process_id -ErrorAction SilentlyContinue
    if ($existing -and $existing.StartTime.ToUniversalTime().Ticks -eq ([datetime]$saved.started_at).ToUniversalTime().Ticks) {
        throw "本项目已有进程 $($saved.process_id)，请先运行 stop.ps1。"
    }
}
$probe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Parse($BindAddress), $Port)
try {
    $probe.Server.ExclusiveAddressUse = $true
    $probe.Start()
} catch { throw "${BindAddress}:$Port 无法监听（可能已被占用），请检查端口占用；确认是旧项目服务后，使用其 stop.ps1 停止，再重新启动本项目。" }
finally { $probe.Stop() }
$baseInterpreter = & $pythonPath -c 'import sys; print(sys._base_executable)'
if ($LASTEXITCODE -ne 0) { throw 'Python 环境不可用。' }
$runnerPath = Join-Path $projectRoot 'run_server.py'
$stderrPath = Join-Path $localPath 'server.stderr.log'
$server = Start-Process -FilePath $baseInterpreter -ArgumentList @("`"$runnerPath`"", '--host', $BindAddress, '--port', "$Port") -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $localPath 'server.stdout.log') -RedirectStandardError $stderrPath
@{ process_id=$server.Id; started_at=$server.StartTime.ToUniversalTime().ToString('o'); port=$Port; bind_address=$BindAddress } | ConvertTo-Json | Set-Content -LiteralPath $metadataPath -Encoding utf8
$checkHost = if ($BindAddress -eq '0.0.0.0') { '127.0.0.1' } elseif ($BindAddress.Contains(':')) { "[$BindAddress]" } else { $BindAddress }
for ($attempt=0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 200
    $server.Refresh()
    if ($server.HasExited) { throw "服务启动失败，请查看 $stderrPath" }
    try {
        $health = Invoke-RestMethod -Uri "http://${checkHost}:$Port/api/v1/health" -TimeoutSec 1 -NoProxy
        if ($health.service -eq 'gravity-account-api') {
            Write-Output "已启动 PID=$($server.Id)，监听 ${BindAddress}:$Port"
            Write-Output "账号示例：http://${checkHost}:$Port/account-demo/"
            Write-Output "接口文档：http://${checkHost}:$Port/docs"
            return
        }
    } catch { }
}
$server.Refresh()
if (-not $server.HasExited) { $server.Kill(); $server.WaitForExit() }
throw "服务未就绪，已停止本次启动的进程。请查看 $stderrPath"
