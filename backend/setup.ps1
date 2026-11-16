param([string]$PythonPath = '', [string]$Wheelhouse = '')
$ErrorActionPreference = 'Stop'
if (-not $PythonPath) {
    $existingPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $existingPython) { $PythonPath = $existingPython }
}
if (-not $PythonPath) {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $candidate = & py -3.12 -c 'import sys; print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0) { $PythonPath = "$candidate".Trim() }
    }
    if (-not $PythonPath -and (Get-Command python -ErrorAction SilentlyContinue)) {
        $candidate = & python -c 'import sys; assert sys.version_info[:2] == (3, 12); print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0) { $PythonPath = "$candidate".Trim() }
    }
}
if (-not $PythonPath) { throw '找不到 Python 3.12，请使用 .\setup.ps1 -PythonPath "Python 3.12 的完整路径"。' }
& $PythonPath -c 'import sys; assert sys.version_info[:2] == (3, 12), "需要 Python 3.12"'
if ($LASTEXITCODE -ne 0) { throw '指定的 Python 不可用或不是 3.12。' }
$venv = Join-Path $PSScriptRoot '.venv'
if (-not (Test-Path -LiteralPath $venv)) {
    & $PythonPath -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw '创建虚拟环境失败。' }
}
$python = Join-Path $venv 'Scripts\python.exe'
$pipArgs = @('-m', 'pip', 'install', '-r', (Join-Path $PSScriptRoot 'requirements-lock.txt'))
if ($Wheelhouse) { $pipArgs += @('--no-index', '--find-links', $Wheelhouse) }
& $python @pipArgs
if ($LASTEXITCODE -ne 0) { throw '依赖安装失败，请检查网络或 pip 镜像配置后重试。' }
Write-Output '环境已准备好。启动：.\start.ps1；测试：.\.venv\Scripts\python.exe -m unittest discover -s tests -v'
