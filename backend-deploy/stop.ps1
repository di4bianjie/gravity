$ErrorActionPreference = 'Stop'
$metadataPath = Join-Path $PSScriptRoot '.local\server.json'
if (-not (Test-Path -LiteralPath $metadataPath)) { Write-Output '没有本项目的服务进程记录。'; return }
$saved = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
$server = Get-Process -Id $saved.process_id -ErrorAction SilentlyContinue
if (-not $server) { Write-Output '记录中的进程已退出。'; return }
if ($server.StartTime.ToUniversalTime().Ticks -ne ([datetime]$saved.started_at).ToUniversalTime().Ticks) { throw 'PID 已被其他进程复用，未停止该进程。' }
Stop-Process -Id $server.Id
Write-Output "已停止本项目服务 PID=$($server.Id)。数据库与测试配置保留。"
