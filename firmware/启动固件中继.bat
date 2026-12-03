@echo off
REM Gravity firmware bridge - forwards board requests to the public backend
REM Keep this file PURE ASCII (see start-all.bat note about cmd GBK mangling).
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set PYTHONUTF8=1

set "PYEXE=%USERPROFILE%\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PYEXE%" set "PYEXE=python"

echo Starting firmware bridge on port 9000...
echo Keep this window open while the board is running.
echo.
"%PYEXE%" -u firmware-bridge.py
set RC=%ERRORLEVEL%
if not "%RC%"=="0" (
  echo.
  echo [ERROR] exit code %RC%
  echo Python not found or script failed. Edit PYEXE in this file if needed.
)
echo.
echo Press any key to close...
pause >nul
