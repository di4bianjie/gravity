import hashlib
import os
import secrets
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import database
from app import create_app
from backup_data import create_snapshot, restore_snapshot
from database import initialize, transaction
from security import digest, register

FIXTURES = os.environ.get('GRAVITY_SPRINT5_FIXTURES')
MIGRATIONS = sorted((database.ROOT / 'migrations').glob('*.sql'))
PRESERVED = ('users', 'devices', 'sessions', 'receipts', 'messages', 'logins')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Phase2AMigrationTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.directory / 'migration.sqlite3'

    def rows(self, query, params=()):
        with transaction(self.path, writing=False) as db:
            return [tuple(row) for row in db.execute(query, params)]

    def fingerprint(self):
        with transaction(self.path, writing=False) as db:
            return '\n'.join(db.iterdump())

    def table_data(self, tables):
        return {table: self.rows(f'SELECT * FROM {table} ORDER BY rowid') for table in tables}

    def verify(self):
        self.assertEqual(self.rows('PRAGMA user_version'), [(9,)])
        self.assertEqual(self.rows('PRAGMA integrity_check'), [('ok',)])
        self.assertEqual(self.rows('PRAGMA foreign_key_check'), [])
        self.assertEqual({row[1] for row in self.rows('PRAGMA index_list(messages)')},
                         {'messages_pair', 'messages_recipient'})
        self.assertEqual({(f[2], f[3], f[4], f[6]) for f in self.rows('PRAGMA foreign_key_list(messages)')},
                         {('users', 'sender_uid', 'id', 'CASCADE'), ('users', 'recipient_uid', 'id', 'CASCADE')})

    def setup_official(self, version):
        files = [file for file in MIGRATIONS if int(file.name.split('_')[0]) <= version]
        with patch('database.Path.glob', return_value=files):
            initialize(self.path)
        with transaction(self.path) as db:
            a = register(db, 'preservedhost', secrets.token_urlsafe(), now=1700000000)
            b = register(db, 'preservedbeacon', secrets.token_urlsafe(), now=1700000000)
            db.execute('UPDATE users SET discover=1,public=1')
            host = db.execute('INSERT INTO devices(uid,kind,host_digest) VALUES(?,?,?)',
                              (a, 'host', digest(secrets.token_urlsafe()))).lastrowid
            beacon = db.execute('INSERT INTO devices(uid,kind) VALUES(?,?)', (b, 'beacon')).lastrowid
            db.execute('INSERT INTO sessions VALUES(?,?,?)', (beacon, digest(secrets.token_hex(16)), 1800000300))
            db.execute('INSERT INTO observed VALUES(?,?,?,?)', (host, beacon, 1800000000, -50))
            db.execute('INSERT INTO receipts VALUES(?,?,?)', (host, 'preserved-event', digest('fixture')))
            db.execute('INSERT INTO logins VALUES(?,?,?)', (digest(secrets.token_urlsafe()), a, 1800000300))
            if version == 8:
                db.execute('INSERT INTO messages(sender_uid,recipient_uid,body,created_at) VALUES(?,?,?,?)',
                           (a, b, 'preserved fixture message', 1800000000))

    def exercise_application(self, phase):
        with TestClient(create_app(self.path, clock=lambda: 1900000000)) as client:
            def call(method, path, status=200, body=None, headers=None):
                resp = client.request(method, '/api/v1' + path, json=body, headers=headers)
                self.assertEqual(resp.status_code, status, f'{method} {path}')
                return resp.json()

            def account(login):
                data = {'login': login, 'password': secrets.token_urlsafe()}
                uid = call('POST', '/auth/register', 201, data)['uid']
                token = call('POST', '/auth/login', body=data)['access_token']
                headers = {'Authorization': 'Bearer ' + token}
                call('PUT', '/me', body={'tags': ['微积分'], 'public': True}, headers=headers)
                call('PUT', '/consent', body={'enabled': True}, headers=headers)
                return uid, headers

            self.assertEqual(call('GET', '/health')['status'], 'ok')
            a, ah = account('phase2amigratea')
            b, bh = account('phase2amigrateb')
            self.assertEqual(call('GET', '/me', headers=ah)['uid'], a)
            host = call('POST', '/devices', 201, {'kind': 'host'}, ah)
            beacon = call('POST', '/devices', 201, {'kind': 'beacon'}, bh)['did']
            session = call('POST', f'/devices/{beacon}/session', headers=bh)['token']
            device = {'X-Device-Token': host['device_token']}
            event = {'events': [{'event_id': 'legacy-on-new-schema', 'token': session, 'rssi': -50}]}
            result = call('POST', '/device/events', body=event, headers=device)
            self.assertEqual(result['accepted'], 1)
            self.assertEqual(result['nodes'], call('GET', '/radar', headers=ah)['nodes'])
            self.assertEqual(result['nodes'][0]['user_id'], b)
            self.assertFalse({'paired_match', 'revocation_generation', 'revocation_outcome'} & result.keys())
            notice = result['feedback']['notifications'][0]['notification_id']
            self.assertEqual(call('POST', f'/device/notifications/{notice}/ack',
                                  body={'state': 'received'}, headers=device)['state'], 'received')
            invite = call('POST', '/contact-requests', 201, {'recipient_uid': b}, ah)
            call('PUT', f"/contact-requests/{invite['id']}",
                 body={'action': 'accept', 'revision': invite['revision']}, headers=bh)
            item = call('POST', '/messages', 201, {'recipient_uid': b, 'body': 'Phase 2A fixture message'}, ah)
            self.assertEqual(call('GET', f'/messages/{a}', headers=bh)['items'][0]['id'], item['id'])
            call('PUT', f'/messages/read/{a}', headers=bh)
            self.assertIsNotNone(call('GET', f'/messages/{b}', headers=ah)['items'][0]['read_at'])
        print(f'MIGRATION {phase}: HTTP startup, account/profile, binding, v1/radar, notification/ACK and chat write/read passed',
              flush=True)

    def test_empty_initialization_and_restart(self):
        initialize(self.path)
        initialize(self.path)
        self.verify()
        self.exercise_application('empty->009')

    def test_official_007_upgrade_preserves_rows(self):
        self.setup_official(7)
        keys = tuple(table for table in PRESERVED if table != 'messages') + ('observed',)
        before = self.table_data(keys)
        initialize(self.path)
        self.verify()
        self.assertTrue(self.table_data(keys) == before, 'official 007 data changed')
        self.exercise_application('official 007->009')

    def test_official_008_upgrade_and_snapshot_restore(self):
        self.setup_official(8)
        before = self.table_data((*PRESERVED, 'observed'))
        original = self.path
        snapshot = self.directory / 'snapshot'
        create_snapshot(original, snapshot)
        self.path = self.directory / 'restored.sqlite3'
        self.assertEqual(restore_snapshot(snapshot, self.path)['status'], 'restored')
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])
        initialize(self.path)
        self.verify()
        self.assertTrue(self.table_data((*PRESERVED, 'observed')) == before, 'official 008 data changed')
        self.exercise_application('official 008 snapshot->restore->009')
        with transaction(original, writing=False) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 8)

    def copy_sprint(self, filename):
        self.assertTrue(FIXTURES, 'GRAVITY_SPRINT5_FIXTURES is required for historical copies')
        original = Path(FIXTURES) / filename
        self.assertTrue(original.is_file(), 'historical fixture missing')
        self.assertFalse(any(original.with_name(filename+suffix).exists() for suffix in ('-wal', '-shm', '-journal')))
        original_sha = sha(original)
        shutil.copyfile(original, self.path)
        self.assertEqual(sha(self.path), original_sha)
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])
        self.assertEqual(self.rows("SELECT name FROM sqlite_schema WHERE name='messages'"), [])
        return original, original_sha

    def migrate_sprint(self, filename):
        original, original_sha = self.copy_sprint(filename)
        keys = tuple(table for table in PRESERVED if table != 'messages')
        before = self.table_data(keys)
        order = self.rows("""SELECT o.host,o.session_digest,s.did,s.until_s,'archived',o.generation,o.revoked
            FROM paired_observation_order o JOIN sessions s ON s.digest=o.session_digest ORDER BY o.host,o.session_digest""")
        self.assertTrue(order)
        initialize(self.path)
        self.verify()
        self.assertTrue(self.table_data(keys) == before, 'historical business rows changed')
        mapped = self.rows("SELECT * FROM managed_device_sessions ORDER BY host,session_digest")
        self.assertTrue(mapped == order, 'historical order failed identity or generation check')
        self.assertEqual(self.rows('SELECT count(*) FROM managed_device_pairs'), [(0,)])
        self.assertEqual(self.rows("""SELECT count(*) FROM observed o JOIN managed_device_sessions m
            ON o.host=m.host AND o.beacon=m.beacon WHERE m.state='archived'"""), [(0,)])
        self.assertEqual(sha(original), original_sha)
        counts = ', '.join(f'{table}={len(rows)}' for table, rows in before.items())
        print(f'MIGRATION {filename}: 008 Sprint 5->009, source SHA-256={original_sha}, '
              f'preserved {counts}, archived_order={len(order)}, integrity=ok fk=0', flush=True)
        self.exercise_application(filename)

    @unittest.skipUnless(FIXTURES, 'historical Sprint 5 paths supplied during local acceptance only')
    def test_sprint5_lab_database_copy(self):
        self.migrate_sprint('sprint5-lab.sqlite3')

    @unittest.skipUnless(FIXTURES, 'historical Sprint 5 paths supplied during local acceptance only')
    def test_sprint5_rgb_human_database_copy(self):
        self.migrate_sprint('sprint5-rgb-human.sqlite3')

    @unittest.skipUnless(FIXTURES, 'historical Sprint 5 paths supplied during local acceptance only')
    def test_fail_after_sprint5_mapping_rolls_back_schema_data_and_version(self):
        original, original_sha = self.copy_sprint('sprint5-lab.sqlite3')
        before = self.fingerprint()
        actual_archive = database._archive_sprint5

        def fail_after_archive(db):
            actual_archive(db)
            raise RuntimeError('injected failure after mapping')

        with patch('database._archive_sprint5', side_effect=fail_after_archive):
            with self.assertRaisesRegex(RuntimeError, 'injected failure'):
                initialize(self.path)
        self.assertTrue(self.fingerprint() == before, 'rollback left partial structure or data')
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])
        self.assertEqual(sha(original), original_sha)
        initialize(self.path)
        self.verify()
        print('MIGRATION injected post-mapping failure: full schema + row rollback, retry OK', flush=True)

    def test_unknown_partial_structure_and_mislabel_rejected(self):
        self.setup_official(8)
        with transaction(self.path) as db:
            db.execute('DROP INDEX messages_recipient')
            db.execute('CREATE INDEX messages_recipient ON messages(sender_uid,read_at,created_at)')
        before = self.fingerprint()
        with self.assertRaisesRegex(RuntimeError, '数据库结构'):
            initialize(self.path)
        self.assertTrue(self.fingerprint() == before, 'unknown structure was modified')
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])
        print('MIGRATION unknown same-name wrong index: rejected at version 008, unchanged', flush=True)

    def test_unknown_mixed_008_refused_and_duplicate_migration_numbers_refused(self):
        self.setup_official(8)
        with transaction(self.path) as db:
            db.execute(database.SPRINT5_ORDER)
        with self.assertRaisesRegex(RuntimeError, '数据库结构'):
            initialize(self.path)
        duplicate = self.directory / '008_device_revocation.sql'
        duplicate.write_text(database.SPRINT5_ORDER, encoding='utf-8')
        with patch('database.Path.glob', return_value=[*MIGRATIONS, duplicate]):
            with self.assertRaisesRegex(RuntimeError, '编号重复'):
                initialize(self.path)
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])

    def test_lock_busy_leaves_copy_unchanged_then_retries(self):
        self.setup_official(8)
        with transaction(self.path):
            with self.assertRaises(sqlite3.OperationalError) as error:
                initialize(self.path)
            self.assertEqual(error.exception.sqlite_errorname, 'SQLITE_BUSY')
        self.assertEqual(self.rows('PRAGMA user_version'), [(8,)])
        initialize(self.path)
        self.verify()
        print('MIGRATION writer lock: SQLITE_BUSY, version unchanged, retry OK', flush=True)
