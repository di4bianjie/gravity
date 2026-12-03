# -*- coding: utf-8 -*-
"""
Gravity 实验室 · 一键启动所有本地服务

启动两个常驻进程：
  1. 固件中继  :9000   —— 有硬件时用（ESP32 → 本机 → 公网后端）
  2. 无硬件演示        —— 没硬件时用（模拟两块板子靠近，让网页雷达出人）

两个可以同时开，互不冲突（不同端口、不同账号）。
按 Ctrl+C 或关窗口即全部停止。

用法：双击「一键启动全部.bat」，或 python start-all.py
"""

import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request

# Windows 控制台默认 GBK，直接打印中文会 UnicodeEncodeError 或乱码。
# 强制 utf-8 输出，配合 bat 里的 chcp 65001 使用；真出错也不让程序崩。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

HERE = os.path.dirname(os.path.abspath(__file__))
BRIDGE = os.path.join(HERE, 'firmware', 'firmware-bridge.py')
DEMO = os.path.join(HERE, 'web', 'demo-radar.py')
BACKEND = 'https://gravity-backend.app.workbuddy.host/api/v1/health?sharecode=QZ3NFC2EWD'
FRONTEND = 'https://gravity-lab-18123.app.workbuddy.host/?sharecode=L65IWPI4TR'
BRIDGE_PORT = 9000

# 不继承系统代理：本机代理经常失效，直连更稳
_ENV = {k: v for k, v in os.environ.items()
        if k.lower() not in ('http_proxy', 'https_proxy', 'all_proxy')}
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

procs = []


def line(char='='):
    print(char * 62)


def check_backend():
    try:
        with _OPENER.open(BACKEND, timeout=12) as r:
            import json
            d = json.loads(r.read().decode())
        ok = d.get('status') == 'ok'
        print(f'  后端   : {"正常" if ok else "异常"}  ({d.get("service")} {d.get("version")})')
        return ok
    except Exception as e:
        print(f'  后端   : 连不上  {type(e).__name__}: {e}')
        return False


def check_frontend():
    try:
        req = urllib.request.Request(FRONTEND)
        with _OPENER.open(req, timeout=12) as r:
            return r.status == 200
    except Exception:
        return False


def port_busy(port):
    s = socket.socket()
    s.settimeout(0.6)
    busy = s.connect_ex(('127.0.0.1', port)) == 0
    s.close()
    return busy


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return '127.0.0.1'


def launch(name, script):
    if not os.path.isfile(script):
        print(f'  ! 找不到 {script}')
        return None
    p = subprocess.Popen([sys.executable, script], cwd=os.path.dirname(script), env=_ENV)
    procs.append((name, p))
    return p


def main():
    line()
    print('  Gravity 实验室 · 本地服务启动')
    line()
    print()
    print('  检查线上服务…')
    backend_ok = check_backend()
    front_ok = check_frontend()
    print(f'  前端   : {"可访问" if front_ok else "访问不了（可能网络问题）"}')
    print()
    if not backend_ok:
        print('  ⚠ 后端连不上。中继和演示都会失败，先解决网络再试。')
        print('    如果电脑开着代理软件，请关闭后再运行。')
        print()
        return

    print('  启动服务…')
    if port_busy(BRIDGE_PORT):
        print(f'  中继   : 端口 {BRIDGE_PORT} 已被占用，跳过（可能上次没关）')
    else:
        launch('固件中继', BRIDGE)
        time.sleep(2)
        print(f'  中继   : 已启动，监听 {BRIDGE_PORT}')

    launch('无硬件演示', DEMO)
    time.sleep(2)

    line()
    print('  都起来了。接下来：')
    print()
    print(f'  网页     : {FRONTEND}')
    print('  演示账号 : demo_me / hello123      （无硬件时看雷达用这个登录）')
    print()
    print(f'  板子配置 : #define GRAVITY_BACKEND_URL "http://{lan_ip()}:{BRIDGE_PORT}"')
    print(f'             （填进 firmware/esp32-s3-radar/include/secrets.h）')
    print()
    print('  说明：')
    print('    · 演示账号靠脚本持续上报，页面上的节点约 60 秒不刷新就会消失')
    print('    · 有真板子时，中继负责把板子的请求转到公网后端')
    print('    · 本窗口关闭 = 全部停止')
    line()

    try:
        while True:
            time.sleep(1)
            alive = [(n, p) for n, p in procs if p.poll() is None]
            if not alive:
                print('\n  所有子进程已退出。')
                break
    except KeyboardInterrupt:
        print('\n  收到停止信号…')
    finally:
        for name, p in procs:
            if p.poll() is None:
                p.terminate()
        time.sleep(1)
        for name, p in procs:
            if p.poll() is None:
                p.kill()
        print('  已全部停止。')


if __name__ == '__main__':
    main()
