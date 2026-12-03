# -*- coding: utf-8 -*-
"""
固件联调中继：让「只认 HTTP + 局域网」的 ESP32 固件，直连公网 HTTPS 后端。

为什么要它：
  固件 `ConfigStore::validForHealth()` 只接受 `http://` 且禁止 URL 带 `?`，
  也没有 TLS（用 WiFiClient 而非 WiFiClientSecure）。
  于是它连不上 `https://gravity-backend.app.workbuddy.host`，也带不了 sharecode。

它做什么：
  电脑上监听 0.0.0.0:9000，把固件的 /api/v1/* 请求原样转发到公网后端，
  自动补上 sharecode；并改写 /health 的 service 名字以通过固件的健康检查。
  固件代码一行都不用改。

用法：
  1. 电脑和两块板子连同一个 Wi-Fi
  2. 双击「启动固件中继.bat」（或运行 python firmware-bridge.py）
  3. 记下它打印的「本机地址」，填进固件的 secrets.h：
        #define GRAVITY_BACKEND_URL "http://192.168.x.x:9000"
  4. 烧录后，板子串口应出现 HEALTH healthy=true
  5. 网页那边用公网链接登录，雷达就会显示板子带来的人

Ctrl+C 停止。
"""

import json
import os
import socket
import ssl
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Windows 控制台默认 GBK，打印中文会乱码或崩；强制 utf-8（配合 bat 的 chcp 65001）
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

UPSTREAM = 'https://gravity-backend.app.workbuddy.host'
SHARECODE = 'QZ3NFC2EWD'
PORT = 9000

_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=ssl.create_default_context()),
)

# 固件 health 里写死了检查 service == "gravity-device-api"，
# 而 v0.5.0 后端返回 "gravity-account-api"。这里只在中继层改写，不动两边代码。
SERVICE_ALIAS = 'gravity-device-api'


def local_ip():
    """取本机在局域网里的地址（不是 127.0.0.1）"""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return '127.0.0.1'


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        print('  [%s] %s' % (self.path, fmt % args))

    def _collect_body(self):
        length = int(self.headers.get('Content-Length') or 0)
        return self.rfile.read(length) if length > 0 else None

    def _forward(self, method):
        body = self._collect_body()
        url = UPSTREAM + self.path
        url += ('&' if '?' in url else '?') + f'sharecode={SHARECODE}'
        req = urllib.request.Request(url, data=body, method=method)
        # 转发固件的设备令牌与内容类型，其余头由 urllib 自己生成
        for header in ('X-Device-Token', 'Content-Type'):
            if self.headers.get(header):
                req.add_header(header, self.headers[header])

        try:
            with _OPENER.open(req, timeout=12) as resp:
                raw = resp.read()
                code = resp.status
        except urllib.error.HTTPError as e:
            raw = e.read()
            code = e.code
        except Exception as e:
            print('  ! 上游请求失败:', e)
            self._reply(code=502, payload=json.dumps(
                {'error': {'code': 'BRIDGE_UPSTREAM', 'message': str(e)[:120]}}).encode())
            return

        # /health：把 service 名字换成固件认识的那个
        if '/api/v1/health' in self.path and code == 200:
            try:
                data = json.loads(raw.decode('utf-8'))
                if data.get('service'):
                    data['service'] = SERVICE_ALIAS
                    raw = json.dumps(data, ensure_ascii=False).encode('utf-8')
            except Exception:
                pass

        self._reply(code=code, payload=raw)

    def _reply(self, code, payload):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        # 固件要求 identity framing（固定长度），不能用 chunked
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self._forward('GET')

    def do_POST(self):
        self._forward('POST')

    def do_PUT(self):
        self._forward('PUT')

    def do_DELETE(self):
        self._forward('DELETE')


def main():
    ip = local_ip()
    print('=' * 60)
    print('  Gravity 固件中继已启动')
    print('  转发目标:', UPSTREAM)
    print()
    print('  → 把下面这行填进固件的 include/secrets.h：')
    print(f'      #define GRAVITY_BACKEND_URL "http://{ip}:{PORT}"')
    print()
    print(f'  板子与电脑需在同一个 Wi-Fi；本机地址 {ip}')
    print('  串口看到 HEALTH healthy=true 即表示通了')
    print('=' * 60)
    print()
    server = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止。')
        server.server_close()


if __name__ == '__main__':
    main()
