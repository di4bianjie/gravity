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
echo Optional: pass extra collaborators as 3rd argument, e.g.
echo   connect_github.bat zhiyuanqing gravity-lab user3,user4,user5
echo.
echo You will be asked to paste a Personal Access Token.
echo It is NOT shown, NOT saved, and NOT sent anywhere except github.com.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0connect_github.ps1" -Owner "%OWNER%" -Repo "%REPO%" -Collaborators "%PEOPLE%"

echo.
pause
