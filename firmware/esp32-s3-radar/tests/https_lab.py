"""Loopback-only HTTPS proxy, real Phase 2A-1 backend, and transient PKI."""
import argparse
import contextlib
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
import uvicorn

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'backend'))
from app import create_app
from database import transaction
from device_v2 import provision_test_pair

HOSTNAME = 'gravity.test'


def name(cn):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])


def certificate(cn, issuer, key, issuer_key, before, after, ca=False):
    builder = (x509.CertificateBuilder().subject_name(name(cn)).issuer_name(name(issuer))
               .public_key(key.public_key()).serial_number(x509.random_serial_number())
               .not_valid_before(before).not_valid_after(after)
               .add_extension(x509.BasicConstraints(ca=ca, path_length=0 if ca else None), critical=True)
               .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False,
                   key_encipherment=False, data_encipherment=False, key_agreement=False,
                   key_cert_sign=ca, crl_sign=ca, encipher_only=False, decipher_only=False), critical=True))
    if not ca:
        builder = (builder.add_extension(x509.SubjectAlternativeName([x509.DNSName(cn)]), critical=False)
                   .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False))
    return builder.sign(issuer_key, hashes.SHA256())


class Backend(uvicorn.Server):
    ready = None

    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        self.ready.set()


class SecureConnection(http.client.HTTPSConnection):
    def connect(self):
        raw = socket.create_connection(('127.0.0.1', self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except Exception:
            raw.close()
            raise


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def send_fixture(self, status, data, content_type='application/json', length=None, location=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data) if length is None else length))
        self.send_header('Connection', 'close')
        if location:
            self.send_header('Location', location)
        self.end_headers()
        if data:
            self.wfile.write(data)
        self.close_connection = True

    def route(self):
        length = int(self.headers.get('Content-Length', 0))
        if length < 0 or length > 8192:
            self.send_error(413)
            return
        payload = self.rfile.read(length) if length else None
        if self.path == '/fixture/403':
            self.send_fixture(403, b'<html>gateway</html>', 'text/html')
        elif self.path in ('/fixture/429', '/fixture/502'):
            self.send_fixture(int(self.path.rsplit('/', 1)[1]), b'{"error":{"code":"TEMPORARY"}}')
        elif self.path == '/fixture/redirect':
            self.send_fixture(302, b'', location='https://different.test/')
        elif self.path == '/fixture/chunked':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Transfer-Encoding', 'chunked')
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(b'5\r\n{"ok"\r\n6\r\n:true}\r\n0\r\n\r\n')
            self.close_connection = True
        elif self.path == '/fixture/truncated':
            self.send_fixture(200, b'{', length=80)
        elif self.path == '/fixture/large':
            self.send_fixture(200, b' ' * 9000)
        elif self.path == '/fixture/slow':
            time.sleep(0.45)
            with contextlib.suppress(OSError):
                self.send_fixture(200, b'{}')
        else:
            headers = {key: self.headers[key] for key in ('Authorization', 'X-Device-Token', 'Content-Type')
                       if key in self.headers}
            with contextlib.closing(http.client.HTTPConnection('127.0.0.1', self.server.backend_port, timeout=5)) as up:
                up.request(self.command, self.path, body=payload, headers=headers)
                response = up.getresponse()
                body = response.read()
                if self.path == '/api/v1/device/events' and self.server.drop_response and response.status == 200:
                    self.server.drop_response = False
                    self.close_connection = True
                    return  # The upstream response has completed, including the SQLite commit.
                self.send_fixture(response.status, body, response.getheader('Content-Type'))

    do_GET = do_POST = do_PUT = route


