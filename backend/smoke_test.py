"""Real TCP HTTP checks; temporary database and server are cleaned up afterwards."""
import json
import socket
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import uvicorn

from app import create_app


@contextmanager
def running(path):
    sock = socket.socket()
    sock.bind(('127.0.0.1', 0))
    config = uvicorn.Config(create_app(path), log_level='error', access_log=False)
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 8
        while not server.started:
            if not thread.is_alive() or time.monotonic() > deadline:
                raise RuntimeError('Temporary HTTP server did not start')
            time.sleep(.02)
        yield httpx.Client(base_url=f'http://127.0.0.1:{sock.getsockname()[1]}', timeout=5, trust_env=False)
    finally:
        server.should_exit = True
        thread.join(timeout=8)
        sock.close()
        if thread.is_alive():
            raise RuntimeError('Temporary server did not stop')


def main():
    checks = []
    def check(label, result):
        if not result:
            raise AssertionError(label)
        checks.append(label)
    account = {'login': 'http-test', 'password': 'synthetic-http-password'}
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'http.sqlite3'
        with running(path) as client:
            with client:
                check('health', client.get('/api/v1/health').json()['service'] == 'gravity-account-api')
                check('demo HTML', client.get('/account-demo/').status_code == 200)
                check('demo JS', client.get('/account-demo/auth-api.js').status_code == 200)
                preflight = client.options('/api/v1/auth/login', headers={'Origin': 'http://localhost:5173',
                    'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization'})
                check('CORS preflight', preflight.status_code == 200 and preflight.headers.get('access-control-allow-origin') == 'http://localhost:5173')
                check('register', client.post('/api/v1/auth/register', json=account).status_code == 201)
                check('duplicate username', client.post('/api/v1/auth/register', json=account).status_code == 409)
                check('wrong password', client.post('/api/v1/auth/login', json={**account, 'password': 'incorrect-password'}).status_code == 401)
                login = client.post('/api/v1/auth/login', json=account)
                check('login', login.status_code == 200 and login.json()['expires_in'] == 3600)
                headers = {'Authorization': 'Bearer ' + login.json()['access_token']}
                check('current user', client.get('/api/v1/me', headers=headers).json()['nickname'] == account['login'])
                check('unauthorized', client.get('/api/v1/me').status_code == 401)
                check('logout', client.post('/api/v1/auth/logout', headers=headers).status_code == 200)
                check('old token rejected', client.get('/api/v1/me', headers=headers).status_code == 401)
        with running(path) as client:
            with client:
                check('account survives server restart', client.post('/api/v1/auth/login', json=account).status_code == 200)
    print(json.dumps({'status': 'passed', 'transport': 'TCP HTTP, Uvicorn', 'checks': checks,
                      'temporary_database_removed': True, 'servers_stopped': True}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
