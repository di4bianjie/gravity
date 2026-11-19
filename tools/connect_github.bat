@echo off
rem Gravity - one-click GitHub setup. Double click this file.
rem A browser window is NOT needed; you only paste a Personal Access Token here.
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
set "PEOPLE=%~3"

if "%OWNER%"=="" set "OWNER=di4bianjie"
if "%REPO%"=="" set "REPO=gravity"
rem A/B/C/D preloaded: an empty 3rd arg must NOT override the ps1 default.
if "%PEOPLE%"=="" set "PEOPLE=zhumohan632-rgb,haoyuliu109,2641215315-hub,davidggg314"

echo.
echo  ============================================================
echo   Gravity GitHub setup v8r3  (ORG MODE / di4bianjie / Fork PR)
echo   If you do NOT see "v8r3" below, you are running an OLD copy.
echo   Vertin / LiuHaoyu_LITTLEFOX are DISPLAY NAMES, not stray accounts.
echo   BEFORE: the repo must be TRANSFERRED to org di4bianjie.
echo           If not, the script stops safely and creates NOTHING.
echo   THIS RUN: push main + tag, set A/B/C/D to READ,
echo           enable repo-level forking, print the org-level switch link.
echo   Branch protection is NOT used (Free private repo = 403).
echo   Student pack / school email verification FAILED - do NOT retry.
echo  ============================================================
echo.
echo Owner: %OWNER%   Repo: %REPO%
echo.

rem ---- If identity is still the placeholder, fix it BEFORE the first push ----
set "CURNAME="
for /f "delims=" %%i in ('git config --local --get user.name 2^>nul') do set "CURNAME=%%i"
if "%CURNAME%"=="" goto need_identity
if /i "%CURNAME%"=="Gravity E" goto need_identity
goto identity_ok

:need_identity
echo [!] Commit identity is still the placeholder "Gravity E" (or not set).
echo     A Git record exported under your real name would be EMPTY and rejected.
echo     Let's fix it now. This only changes your local repo, nothing is pushed.
echo.
set "REALNAME="
set "REALEMAIL="
set /p "REALNAME=Your REAL name (Chinese OK): "
set /p "REALEMAIL=Your email: "
if "%REALNAME%"=="" goto identity_missing
if "%REALEMAIL%"=="" goto identity_missing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set_real_name.ps1" -Name "%REALNAME%" -Email "%REALEMAIL%" -Role "E"
if errorlevel 1 goto identity_fail
set "CURNAME2="
for /f "delims=" %%i in ('git config --local --get user.name 2^>nul') do set "CURNAME2=%%i"
if "%CURNAME2%"=="" goto identity_fail
if /i "%CURNAME2%"=="Gravity E" goto identity_fail
echo.
echo [OK] Identity is now %CURNAME2%. Remember to commit the regenerated Git record later.
echo.
goto identity_ok

:identity_missing
echo [ERROR] Name/email is required. Nothing was pushed.
pause
exit /b 1

:identity_fail
echo [ERROR] Failed to set the identity. Nothing was pushed.
echo Fallback: open Git Bash and run this, then start this .bat again:
echo   bash tools/set_real_name.sh "YourName" you@example.com E
pause
exit /b 1

:identity_ok
echo Step 1 - open this link; it pre-selects BOTH required scopes:
echo   https://github.com/settings/tokens/new?scopes=repo,workflow^&description=gravity-setup
echo   Tick "repo" AND "workflow". workflow is REQUIRED because this repo
echo   contains .github/workflows/software-lab.yml. Without it GitHub rejects
echo   the push with "without workflow scope". Only these two, nothing else.
echo   Set expiration to 30 days, Generate token, copy the ghp_ string.
echo.
echo Step 2 - paste it below. It is NOT shown, NOT saved,
echo   and is only sent to github.com.
echo.
echo Optional: 3rd arg overrides the collaborator list, e.g.
echo   connect_github.bat di4bianjie gravity "user3,user4"
echo   (A/B/C/D are already preloaded; no argument needed today)
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0connect_github.ps1" -Owner "%OWNER%" -Repo "%REPO%" -Collaborators "%PEOPLE%"

echo.
popd
pause
