param([string]$Compiler = 'g++')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$json = Join-Path $root '.pio/libdeps/gravity_host/ArduinoJson/src'
if (!(Test-Path -LiteralPath $json)) { throw 'Build gravity_host first to install pinned ArduinoJson.' }
$build = Join-Path $root '.pio/offline'
New-Item -ItemType Directory -Path $build -Force | Out-Null
# Pin 4 exists only in the fake GPIO test. Firmware needs a verified local pin.
$options = @('-std=c++11', '-Wall', '-Wextra', '-Werror', '-static',
    '-DGRAVITY_FEEDBACK_LED_GPIO=4',
    "-I$PSScriptRoot/feedback_stubs", "-I$root/lib/GravityCore/src", "-I$root/include", "-I$json")
$modes = [ordered]@{
    gpio = '-DGRAVITY_FEEDBACK_LED_ACTIVE_HIGH=1'
    ws2812 = '-DGRAVITY_FEEDBACK_LED_WS2812'
}
foreach ($mode in $modes.GetEnumerator()) {
    $exe = Join-Path $build "physical_feedback_$($mode.Key).exe"
    Write-Output "Physical feedback test mode: $($mode.Key)"
    & $Compiler @options $mode.Value "$root/lib/GravityCore/src/GravityCore.cpp" "$root/src/PhysicalFeedback.cpp" "$root/src/FeedbackLed.cpp" "$PSScriptRoot/physical_feedback.cpp" '-o' $exe
    if ($LASTEXITCODE -ne 0) { throw 'Physical feedback test compilation failed' }
    & $exe
    if ($LASTEXITCODE -ne 0) { throw 'Physical feedback tests failed' }
}
