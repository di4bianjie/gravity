param([string]$PlatformIO = '', [switch]$VerboseBuild)
$ErrorActionPreference = 'Stop'
if (!$PlatformIO) {
    $command = Get-Command pio -ErrorAction SilentlyContinue
    if ($command) { $PlatformIO = $command.Source }
    else { $PlatformIO = Join-Path $env:USERPROFILE '.platformio/penv/Scripts/pio.exe' }
}
$root = Split-Path $PSScriptRoot -Parent
$logDir = Join-Path $root '.pio'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$log = Join-Path $logDir "physical-feedback-ab-build-$timestamp.log"
$buildArgs = @('run', '--project-dir', $root, '-e', 'gravity_host', '-e', 'gravity_beacon')
if ($VerboseBuild) { $buildArgs += '-v' }
& $PlatformIO @buildArgs 2>&1 | Tee-Object -FilePath $log
$result = $LASTEXITCODE
if ($result -eq 0) {
    $artifacts = foreach ($environment in @('gravity_host', 'gravity_beacon')) {
        foreach ($name in @('firmware.bin', 'firmware.elf')) {
            $file = Get-Item -LiteralPath (Join-Path $logDir "build/$environment/$name")
            [pscustomobject]@{
                environment = $environment
                file = $file.Name
                bytes = $file.Length
                sha256 = (Get-FileHash -LiteralPath $file.FullName).Hash
            }
        }
    }
    $artifacts | ConvertTo-Json | Tee-Object -FilePath (Join-Path $logDir "physical-feedback-ab-artifacts-$timestamp.json")
}
exit $result
