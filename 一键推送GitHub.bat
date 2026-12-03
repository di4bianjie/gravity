@echo off
chcp 65001 >nul
title Push to GitHub - Gravity
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set "PYEXE=%USERPROFILE%\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PYEXE%" set "PYEXE=python"
"%PYEXE%" -u push-to-github.py
echo.
echo Press any key to close...
pause >nul
