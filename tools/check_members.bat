@echo off
rem Gravity - READ-ONLY member invitation status check. Double click this file.
rem It ONLY sends GET requests: no invite, no remove, no push, no merge.
chcp 65001 >nul
setlocal

pushd "%~dp0.." >nul 2>&1
if errorlevel 1 (
  echo [ERROR] cannot enter the repo root. Keep this file in tools/.
  pause
  exit /b 1
)

set "OWNER=%~1"
set "REPO=%~2"
if "%OWNER%"=="" set "OWNER=di4bianjie"
if "%REPO%"=="" set "REPO=gravity"

echo.
echo  ============================================================
echo   Gravity member status check v3  (READ ONLY / org di4bianjie)
echo   If you do NOT see "v3" below, you are running an OLD copy.
echo   Vertin / LiuHaoyu_LITTLEFOX are DISPLAY NAMES, not old accounts.
echo   Repo: %OWNER%/%REPO%
echo   Look at each person's ROLE: it must be "read" in Fork mode.
echo  ============================================================
echo.
echo  Step 1 - generate a token (READ ONLY needs just "repo", NOT workflow):
echo    https://github.com/settings/tokens/new?scopes=repo^&description=gravity-member-check
echo    Tokens (classic) ^> only tick "repo" ^> 30 days ^> Generate token.
echo.
echo  Step 2 - RIGHT-CLICK paste the ghp_ string below, then Enter.
echo    It is NOT shown and NOT saved. Delete it afterwards at
echo    https://github.com/settings/tokens
echo.
echo  No token? Just open this in a browser instead:
echo    https://github.com/%OWNER%/%REPO%/settings/access
echo ------------------------------------------------------------
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0check_members.ps1" -Owner "%OWNER%" -Repo "%REPO%"

echo.
popd
pause
