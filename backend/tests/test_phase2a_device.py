import asyncio
import json
import secrets
import socket
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier, Event, Thread

import httpx
import uvicorn
from fastapi.testclient import TestClient

from app import create_app
from database import transaction
from device_v2 import provision_test_pair
from operator_pair import provision, revoke


class DropEventResponse:
    def __init__(self, application):
        self.application = application
        self.drop_next = False

    async def __call__(self, scope, receive, send):
        if self.drop_next and scope.get('path') == '/api/v1/device/events':
            self.drop_next = False

            async def discard(message):
                pass

            await self.application(scope, receive, discard)
            raise ConnectionError('test dropped the committed HTTP response')
        await self.application(scope, receive, send)


class DeviceV2Tests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(folder) / 'devices.sqlite3'
        self.now = 1800000000
        self.application = create_app(self.path, clock=lambda: self.now, matching_version='rules')
        self.transport = DropEventResponse(self.application)
        self.client = self.enterContext(TestClient(self.transport))
        self.aid, self.a = self.user('radarhost')
        self.bid, self.b = self.user('beaconowner')
        self.host = self.call('POST', '/devices', self.a, {'kind': 'host'}, 201)['did']
        self.beacon = self.call('POST', '/devices', self.b, {'kind': 'beacon'}, 201)['did']
        self.pair()

    def call(self, method, path, headers=None, body=None, status=200):
        res = self.client.request(method, '/api/v1' + path, json=body, headers=headers)
        self.assertEqual(res.status_code, status, f'{method} {path}')
        return res.json()

    def user(self, login):
        account = {'login': login, 'password': secrets.token_urlsafe(24)}
        uid = self.call('POST', '/auth/register', body=account, status=201)['uid']
        token = self.call('POST', '/auth/login', body=account)['access_token']
        headers = {'Authorization': 'Bearer ' + token}
        self.call('PUT', '/me', headers, {'tags': ['微积分'], 'public': True})
        self.call('PUT', '/consent', headers, {'enabled': True})
        return uid, headers

    def pair(self, ttl=600):
        with transaction(self.path) as db:
            result = provision_test_pair(db, self.host, self.beacon, self.now, ttl)
        self.radio = {'X-Device-Token': result['device_token']}
        self.session = result['session_token']

    def rows(self, sql, params=()):
        with transaction(self.path, writing=False) as db:
            return [tuple(row) for row in db.execute(sql, params)]

    def observation(self, eid='event-7', generation=7, token=None, rssi=-55):
        return {'events': [{'event_id': eid, 'token': token or self.session,
                            'generation': generation, 'rssi': rssi}]}

    def clearance(self, generation=7, token=None):
        return {'events': [], 'revocation': {'token': token or self.session, 'generation': generation}}

    def upload(self, body, radio=None, status=200):
        return self.call('POST', '/device/events', radio or self.radio, body, status)

    def state(self, response, accepted, matches, ttl):
        self.assertEqual(response['accepted'], accepted)
        self.assertIs(response['paired_match'], matches)
        self.assertEqual(response['ttl_seconds'], ttl)
        self.assertEqual(response['feedback'], {'match_count': int(matches), 'led': 'on' if matches else 'off'})
        self.assertEqual([n['user_id'] for n in response['nodes']], [self.bid] if matches else [])

    def assert_clear(self, response, generation, outcome):
        self.state(response, 0, False, 0)
        self.assertEqual(response['revocation_generation'], generation)
        self.assertEqual(response['revocation_outcome'], outcome)

    def test_normal_observation_is_visible_to_user_and_scoped_to_pair(self):
        result = self.upload(self.observation())
        self.state(result, 1, True, 60)
        self.assertEqual(result['nodes'], self.call('GET', '/radar', self.a)['nodes'])
        self.assertEqual(self.rows('SELECT host,beacon,seen,rssi FROM observed'),
                         [(self.host, self.beacon, self.now, -55)])
        self.assertEqual(self.rows('SELECT generation,revoked FROM managed_device_sessions'), [(7, 0)])

    def test_response_lost_after_commit_then_retried(self):
        body = self.observation()
        start = self.now
        self.transport.drop_next = True
        with self.assertRaises(ConnectionError):
            self.upload(body)
        self.assertEqual(self.rows('SELECT seen,rssi FROM observed'), [(start, -55)])
        self.now += 2
        self.state(self.upload(body), 0, True, 58)
        self.assertEqual(self.rows('SELECT seen,rssi FROM observed'), [(start, -55)])
        self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(1,)])
        self.assertEqual(self.rows('SELECT accepted_at,matched_until FROM v2_event_receipts'), [(start, start+60)])

    def test_tcp_disconnect_after_commit_then_retry(self):
        committed, release, started = Event(), Event(), Event()

        async def hold_first_response(scope, receive, send):
            async def output(message):
                if (scope.get('path') == '/api/v1/device/events'
                        and message['type'] == 'http.response.start' and not committed.is_set()):
                    committed.set()
                    await asyncio.to_thread(release.wait, 5)
                await send(message)

            await self.application(scope, receive, output)

        class LoopbackServer(uvicorn.Server):
            async def startup(self, sockets=None):
                await super().startup(sockets=sockets)
                started.set()

        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
            address = ('127.0.0.1', port)
            server = LoopbackServer(uvicorn.Config(hold_first_response, lifespan='on',
                                                   access_log=False, log_level='error', ws='none'))
            worker = Thread(target=server.run, kwargs={'sockets': [listener]}, daemon=True)
            worker.start()
            try:
                self.assertTrue(started.wait(5) and server.started, 'loopback server did not start')
                body = self.observation()
                payload = json.dumps(body).encode()
                head = (f'POST /api/v1/device/events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n'
                        f'X-Device-Token: {self.radio["X-Device-Token"]}\r\nContent-Type: application/json\r\n'
                        f'Content-Length: {len(payload)}\r\nConnection: close\r\n\r\n')
                with socket.create_connection(address, timeout=5) as radio:
                    radio.sendall(head.encode('ascii') + payload)
                    self.assertTrue(committed.wait(5), 'SQLite commit did not reach the HTTP response gate')
                    self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(1,)])
                    radio.shutdown(socket.SHUT_RDWR)
                release.set()
                self.now += 2
                with httpx.Client(base_url=f'http://127.0.0.1:{port}', timeout=5, trust_env=False) as client:
                    replay = client.post('/api/v1/device/events', json=body, headers=self.radio)
                    self.assertEqual(replay.status_code, 200)
                    self.state(replay.json(), 0, True, 58)
                self.assertEqual(self.rows('SELECT seen FROM observed'), [(self.now-2,)])
                self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(1,)])
            finally:
                release.set()
                server.should_exit = True
                worker.join(timeout=5)
                self.assertFalse(worker.is_alive(), 'loopback server did not stop')

    def test_repeat_after_ten_seconds_cannot_extend_original_deadline(self):
        body = self.observation()
        start = self.now
        self.state(self.upload(body), 1, True, 60)
        self.now += 10
        self.state(self.upload(body), 0, True, 50)
        self.assertEqual(self.rows('SELECT seen,rssi FROM observed'), [(start, -55)])
        self.assertEqual(self.rows('SELECT matched_until FROM v2_event_receipts'), [(start+60,)])
        self.assertEqual(self.rows('SELECT count(*) FROM matching_notifications'), [(0,)])

    def test_retry_at_exact_expiry_and_after_expiry_is_off(self):
        body = self.observation()
        self.upload(body)
        self.now += 60
        self.state(self.upload(body), 0, False, 0)
        self.now += 1
        self.state(self.upload(body), 0, False, 0)
        self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(1,)])

    def test_fresh_same_generation_never_extends_old_receipt(self):
        body = self.observation()
        self.upload(body)
        self.now += 50
        self.state(self.upload(self.observation('renewal', rssi=-46)), 1, True, 60)
        self.state(self.upload(body), 0, True, 10)
        self.now += 11
        self.state(self.upload(body), 0, False, 0)
        self.assertEqual(self.rows('SELECT seen,rssi FROM observed'), [(self.now-11, -46)])
        self.assertEqual(self.call('GET', '/radar', self.a)['ttl_seconds'], 49)

    def test_initial_unmatched_receipt_does_not_turn_positive(self):
        self.call('PUT', '/me', self.b, {'public': False})
        body = self.observation()
        self.state(self.upload(body), 1, False, 0)
        self.call('PUT', '/me', self.b, {'public': True})
        self.state(self.upload(body), 0, False, 0)
        self.state(self.upload(self.observation('fresh')), 1, True, 60)

    def test_clear_repeats_and_keeps_old_observation_revoked(self):
        self.upload(self.observation())
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        self.assert_clear(self.upload(self.clearance()), 7, 'already_revoked')
        self.state(self.upload(self.observation()), 0, False, 0)
        self.state(self.upload(self.observation('late-new-id')), 0, False, 0)
        self.assertEqual(self.rows('SELECT generation,revoked FROM managed_device_sessions'), [(7, 1)])
        self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(1,)])
        self.assertEqual(self.rows('SELECT * FROM observed'), [])
        self.assertEqual(self.call('GET', '/radar', self.a)['nodes'], [])

    def test_clear_expires_pending_notification_for_exact_session(self):
        self.upload(self.observation())
        nid = self.upload({'events': []})['feedback']['notifications'][0]['notification_id']
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        error = self.call('POST', f'/device/notifications/{nid}/ack', self.radio, {'state': 'received'}, 409)
        self.assertEqual(error['error']['code'], 'NOTIFICATION_EXPIRED')
        self.assertEqual(self.rows('SELECT state FROM matching_notifications'), [('expired',)])

    def test_clear_before_observation_and_late_old_clear_after_new_generation(self):
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        self.state(self.upload(self.observation()), 0, False, 0)
        self.state(self.upload(self.observation('older', generation=6)), 0, False, 0)
        self.state(self.upload(self.observation('new', generation=8)), 1, True, 60)
        self.now += 5
        self.assert_clear(self.upload(self.clearance()), 7, 'superseded')
        self.assertEqual(self.rows('SELECT generation,revoked FROM managed_device_sessions'), [(8, 0)])
        self.assertEqual(self.rows('SELECT seen FROM observed'), [(self.now-5,)])
        self.assertEqual(self.call('GET', '/radar', self.a)['ttl_seconds'], 55)

    def test_clear_and_new_generation_concurrent_real_transactions(self):
        for generation in range(7, 17, 2):
            with self.subTest(generation=generation):
                self.upload(self.observation(f'older-{generation}', generation))
                barrier = Barrier(2)

                def request(body):
                    barrier.wait(timeout=5)
                    return self.upload(body)

                with ThreadPoolExecutor(max_workers=2) as worker:
                    clearance = worker.submit(request, self.clearance(generation))
                    newer = worker.submit(request, self.observation(f'newer-{generation}', generation+1))
                    result = clearance.result(timeout=10)
                    self.assertIn(result['revocation_outcome'], ('applied', 'superseded'))
                    self.assert_clear(result, generation, result['revocation_outcome'])
                    self.state(newer.result(timeout=10), 1, True, 60)
                self.assertEqual(self.rows('SELECT generation,revoked FROM managed_device_sessions'), [(generation+1, 0)])
                self.assertEqual(self.rows('SELECT count(*) FROM observed'), [(1,)])

    def test_conflicting_id_returns_409_without_partial_mutation(self):
        self.upload(self.observation())
        for change in ({'rssi': -42}, {'generation': 8}):
            error = self.upload(self.observation(**change), status=409)
            self.assertEqual(error['error']['code'], 'EVENT_ID_CONFLICT')
        self.assertEqual(self.rows('SELECT rssi FROM observed'), [(-55,)])
        self.assertEqual(self.rows('SELECT generation,revoked FROM managed_device_sessions'), [(7, 0)])

    def test_other_host_cannot_observe_or_clear_same_users_pair(self):
        other = self.call('POST', '/devices', self.a, {'kind': 'host'}, 201)
        other_radio = {'X-Device-Token': other['device_token']}
        self.upload(self.observation())
        for body in (self.observation('wrong-host'), self.clearance()):
            error = self.upload(body, other_radio, status=403)
            self.assertEqual(error['error']['code'], 'PAIR_SESSION_FORBIDDEN')
            self.assertNotIn('revocation_generation', error)
        self.assertEqual(self.rows('SELECT host FROM observed'), [(self.host,)])

    def test_other_beacon_same_user_cannot_supply_match_to_paired_result(self):
        other = self.call('POST', '/devices', self.b, {'kind': 'beacon'}, 201)['did']
        other_token = self.call('POST', f'/devices/{other}/session', self.b)['token']
        self.upload({'events': [{'event_id': 'legacy', 'token': other_token, 'rssi': -33}]})
        self.upload(self.observation('wrong-beacon', token=other_token), status=403)
        self.upload(self.clearance(token=other_token), status=403)
        self.assertEqual(self.rows('SELECT beacon FROM observed'), [(other,)])
        result = self.upload(self.observation())
        self.state(result, 1, True, 60)
        self.assertEqual(result['nodes'][0]['rssi'], -55)
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        self.assertEqual(self.rows('SELECT beacon FROM observed'), [(other,)])

    def test_sibling_host_match_does_not_drive_scoped_device_response(self):
        sibling = self.call('POST', '/devices', self.a, {'kind': 'host'}, 201)
        pair_result = self.upload(self.observation())
        self.state(pair_result, 1, True, 60)
        beacon = self.call('POST', '/devices', self.b, {'kind': 'beacon'}, 201)['did']
        token = self.call('POST', f'/devices/{beacon}/session', self.b)['token']
        self.upload({'events': [{'event_id': 'legacy', 'token': token, 'rssi': -33}]},
                    {'X-Device-Token': sibling['device_token']})
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        self.state(self.upload(self.observation()), 0, False, 0)
        self.assertEqual(self.call('GET', '/radar', self.a)['nodes'][0]['rssi'], -33)

    def test_session_expiry_and_unknown_clear(self):
        self.pair(ttl=5)
        self.state(self.upload(self.observation()), 1, True, 5)
        self.now += 5
        self.state(self.upload(self.observation('expired', generation=8)), 0, False, 0)
        self.assertEqual(self.call('GET', '/radar', self.a)['nodes'], [])
        self.assert_clear(self.upload(self.clearance()), 7, 'applied')
        error = self.upload(self.clearance(token=secrets.token_hex(16)), status=403)
        self.assertNotIn('revocation_generation', error)

    def test_rotated_session_clear_isolated_and_old_device_credential_revoked(self):
        self.upload(self.observation())
        old, old_radio = self.session, self.radio
        self.pair()
        self.upload(self.observation(), old_radio, status=401)
        self.state(self.upload(self.observation('new-session', generation=8)), 1, True, 60)
        self.state(self.upload(self.observation('retired', token=old)), 0, False, 0)
        self.assert_clear(self.upload(self.clearance(token=old)), 7, 'applied')
        self.assertEqual(self.rows('SELECT state,generation,revoked FROM managed_device_sessions ORDER BY state'),
                         [('current', 8, 0), ('retired', 7, 1)])
        self.assertEqual(self.call('GET', '/radar', self.a)['ttl_seconds'], 60)

    def test_bad_or_expired_device_credential_returns_401(self):
        self.upload(self.observation(), {'X-Device-Token': secrets.token_urlsafe()}, status=401)
        self.now += 1800
        self.upload(self.observation(), status=401)
        self.upload(self.clearance(), status=401)
        self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(0,)])

    def test_either_user_withdrawal_terminates_session_and_cleans_state(self):
        for participant, error_code in ((self.a, 'DISCOVERY_DISABLED'), (self.b, 'PAIR_SESSION_FORBIDDEN')):
            with self.subTest(error_code=error_code):
                self.pair()
                self.upload(self.observation(f'consent-{error_code}'))
                self.call('PUT', '/consent', participant, {'enabled': False})
                self.assertEqual(self.rows('SELECT * FROM observed'), [])
                self.assertEqual(self.rows('SELECT count(*) FROM managed_device_pairs'), [(0,)])
                self.assertEqual(self.rows('SELECT count(*) FROM sessions'), [(0,)])
                self.assertEqual(self.upload(self.clearance(), status=403)['error']['code'], error_code)
                self.call('PUT', '/consent', participant, {'enabled': True})
                self.upload(self.observation('after-reenable'), status=403)

    def test_v1_cannot_bypass_managed_session_or_reuse_same_host_event_id(self):
        body = self.observation()
        v1 = {'events': [{k: v for k, v in body['events'][0].items() if k != 'generation'}]}
        self.assertEqual(self.upload(v1)['accepted'], 0)
        self.assertEqual(self.rows('SELECT count(*) FROM observed'), [(0,)])
        self.upload(body)
        self.upload(self.clearance())
        self.upload(v1, status=409)
        v1['events'][0]['event_id'] = 'no-downgrade'
        self.assertEqual(self.upload(v1)['accepted'], 0)
        self.assertEqual(self.rows('SELECT count(*) FROM observed'), [(0,)])
        self.call('POST', f'/devices/{self.beacon}/session', self.b, status=409)

    def test_schema_is_strict_and_union_members_are_disjoint(self):
        valid = self.observation()['events'][0]
        for invalid in (
            {'events': [{**valid, 'generation': g}]} for g in (None, 0, 2**32, '7', True, -7)
        ):
            self.upload(invalid, status=422)
        bad_payloads = [
            {'events': [{**valid, 'rssi': '-55'}]}, {'events': [valid, valid]},
            {'events': [valid, {k: v for k, v in valid.items() if k != 'generation'}]},
            {**self.clearance(), 'events': [valid]}, {'events': [], 'revocation': None},
            {'events': [], 'extra': 1}, {'events': [{**valid, 'extra': 1}]},
            {'revocation': self.clearance()['revocation']},
            {'events': [], 'revocation': {**self.clearance()['revocation'], 'generation': '7'}},
        ]
        for invalid in bad_payloads:
            self.upload(invalid, status=422)
        raw = self.client.get('/openapi.json').json()
        body = raw['paths']['/api/v1/device/events']['post']['requestBody']['content']['application/json']['schema']
        self.assertEqual({model['$ref'].rsplit('/', 1)[-1] for model in body['anyOf']},
                         {'Batch', 'PairedObservation', 'PairedClear'})
        self.assertEqual(self.rows('SELECT count(*) FROM receipts'), [(0,)])

    def test_operator_provision_and_revoke_without_overwriting_file(self):
        out = self.path.with_name('delivery.json')
        provision(self.path, self.host, self.beacon, 30, out)
        self.assertTrue(out.is_file())
        with self.assertRaises(FileExistsError):
            provision(self.path, self.host, self.beacon, 30, out)
        delivery = json.loads(out.read_text(encoding='utf-8'))
        self.now = delivery['session_expires_at'] - 30
        radio = {'X-Device-Token': delivery['device_token']}
        self.state(self.upload(self.observation(token=delivery['session_token']), radio), 1, True, 30)
        revoke(self.path, self.host, self.beacon)
        self.upload(self.clearance(token=delivery['session_token']), radio, status=401)
        self.assertEqual(self.rows('SELECT * FROM observed'), [])

    def test_provision_refuses_same_owner_wrong_role_and_missing_consent(self):
        own_beacon = self.call('POST', '/devices', self.a, {'kind': 'beacon'}, 201)['did']
        for host, beacon in ((self.host, own_beacon), (self.beacon, self.host)):
            with self.assertRaises(ValueError), transaction(self.path) as db:
                provision_test_pair(db, host, beacon, self.now, 30)
        self.call('PUT', '/consent', self.b, {'enabled': False})
        with self.assertRaises(ValueError), transaction(self.path) as db:
            provision_test_pair(db, self.host, self.beacon, self.now, 30)
        self.assertEqual(self.rows('SELECT * FROM managed_device_pairs'), [])
