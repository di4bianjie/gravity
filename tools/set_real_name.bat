@echo off
rem Gravity - replace the placeholder git identity with a real name.
rem Double click this file, or: set_real_name.bat "Zhang San" zhang@example.com E
chcp 65001 >nul
setlocal

set "NAME=%~1"
set "EMAIL=%~2"
set "ROLE=%~3"
set "NOPAUSE=%~4"

if "%ROLE%"=="" set "ROLE=E"

echo.
echo === Gravity: set real git identity ===
echo This changes user.name / user.email AND rewrites the existing commits
echo so your Git record can be found by --author="your real name".
echo It will NOT touch anything if the remote already has commits.
echo.

if "%NAME%"=="" set /p NAME=Your REAL name (Chinese OK, e.g. Zhang San): 
if "%EMAIL%"=="" set /p EMAIL=Your email: 

if "%NAME%"=="" (
  echo [ERROR] name is required.
  if not "%NOPAUSE%"=="nopause" pause
  exit /b 1
)
if "%EMAIL%"=="" (
  echo [ERROR] email is required.
  if not "%NOPAUSE%"=="nopause" pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set_real_name.ps1" -Name "%NAME%" -Email "%EMAIL%" -Role "%ROLE%"
if errorlevel 1 (
  echo [ERROR] failed. Nothing was pushed.
  if not "%NOPAUSE%"=="nopause" pause
  exit /b 1
)

echo.
if not "%NOPAUSE%"=="nopause" pause
