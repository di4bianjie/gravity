param([string]$Compiler = 'g++')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$json = Join-Path $root '.pio/libdeps/gravity_host/ArduinoJson/src'
if (!(Test-Path -LiteralPath $json)) { throw 'Run pio run -e gravity_host first to install pinned ArduinoJson.' }
$build = Join-Path $root '.pio/offline'
New-Item -ItemType Directory -Path $build -Force | Out-Null
$exe = Join-Path $build 'offline.exe'
& $Compiler '-std=c++11' '-Wall' '-Wextra' '-Werror' '-static' "-I$root/lib/GravityCore/src" "-I$json" "$root/lib/GravityCore/src/GravityCore.cpp" "$PSScriptRoot/offline.cpp" '-o' $exe
if ($LASTEXITCODE -ne 0) { throw 'Offline test compilation failed' }
& $exe
if ($LASTEXITCODE -ne 0) { throw 'Offline tests failed' }
