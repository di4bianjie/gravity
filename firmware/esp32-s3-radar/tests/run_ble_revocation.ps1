param([string]$Compiler = 'g++')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$json = Join-Path $root '.pio/libdeps/gravity_host/ArduinoJson/src'
$core = Join-Path $root 'lib/GravityCore/src'
$build = Join-Path $root '.pio/offline'
if (!(Test-Path -LiteralPath $json)) { throw 'Install the pinned ArduinoJson dependency with PlatformIO first.' }
New-Item -ItemType Directory -Path $build -Force | Out-Null
$exe = Join-Path $build 'ble_revocation.exe'
& $Compiler '-std=c++11' '-Wall' '-Wextra' '-Werror' '-static' "-I$core" "-I$json" "$core/GravityCore.cpp" "$core/BleRevocation.cpp" "$PSScriptRoot/ble_revocation.cpp" '-lbcrypt' '-o' $exe
if ($LASTEXITCODE -ne 0) { throw 'BLE revocation compilation failed' }
& $exe
if ($LASTEXITCODE -ne 0) { throw 'BLE revocation tests failed' }
