param([Parameter(Mandatory)][string]$Python, [string]$Compiler = 'g++')
$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
$work = Join-Path $project '.pio'
$native = Join-Path $work 'lab-mbedtls'
$deps = Join-Path $work 'lab-env'
New-Item -ItemType Directory -Force $work | Out-Null
if (!(Test-Path (Join-Path $deps 'cryptography'))) {
    & $Python -B -m pip install --target $deps 'cryptography==45.0.7' 'cffi==2.1.1' 'pycparser==3.12'
    if ($LASTEXITCODE -ne 0) { throw 'Test PKI dependency installation failed.' }
}
if (!(Test-Path (Join-Path $native '.git'))) {
    git clone --depth 1 --branch v2.28.7 https://github.com/Mbed-TLS/mbedtls.git $native
    if ($LASTEXITCODE -ne 0) { throw 'Native mbedTLS source download failed.' }
}
$sha = git -C $native rev-parse HEAD
if ($sha -ne '555f84735aecdbd76a566cf087ec8425dfb0c8ab') { throw 'Unexpected native mbedTLS revision.' }
$config = Join-Path $native 'include/mbedtls/config.h'
$text = [IO.File]::ReadAllText($config)
$patched = $text -replace '(?m)^#define MBEDTLS_HAVE_TIME_DATE[ \t\r]*$', '// Native harness: built-in date validation off, matching the ESP archive.'
if ($patched -ne $text) { [IO.File]::WriteAllText($config, $patched) }
$build = Join-Path $native 'native'
& cmake -S $native -B $build -G Ninja '-DCMAKE_POLICY_VERSION_MINIMUM=3.5' '-DENABLE_TESTING=OFF' `
    '-DENABLE_PROGRAMS=OFF' '-DMBEDTLS_FATAL_WARNINGS=OFF' '-DCMAKE_BUILD_TYPE=Release'
if ($LASTEXITCODE -ne 0) { throw 'Native mbedTLS configuration failed.' }
& cmake --build $build -j 8
if ($LASTEXITCODE -ne 0) { throw 'Native mbedTLS build failed.' }
$exe = Join-Path $work 'tls_native.exe'
& $Compiler '-std=c++11' '-Wall' '-Wextra' '-Werror' '-static' "-I$native/include" "-I$project/include" `
    "$PSScriptRoot/tls_native.cpp" "$project/src/TlsDates.cpp" "-L$build/library" `
    '-lmbedtls' '-lmbedx509' '-lmbedcrypto' '-lws2_32' '-lbcrypt' '-o' $exe
if ($LASTEXITCODE -ne 0) { throw 'Native TLS harness did not link.' }
$env:PYTHONPATH = $deps
$env:PYTHONUTF8 = '1'
& $Python -B "$PSScriptRoot/https_lab.py" --native $exe
if ($LASTEXITCODE -ne 0) { throw 'HTTPS lab acceptance failed.' }
