param([string]$Compiler = 'g++')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$json = Join-Path $root '.pio/libdeps/gravity_host/ArduinoJson/src'
$core = Join-Path $root 'lib/GravityCore/src'
$build = Join-Path $root '.pio/offline'
if (!(Test-Path -LiteralPath $json)) { throw 'Build gravity_host to install ArduinoJson first.' }
New-Item -ItemType Directory -Path $build -Force | Out-Null
$exe = Join-Path $build 'host_https.exe'
& $Compiler '-std=c++11' '-Wall' '-Wextra' '-Werror' '-static' "-I$root/include" "-I$core" "-I$json" `
    "$core/GravityCore.cpp" "$core/BleRevocation.cpp" "$root/src/HostHttp.cpp" `
    "$root/src/HostProtocol.cpp" "$PSScriptRoot/host_https.cpp" '-o' $exe
if ($LASTEXITCODE -ne 0) { throw 'Host protocol test did not compile.' }
& $exe
if ($LASTEXITCODE -ne 0) { throw 'Host protocol regression failed.' }
