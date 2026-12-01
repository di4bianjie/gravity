@echo off
chcp 65001 >nul
title 让雷达出人（模拟硬件上报）
echo.
echo  这个窗口会模拟"两台设备靠近"，让网页雷达上出现一个人。
echo  保持这个窗口开着，关掉就停止上报（约 60 秒后节点消失）。
echo.
cd /d "%~dp0"
python demo-radar.py
if errorlevel 1 (
  echo.
  echo  没找到 python 命令。请确认电脑装了 Python，或改用完整路径运行：
  echo  "C:\Users\练晓莹\.workbuddy\binaries\python\versions\3.13.12\python.exe" demo-radar.py
)
echo.
pause
