import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from fastapi.testclient import TestClient

from app import create_app
from security import digest


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / 'accounts.sqlite3'
        self.now = 1800000000
        self.app = create_app(self.path, clock=lambda: self.now,
                              allowed_origins=['http://localhost:5173'])
        self.client = TestClient(self.app).__enter__()
        self.account = {'login': 'student', 'password': 'test-password-123'}

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.folder.cleanup()

    def signup_login(self, account=None):
        account = account or self.account
        result = self.client.post('/api/v1/auth/register', json=account)
        self.assertEqual(result.status_code, 201)
        result = self.client.post('/api/v1/auth/login', json=account)
        self.assertEqual(result.status_code, 200)
        return result.json()['access_token']

    def headers(self, token):
        return {'Authorization': 'Bearer ' + token}

    def test_register_login_and_profile_contract(self):
        token = self.signup_login()
        response = self.client.get('/api/v1/me', headers=self.headers(token))
        self.assertEqual(response.status_code, 200)
        expected = {'uid': 1, 'nickname': 'student', 'tags': [], 'public': False, 'discover': False}
        self.assertEqual({key: response.json()[key] for key in expected}, expected)
        self.assertEqual(response.json()['id'], response.json()['uid'])
        self.assertEqual(response.json()['username'], 'student')
        login = self.client.post('/api/v1/auth/login', json=self.account).json()
        self.assertEqual(set(login), {'access_token', 'token_type', 'expires_in'})
        self.assertEqual(login['token_type'], 'bearer')
        self.assertEqual(login['expires_in'], 3600)

    def test_duplicate_and_invalid_credentials(self):
        self.signup_login()
        response = self.client.post('/api/v1/auth/register', json=self.account)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()['error']['code'], 'LOGIN_UNAVAILABLE')
        errors = []
        for login in ['student', 'not-registered']:
            response = self.client.post('/api/v1/auth/login', json={'login': login, 'password': 'incorrect-password'})
            self.assertEqual(response.status_code, 401)
            errors.append(response.json())
        self.assertEqual(errors[0], errors[1])
        self.assertEqual(errors[0]['error']['code'], 'INVALID_LOGIN')

    def test_invalid_fields_and_password_lengths(self):
        for body in [{'login': '', 'password': 'password'},
                     {'login': 'a' * 49, 'password': 'password'},
                     {'login': 'a', 'password': 'short'},
                     {'login': 'a', 'password': 'a' * 129},
                     {'username': 'a', 'password': 'password'},
                     {**self.account, 'uid': 2}]:
            with self.subTest(body_fields=list(body)):
                response = self.client.post('/api/v1/auth/register', json=body)
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json()['error']['code'],
                                 'USER_INVALID_FIELD' if 'username' in body else 'INVALID_REQUEST')

    def test_missing_forged_and_device_credentials_are_rejected(self):
        for headers in [{}, self.headers('forged-token'), {'X-Device-Token': 'not-a-user-token'}]:
            self.assertEqual(self.client.get('/api/v1/me', headers=headers).status_code, 401)

    def test_expiry_at_exact_boundary(self):
        headers = self.headers(self.signup_login())
        self.now += 3599
        self.assertEqual(self.client.get('/api/v1/me', headers=headers).status_code, 200)
        self.now += 1
        self.assertEqual(self.client.get('/api/v1/me', headers=headers).status_code, 401)

    def test_logout_revokes_only_current_session(self):
        first = self.headers(self.signup_login())
        second = self.headers(self.client.post('/api/v1/auth/login', json=self.account).json()['access_token'])
        self.assertEqual(self.client.post('/api/v1/auth/logout', headers=first).json(), {'ok': True})
        self.assertEqual(self.client.get('/api/v1/me', headers=first).status_code, 401)
        self.assertEqual(self.client.get('/api/v1/me', headers=second).status_code, 200)

    def test_two_users_receive_their_own_identity(self):
        first = self.signup_login()
        second = self.signup_login({'login': 'other', 'password': 'other-test-password'})
        a = self.client.get('/api/v1/me', headers=self.headers(first)).json()
        b = self.client.get('/api/v1/me', headers=self.headers(second)).json()
        self.assertNotEqual(a['uid'], b['uid'])
        self.assertEqual(b['nickname'], 'other')
        self.assertEqual(self.client.get('/api/v1/me?uid=' + str(b['uid']), headers=self.headers(first)).json()['uid'], a['uid'])

    def test_restart_preserves_account_and_hashes_not_plaintext(self):
        token = self.signup_login()
        with TestClient(create_app(self.path, clock=lambda: self.now)) as restarted:
            self.assertEqual(restarted.post('/api/v1/auth/login', json=self.account).status_code, 200)
            self.assertEqual(restarted.get('/api/v1/me', headers=self.headers(token)).status_code, 200)
        with closing(sqlite3.connect(self.path)) as db:
            salt, verifier = db.execute('SELECT salt, verifier FROM users').fetchone()
            self.assertEqual(len(salt), 16)
            self.assertNotEqual(verifier, self.account['password'].encode())
            self.assertIsNotNone(db.execute('SELECT 1 FROM logins WHERE digest=?', (digest(token),)).fetchone())
            self.assertIsNone(db.execute('SELECT 1 FROM logins WHERE digest=?', (token,)).fetchone())

    def test_allowed_cors_preflight_and_error_response(self):
        origin = {'Origin': 'http://localhost:5173'}
        response = self.client.options('/api/v1/auth/login', headers={**origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type,authorization'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['access-control-allow-origin'], origin['Origin'])
        self.assertNotIn('access-control-allow-credentials', response.headers)
        response = self.client.get('/api/v1/me', headers=origin)
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.headers['access-control-allow-origin'], origin['Origin'])

    def test_unlisted_cors_origin_is_not_allowed(self):
        response = self.client.options('/api/v1/me', headers={
            'Origin': 'http://unlisted.example', 'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'authorization'})
        self.assertEqual(response.status_code, 400)
        self.assertNotIn('access-control-allow-origin', response.headers)

    def test_cors_config_requires_explicit_origins(self):
        for origin in ['*', 'null', 'http://localhost:5173/', 'http://localhost:5173/path']:
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                create_app(self.path, allowed_origins=[origin])

    def test_demo_assets_and_health(self):
        self.assertEqual(self.client.get('/api/v1/health').json()['service'], 'gravity-account-api')
        html = self.client.get('/account-demo/')
        self.assertEqual(html.status_code, 200)
        self.assertIn('text/html', html.headers['content-type'])
        for asset in ['auth-api.js', 'demo.js']:
            response = self.client.get('/account-demo/' + asset)
            self.assertEqual(response.status_code, 200)
            self.assertIn('javascript', response.headers['content-type'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
