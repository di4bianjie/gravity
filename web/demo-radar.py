# -*- coding: utf-8 -*-
"""
演示脚本：没有硬件时，模拟「两台设备靠近」，让网页雷达上真的出现一个人。

它做的事和 ESP32 板子完全一样：以网关身份向 /api/v1/device/events 上报
「我扫到了某个 beacon 的广播，信号 -55 dBm」。后端据此算出附近匹配。

用法：双击同目录的「一键演示雷达.bat」，或在终端运行
    python demo-radar.py

然后打开网页用下面打印的账号登录，进入「学术雷达」就能看到节点。
Ctrl+C 停止。停止后约 60 秒，节点会自动消失（观测窗口到期）。
"""

import json
import ssl
import sys
import time
import urllib.error
import urllib.request

# Windows 控制台默认 GBK，打印中文会乱码或崩；强制 utf-8（配合 bat 的 chcp 65001）
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

# 已部署后端（preview 域名，CORS 放行 *.page.iflink.tech；sharecode 为兼容旧网关保留，新后端忽略）
BASE = 'https://preview-9cb183b158b82716cbd37195.page.iflink.tech'
SHARECODE = 'QZ3NFC2EWD'
ME = 'demo_me'
PEER = 'demo_peer'
PASSWORD = 'hello123'
TAGS = ['微积分', '深度学习']
RSSI = -55
INTERVAL = 3

# 不走系统代理：本机代理经常失效，直连才稳
_CTX = ssl.create_default_context()
_OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=_CTX),
)


def call(method, path, body=None, token=None, device_token=None):
    url = f'{BASE}{path}'
    url += ('&' if '?' in url else '?') + f'sharecode={SHARECODE}'
    if token:
        url += f'&token={token}'
    data = json.dumps(body, ensure_ascii=False).encode('utf-8') if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    if token:
        req.add_header('Authorization', f'Bearer {token}')
    if device_token:
        req.add_header('X-Device-Token', device_token)
    try:
        with _OPENER.open(req, timeout=20) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        return {'_http_error': e.code, '_body': e.read().decode('utf-8', 'ignore')[:200]}
    except Exception as e:
        return {'_error': str(e)}


def ensure_user(name):
    """注册（已存在就跳过），然后登录并设好标签/公开/同意被发现。"""
    call('POST', '/api/v1/auth/register', {'username': name, 'password': PASSWORD})
    login = call('POST', '/api/v1/auth/login', {'account': name, 'password': PASSWORD})
    token = login.get('access_token')
    if not token:
        raise SystemExit(f'登录失败：{login}')
    call('PUT', '/api/v1/me', {'nickname': name, 'tags': TAGS, 'public': True}, token=token)
    call('PUT', '/api/v1/consent', {'enabled': True}, token=token)
    return token


def main():
    print('正在准备两个账号…')
    token_me = ensure_user(ME)
    token_peer = ensure_user(PEER)

    # 我的设备：网关（负责扫描别人）
    host = call('POST', '/api/v1/devices', {'kind': 'host'}, token=token_me)
    device_token = host.get('device_token')
    if not device_token:
        raise SystemExit(f'网关注册失败：{host}')

    # 对方设备：信标（负责被扫到），每次启动新建一个，避免旧会话过期
    beacon = call('POST', '/api/v1/devices', {'kind': 'beacon'}, token=token_peer)
    did = beacon.get('did')
    if not did:
        raise SystemExit(f'信标注册失败：{beacon}')

    print()
    print('=' * 56)
    print('  准备好了。现在打开网页，用这个账号登录：')
    print(f'    账号：{ME}')
    print(f'    密码：{PASSWORD}')
    print('  进入「学术雷达」，应该能看到 ' + PEER)
    print('=' * 56)
    print()
    print('按 Ctrl+C 停止（停止后约 60 秒节点消失）')
    print()

    session_token = None
    renewed_at = 0
    round_no = 0

    while True:
        try:
            # 广播令牌有效期很短，定期续期
            if time.time() - renewed_at > 30 or not session_token:
                s = call('POST', f'/api/v1/devices/{did}/session', token=token_peer)
                session_token = s.get('token')
                renewed_at = time.time()
                if not session_token:
                    print('  ! 续期失败：', s)
                    time.sleep(INTERVAL)
                    continue

            round_no += 1
            payload = {
                'events': [{
                    'event_id': f'demo-{int(time.time() * 1000)}-{round_no}',
                    'token': session_token,
                    'rssi': RSSI,
                }]
            }
            res = call('POST', '/api/v1/device/events', payload, device_token=device_token)
            if 'accepted' in res:
                n = len(res.get('nodes') or [])
                print(f'  第 {round_no} 次上报：已接收，雷达上 {n} 个节点', end='\r', flush=True)
            else:
                print(f'  第 {round_no} 次上报失败：{res}')
        except KeyboardInterrupt:
            print('\n已停止。')
            return
        except Exception as e:
            print('  出错：', e)
        time.sleep(INTERVAL)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('\n已停止。')
