@echo off
rem Gravity - export personal Git record (Windows shortcut)
rem Skips the PowerShell execution-policy prompt that blocks .ps1 double-click.
chcp 65001 >nul
setlocal

set "NAME=%~1"
set "ROLE=%~2"

if "%NAME%"=="" set /p NAME=Your full name (must match "git config user.name"): 
if "%ROLE%"=="" set /p ROLE=Role (A/B/C/D/E): 

if "%NAME%"=="" (
  echo [ERROR] name is required. Example: export_git_record.bat "Zhang San" B
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0export_git_record.ps1" -Name "%NAME%" -Role "%ROLE%"

echo.
pause
