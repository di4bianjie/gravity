@echo off
chcp 65001 >nul
title Gravity 实验室 · 一键启动
cd /d "%~dp0"
python start-all.py
if errorlevel 1 (
  echo.
  echo  没找到 python 命令。可用完整路径运行：
  echo  "C:\Users\练晓莹\.workbuddy\binaries\python\versions\3.13.12\python.exe" start-all.py
)
echo.
pause
