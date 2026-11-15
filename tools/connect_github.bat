@echo off
rem Gravity - one-click GitHub setup. Double click this file.
rem A browser window is NOT needed; you only paste a Personal Access Token here.
chcp 65001 >nul
setlocal

set "OWNER=%~1"
set "REPO=%~2"
set "PEOPLE=%~3"

if "%OWNER%"=="" set "OWNER=zhiyuanqing"
if "%REPO%"=="" set "REPO=gravity-lab"

echo.
echo Owner: %OWNER%   Repo: %REPO%
echo.
echo Step 1 - open this link, it pre-selects the repo permission:
echo   https://github.com/settings/tokens/new?scopes=repo^&description=gravity-setup
echo   Set expiration to 30 days, click Generate token, copy the ghp_ string.
echo.
echo Step 2 - paste it below. It is NOT shown, NOT saved,
echo   and is only sent to github.com.
echo.
echo Optional: pass extra collaborators as 3rd argument, e.g.
echo   connect_github.bat zhiyuanqing gravity-lab user3,user4
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0connect_github.ps1" -Owner "%OWNER%" -Repo "%REPO%" -Collaborators "%PEOPLE%"

echo.
pause
