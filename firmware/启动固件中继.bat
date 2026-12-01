@echo off
chcp 65001 >nul
title Gravity 固件中继（板子 → 公网后端）
echo.
echo  这个窗口负责把板子的请求转到公网后端。
echo  保持它开着，关掉板子就断线了。
echo.
cd /d "%~dp0"
python firmware-bridge.py
if errorlevel 1 (
  echo.
  echo  没找到 python 命令。可用完整路径运行：
  echo  "C:\Users\练晓莹\.workbuddy\binaries\python\versions\3.13.12\python.exe" firmware-bridge.py
)
echo.
pause
