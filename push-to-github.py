# -*- coding: utf-8 -*-
r"""
一键把本地提交推送到 GitHub（PR #5 的分支）。

为什么需要这个脚本：
  本机 git push 连不上 github.com（超时），但 api.github.com 直连可用。
  本脚本用 GitHub API 逐个提交 blob/tree/commit 完成推送。

用法：
  1. 先在 D:\git\fix 里正常 git add + git commit（可以重复多次）
  2. 双击「一键推送GitHub.bat」，或运行：python push-to-github.py
  3. 脚本会把所有「远程还没有」的本地提交推上去

不需要输入 token，自动从 Windows 凭据库读取。
"""
import base64
import ctypes
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import ssl
from ctypes import wintypes

REPO_DIR = r'D:\git\fix'
OWNER, REPO = '2641215315-hub', 'gravity'
BRANCH = 'feat/c-web-radar-live'
PR_URL = 'https://github.com/di4bianjie/gravity/pull/5'


# ---------- 从 Windows 凭据库读 token（GCM 会卡死，不能走 git credential fill） ----------
def github_token():
    advapi32 = ctypes.WinDLL('advapi32', use_last_error=True)

    class FILETIME(ctypes.Structure):
        _fields_ = [('lo', wintypes.DWORD), ('hi', wintypes.DWORD)]

    class CREDENTIAL(ctypes.Structure):
        _fields_ = [
            ('Flags', wintypes.DWORD), ('Type', wintypes.DWORD),
            ('TargetName', wintypes.LPWSTR), ('Comment', wintypes.LPWSTR),
            ('LastWritten', FILETIME), ('CredentialBlobSize', wintypes.DWORD),
            ('CredentialBlob', ctypes.POINTER(ctypes.c_byte)),
            ('Persist', wintypes.DWORD), ('AttributeCount', wintypes.DWORD),
            ('Attributes', ctypes.c_void_p), ('TargetAlias', wintypes.LPWSTR),
            ('UserName', wintypes.LPWSTR),
        ]

    advapi32.CredReadW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                   ctypes.POINTER(ctypes.POINTER(CREDENTIAL))]
    advapi32.CredReadW.restype = wintypes.BOOL
    ptr = ctypes.POINTER(CREDENTIAL)()
    if not advapi32.CredReadW('git:https://github.com', 1, 0, ctypes.byref(ptr)):
        raise RuntimeError('读不到 GitHub 凭据，请先在浏览器登录一次 GitHub')
    cred = ptr.contents
    token = ctypes.string_at(cred.CredentialBlob, cred.CredentialBlobSize).decode('utf-16-le').rstrip('\x00')
    advapi32.CredFree(ptr)
    return token


TOKEN = github_token()
OPENER = urllib.request.build_opener(
    urllib.request.ProxyHandler({}),  # 直连；本机代理已失效
    urllib.request.HTTPSHandler(context=ssl.create_default_context()),
)


def api(method, path, body=None, tries=4):
    data = json.dumps(body).encode() if body is not None else None
    for i in range(tries):
        req = urllib.request.Request('https://api.github.com' + path, data=data, method=method)
        req.add_header('Authorization', 'Bearer ' + TOKEN)
        req.add_header('Accept', 'application/vnd.github+json')
        if data:
            req.add_header('Content-Type', 'application/json')
        try:
            with OPENER.open(req, timeout=45) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            return {'_err': e.code, '_body': e.read().decode('utf-8', 'ignore')[:250]}
        except Exception:
            time.sleep(min(2 ** i, 6))
    return {'_err': -1}


def git(*args, binary=False):
    p = subprocess.run(['git', '-C', REPO_DIR, *args], capture_output=True)
    if p.returncode != 0:
        raise RuntimeError('git 失败: ' + p.stderr.decode('utf-8', 'ignore')[:250])
    return p.stdout if binary else p.stdout.decode('utf-8', 'ignore')


def main():
    print('=' * 60)
    print('  一键推送 GitHub')
    print('=' * 60)

    ref = api('GET', f'/repos/{OWNER}/{REPO}/git/ref/heads/{BRANCH}')
    if '_err' in ref:
        print('✗ 读远程分支失败:', ref)
        return 1
    remote_sha = ref['object']['sha']
    print('远程分支当前:', remote_sha[:10])

    # 找出本地有、远程没有的提交
    local_log = git('log', '--format=%H', '--reverse').splitlines()
    try:
        ahead = local_log[local_log.index(remote_sha) + 1:]
    except ValueError:
        print('! 本地没有远程提交对象（可能用的是 API 重建的提交），')
        print('  将只推送 HEAD 一个提交。')
        ahead = [local_log[-1]]
    if not ahead:
        print('✓ 没有新提交，已是最新。')
        return 0
    print(f'待推送 {len(ahead)} 个提交')

    parent = remote_sha
    for sha in ahead:
        msg = git('log', '-1', '--format=%B', sha).strip()
        files = [f for f in git('diff', '--name-only', f'{sha}^', sha).splitlines() if f.strip()]
        print(f'\n[{sha[:7]}] {msg.splitlines()[0][:50]} ({len(files)} 文件)')

        tree_sha = api('GET', f'/repos/{OWNER}/{REPO}/git/commits/{parent}')['tree']['sha']
        entries = []
        for path in files:
            blob = git('show', f'{sha}:{path}', binary=True)
            r = api('POST', f'/repos/{OWNER}/{REPO}/git/blobs', {
                'content': base64.b64encode(blob).decode('ascii'), 'encoding': 'base64'})
            if '_err' in r:
                print('  ✗ blob 失败:', path)
                return 1
            entries.append({'path': path, 'mode': '100644', 'type': 'blob', 'sha': r['sha']})
        tree = api('POST', f'/repos/{OWNER}/{REPO}/git/trees',
                   {'base_tree': tree_sha, 'tree': entries})
        if '_err' in tree:
            print('  ✗ tree 失败:', tree)
            return 1
        commit = api('POST', f'/repos/{OWNER}/{REPO}/git/commits',
                     {'message': msg, 'tree': tree['sha'], 'parents': [parent]})
        if '_err' in commit:
            print('  ✗ commit 失败:', commit)
            return 1
        parent = commit['sha']
        print('  ✓', parent[:10])

    upd = api('PATCH', f'/repos/{OWNER}/{REPO}/git/refs/heads/{BRANCH}',
              {'sha': parent, 'force': False})
    if '_err' in upd:
        print('✗ 更新远程分支失败:', upd)
        return 1
    print('\n✓ 推送完成:', parent[:10])

    print('\n等 GitHub 计算合并状态…')
    for _ in range(8):
        time.sleep(6)
        pr = api('GET', '/repos/di4bianjie/gravity/pulls/5')
        if '_err' in pr:
            continue
        m, st = pr.get('mergeable'), pr.get('mergeable_state')
        print(f'  PR #5: mergeable={m} state={st} commits={pr["commits"]}')
        if m is not None:
            break
    print('\nPR:', PR_URL)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        print('✗ 失败:', e)
        sys.exit(1)
