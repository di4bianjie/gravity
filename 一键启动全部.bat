@echo off
REM Gravity Lab - start all local services
REM Keep this file PURE ASCII: Chinese chars in .bat get mangled by cmd.exe
REM GBK code page and break command parsing (e.g. errors like "'\u8def' is not recognized").
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1

set "PYEXE=%USERPROFILE%\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PYEXE%" set "PYEXE=python"

echo Starting Gravity Lab local services...
echo.
"%PYEXE%" -u start-all.py
set RC=%ERRORLEVEL%
if not "%RC%"=="0" (
  echo.
  echo [ERROR] exit code %RC%
  echo Python not found or script failed. Edit PYEXE in this file if needed.
)
echo.
echo Press any key to close...
pause >nul