class HttpsLab(unittest.TestCase):
    native = None

    @classmethod
    def setUpClass(cls):
        stack = contextlib.ExitStack()
        cls.addClassCleanup(stack.close)
        folder = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix='gravity-https-')))
        cls.database = folder / 'isolated.sqlite3'
        cls.clock = [int(time.time())]
        listener = stack.enter_context(socket.socket())
        listener.bind(('127.0.0.1', 0))
        cls.backend_port = listener.getsockname()[1]
        backend = Backend(uvicorn.Config(create_app(cls.database, clock=lambda: cls.clock[0]),
                                         log_level='error', access_log=False, ws='none'))
        backend.ready = threading.Event()
        worker = threading.Thread(target=backend.run, kwargs={'sockets': [listener]}, daemon=True)
        worker.start()

        def stop_backend():
            backend.should_exit = True
            worker.join(8)
            if worker.is_alive():
                raise RuntimeError('isolated backend did not exit')

        stack.callback(stop_backend)
        if not backend.ready.wait(8) or not backend.started:
            raise RuntimeError('isolated backend did not start')
        now = dt.datetime.now(dt.timezone.utc)
        day = dt.timedelta(days=1)
        roots = {}
        for cn in ('gravity lab root', 'other lab root'):
            key = ec.generate_private_key(ec.SECP256R1())
            roots[cn] = key
            pem = certificate(cn, cn, key, key, now-10*day, now+10*day, ca=True)
            pem_file = folder / f'{cn}.pem'
            pem_file.write_bytes(pem.public_bytes(serialization.Encoding.PEM))
        cls.root = folder / 'gravity lab root.pem'
        cls.servers = {}
        for kind, hostname, issuer, before, after in (
            ('trusted', HOSTNAME, 'gravity lab root', -1, 1),
            ('untrusted', HOSTNAME, 'other lab root', -1, 1),
            ('wrong-host', 'other.test', 'gravity lab root', -1, 1),
            ('expired', HOSTNAME, 'gravity lab root', -5, -1),
            ('future', HOSTNAME, 'gravity lab root', 1, 5),
        ):
            key = ec.generate_private_key(ec.SECP256R1())
            leaf = certificate(hostname, issuer, key, roots[issuer], now+before*day, now+after*day)
            chain = folder / f'{kind}.pem'
            private = folder / f'{kind}.key'
            chain.write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
            with os.fdopen(os.open(private, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600), 'wb') as file:
                file.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                             serialization.NoEncryption()))
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.minimum_version = context.maximum_version = ssl.TLSVersion.TLSv1_2
            context.load_cert_chain(chain, private)
            # Wrap each accepted socket in its own worker so a bad handshake cannot stop the listener.
            class HttpsServer(ThreadingHTTPServer):
                def finish_request(self, request, address):
                    with self.tls_context.wrap_socket(request, server_side=True) as secure:
                        super().finish_request(secure, address)

                def handle_error(self, request, address):
                    if not isinstance(sys.exc_info()[1], (ssl.SSLError, OSError)):
                        super().handle_error(request, address)

            server = HttpsServer(('127.0.0.1', 0), Handler)
            server.tls_context = context
            server.backend_port = cls.backend_port
            server.drop_response = False
            threading.Thread(target=server.serve_forever, daemon=True).start()
            stack.callback(server.server_close)
            stack.callback(server.shutdown)
            cls.servers[kind] = server

    def request(self, path, method='GET', body=None, headers=None, kind='trusted', timeout=2):
        context = ssl.create_default_context(cafile=self.root)
        context.minimum_version = context.maximum_version = ssl.TLSVersion.TLSv1_2
        port = self.servers[kind].server_port
        with contextlib.closing(SecureConnection(HOSTNAME, port=port, context=context, timeout=timeout)) as client:
            data = json.dumps(body) if body is not None else None
            extra = {'Content-Type': 'application/json'} if data else {}
            client.request(method, path, body=data, headers={**extra, **(headers or {})})
            response = client.getresponse()
            return response.status, response.headers, response.read()

    def json(self, path, method='GET', body=None, headers=None, expected=200):
        status, response_headers, data = self.request('/api/v1' + path, method, body, headers)
        self.assertEqual(status, expected)
        self.assertEqual(response_headers.get_content_type(), 'application/json')
        return json.loads(data)

    def test_https_health(self):
        self.assertEqual(self.json('/health')['service'], 'gravity-account-api')

    def test_wrong_ca_name_expired_future(self):
        for kind, expected in (('untrusted', 20), ('wrong-host', 62), ('expired', 10), ('future', 9)):
            with self.subTest(kind=kind):
                with self.assertRaises(ssl.SSLCertVerificationError) as error:
                    self.request('/api/v1/health', kind=kind)
                self.assertEqual(error.exception.verify_code, expected)
                print(f'WORKSTATION TLS {kind} rejected, OpenSSL verify_code={expected}', flush=True)

    def test_real_paired_upload_clear_and_lost_response(self):
        def participant():
            account = {'login': 'lab' + secrets.token_hex(5), 'password': secrets.token_urlsafe()}
            self.json('/auth/register', 'POST', account, expected=201)
            user = self.json('/auth/login', 'POST', account)
            auth = {'Authorization': 'Bearer ' + user['access_token']}
            self.json('/me', 'PUT', {'tags': ['微积分'], 'public': True}, auth)
            self.json('/consent', 'PUT', {'enabled': True}, auth)
            return auth

        a, b = participant(), participant()
        h = self.json('/devices', 'POST', {'kind': 'host'}, a, 201)['did']
        beacon = self.json('/devices', 'POST', {'kind': 'beacon'}, b, 201)['did']
        with transaction(self.database) as db:
            pair = provision_test_pair(db, h, beacon, self.clock[0], 600)
        radio = {'X-Device-Token': pair['device_token']}
        event = {'events': [{'event_id': 'https-lost', 'generation': 7, 'token': pair['session_token'], 'rssi': -55}]}
        denied = self.json('/device/events', 'POST', event, {'X-Device-Token': secrets.token_urlsafe()}, 401)
        self.assertEqual(denied['error']['code'], 'DEVICE_UNAUTHORIZED')
        self.servers['trusted'].drop_response = True
        with self.assertRaises(http.client.RemoteDisconnected):
            self.json('/device/events', 'POST', event, radio)
        start = self.clock[0]
        self.clock[0] += 2
        retry = self.json('/device/events', 'POST', event, radio)
        self.assertEqual((retry['accepted'], retry['paired_match'], retry['ttl_seconds']), (0, True, 58))
        with transaction(self.database, writing=False) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM receipts WHERE host=?', (h,)).fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT seen FROM observed WHERE host=?', (h,)).fetchone()[0], start)
        self.assertEqual(len(self.json('/radar', headers=a)['nodes']), 1)
        clear = {'events': [], 'revocation': {'token': pair['session_token'], 'generation': 7}}
        for outcome in ('applied', 'already_revoked'):
            reply = self.json('/device/events', 'POST', clear, radio)
            self.assertEqual((reply['revocation_generation'], reply['revocation_outcome']), (7, outcome))
        repeat = self.json('/device/events', 'POST', event, radio)
        self.assertEqual((repeat['paired_match'], repeat['ttl_seconds']), (False, 0))
        self.assertEqual(self.json('/radar', headers=a)['nodes'], [])
        print('WORKSTATION HTTPS 401, committed lost reply, exact retry/TTL, CLEAR and radar removal passed', flush=True)

    def test_gateway_status_redirect_chunked_truncated_length_slow(self):
        for expected in (403, 429, 502):
            with self.subTest(status=expected):
                code, headers, _ = self.request(f'/fixture/{expected}')
                self.assertEqual(code, expected)
                self.assertEqual(headers.get_content_type(), 'text/html' if code == 403 else 'application/json')
        redirect, headers, _ = self.request('/fixture/redirect')
        self.assertEqual((redirect, headers['Location']), (302, 'https://different.test/'))
        self.assertEqual(json.loads(self.request('/fixture/chunked')[2]), {'ok': True})
        with self.assertRaises(http.client.IncompleteRead):
            self.request('/fixture/truncated')
        self.assertEqual(len(self.request('/fixture/large')[2]), 9000)
        with self.assertRaises(TimeoutError):
            self.request('/fixture/slow', timeout=0.2)
        print('WORKSTATION HTTPS fixture delivery 403 HTML, 429, 502, 302, chunked, truncated, large, slow passed', flush=True)

    def test_native_mbedtls_with_same_callback(self):
        if self.native is None:
            self.skipTest('native mbedTLS executable not supplied')
        for kind, policy in (('trusted', 'ok'), ('untrusted', 'ca'), ('wrong-host', 'name'),
                             ('expired', 'expired'), ('future', 'future'),
                             ('expired', 'stock'), ('trusted', 'unsynced')):
            with self.subTest(kind=kind, policy=policy):
                completed = subprocess.run([str(self.native), str(self.root), str(self.servers[kind].server_port), policy],
                                           capture_output=True, text=True, timeout=10, check=False)
                self.assertEqual(completed.returncode, 0, completed.stdout + completed.stderr)
                print(completed.stdout.strip(), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native', type=lambda p: Path(p).resolve())
    args, remainder = parser.parse_known_args()
    HttpsLab.native = args.native
    unittest.main(argv=[sys.argv[0], *remainder], verbosity=2)
