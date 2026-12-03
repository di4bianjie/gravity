import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from unittest.mock import patch

from fastapi.testclient import TestClient
from app import create_app
from database import connect, transaction
from security import digest


class BackendTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "test.sqlite3"
        self.now = 1800000000
        self.client = TestClient(create_app(self.path, clock=lambda: self.now, matching_version="legacy"))
        self.client.__enter__()
        self.a = self.participant("a", ["微积分", "深度学习"])
        self.b = self.participant("b", ["calculus", "嵌入式系统"])
        self.c = self.participant("c", ["ML", "微积分"])
        self.gateway = self.call("POST", "/devices", {"kind": "host"}, self.a)
        self.radio = {"X-Device-Token": self.gateway["device_token"]}
        self.beacon = self.call("POST", "/devices", {"kind": "beacon"}, self.b)["did"]
        self.token = self.call("POST", f"/devices/{self.beacon}/session", headers=self.b)["token"]

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.folder.cleanup()

    def call(self, method, path, body=None, headers=None):
        response = self.client.request(method, "/api/v1"+path, json=body, headers=headers)
        self.assertLess(response.status_code, 300, response.text)
        return response.json()

    def participant(self, label, tags):
        account = {"login": label, "password": "synthetic-test-password"}
        self.call("POST", "/auth/register", account)
        key = self.call("POST", "/auth/login", account)["access_token"]
        headers = {"Authorization": "Bearer "+key}
        self.call("PUT", "/me", {"nickname": label, "tags": tags, "public": True}, headers)
        self.call("PUT", "/consent", {"enabled": True}, headers)
        return headers

    def event(self, event_id="one", token=None, rssi=-60):
        return {"event_id": event_id, "token": token or self.token, "rssi": rssi}

    def upload(self, events=None):
        return self.call("POST", "/device/events", {"events": events if events is not None else [self.event()]}, self.radio)

    def nodes(self, headers=None):
        return self.call("GET", "/radar", headers=headers or self.a)["nodes"]

    def test_success_and_feedback(self):
        result = self.upload()
        self.assertEqual(result["accepted"], 1)
        self.assertAlmostEqual(result["nodes"][0]["score"], 1/3)
        self.assertEqual(result["feedback"], {"match_count": 1, "led": "on"})
        self.assertEqual(result["ttl_seconds"], 60)
        self.assertEqual(result["nodes"], self.nodes())

    def test_duplicate_never_refreshes_timestamp_or_ttl(self):
        first = self.upload()
        self.now += 59
        repeat = self.upload()
        self.assertEqual(repeat["accepted"], 0)
        self.assertEqual(repeat["nodes"], first["nodes"])
        self.assertEqual(repeat["ttl_seconds"], 1)
        self.now += 1
        self.assertEqual(self.upload()["nodes"], [])
        self.assertEqual(self.upload()["ttl_seconds"], 0)

    def test_new_event_updates_observation(self):
        self.upload()
        self.now += 59
        self.upload([self.event("two", rssi=-40)])
        self.now += 2
        self.assertEqual(self.nodes()[0]["last_seen"], self.now-2)
        self.assertEqual(self.nodes()[0]["rssi"], -40)

    def test_conflict_rolls_back_whole_batch(self):
        self.upload()
        self.now += 5
        response = self.client.post("/api/v1/device/events", headers=self.radio,
                                    json={"events": [self.event("new"), self.event(rssi=-30)]})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["error"]["code"], "EVENT_ID_CONFLICT")
        self.assertEqual(self.nodes()[0]["last_seen"], self.now-5)
        self.assertEqual(self.upload([self.event("new")])["accepted"], 1)

    def test_invalid_json_types_reject_entire_batch(self):
        bad_events = [self.event(rssi="-60"), self.event(rssi=True), self.event(token="abc"),
                      dict(self.event(), timestamp=9999999999)]
        for bad in bad_events:
            with self.subTest(bad=bad):
                r = self.client.post("/api/v1/device/events", headers=self.radio,
                                     json={"events": [self.event("valid"), bad]})
                self.assertEqual(r.status_code, 422)
                self.assertEqual(r.json()["error"]["code"], "INVALID_REQUEST")
                self.assertEqual(self.nodes(), [])
        for body in [{"events": [self.event(str(i)) for i in range(33)]}, {"events": [], "uid": 2}, {}]:
            self.assertEqual(self.client.post("/api/v1/device/events", headers=self.radio, json=body).status_code, 422)
        r = self.client.post("/api/v1/device/events", headers={**self.radio, "Content-Type": "application/json"}, content="{")
        self.assertEqual(r.status_code, 422)

    def test_wrong_credential_purpose_and_missing_device_token(self):
        for headers in [{}, self.a, {"X-Device-Token": self.token},
                        {"X-Device-Token": self.a["Authorization"].split()[1]}]:
            r = self.client.post("/api/v1/device/events", json={"events": []}, headers=headers)
            self.assertEqual(r.status_code, 401)
        self.assertEqual(self.client.get("/api/v1/radar", headers=self.radio).status_code, 401)

    def test_revoke_and_reenable_do_not_revive_old_session(self):
        self.upload()
        self.call("PUT", "/consent", {"enabled": False}, self.b)
        self.assertEqual(self.nodes(), [])
        self.assertEqual(self.upload([self.event("late")])["accepted"], 0)
        self.call("PUT", "/consent", {"enabled": True}, self.b)
        self.assertEqual(self.upload([self.event("after-enable")])["accepted"], 0)

    def test_host_revoke_forbids_upload_and_clears_own_observations(self):
        self.upload()
        self.call("PUT", "/consent", {"enabled": False}, self.a)
        r = self.client.post("/api/v1/device/events", headers=self.radio, json={"events": []})
        self.assertEqual(r.status_code, 403)
        self.call("PUT", "/consent", {"enabled": True}, self.a)
        self.assertEqual(self.nodes(), [])

    def test_unbind_host_invalidates_token(self):
        self.call("DELETE", f'/devices/{self.gateway["did"]}', headers=self.a)
        r = self.client.post("/api/v1/device/events", headers=self.radio, json={"events": []})
        self.assertEqual(r.status_code, 401)

    def test_unbind_beacon_removes_nodes(self):
        self.upload()
        self.call("DELETE", f"/devices/{self.beacon}", headers=self.b)
        self.assertEqual(self.nodes(), [])
        self.assertEqual(self.upload([self.event("late")])["accepted"], 0)

    def test_session_replacement_and_exact_expiry(self):
        self.upload()
        new = self.call("POST", f"/devices/{self.beacon}/session", headers=self.b)["token"]
        self.assertEqual(len(new), 32)
        self.assertEqual(self.nodes(), [])
        self.assertEqual(self.upload([self.event("old")])["accepted"], 0)
        self.token = new.upper()
        self.assertEqual(self.upload([self.event("new")])["accepted"], 1)
        self.now += 1800
        self.assertEqual(self.upload([self.event("expired")])["accepted"], 0)

    def test_ownership_and_explicit_consent(self):
        self.assertEqual(self.client.post(f"/api/v1/devices/{self.beacon}/session", headers=self.a).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/v1/devices/{self.beacon}", headers=self.a).status_code, 403)
        self.call("PUT", "/consent", {"enabled": False}, self.b)
        self.assertEqual(self.client.post(f"/api/v1/devices/{self.beacon}/session", headers=self.b).status_code, 403)
        r = self.client.put("/api/v1/me", headers=self.a,
                            json={"nickname": "x", "tags": [], "public": True, "uid": 2})
        self.assertEqual(r.status_code, 422)

    def test_public_and_viewer_isolation(self):
        self.call("PUT", "/me", {"nickname": "b", "tags": ["微积分"], "public": False}, self.b)
        result = self.upload()
        self.assertEqual(result["accepted"], 1)
        self.assertEqual(result["nodes"], [])
        self.call("PUT", "/me", {"nickname": "b", "tags": ["微积分"], "public": True}, self.b)
        self.assertEqual(len(self.nodes()), 1)
        self.assertEqual(self.nodes(self.c), [])

    def test_threshold_equal_point_two_is_hidden(self):
        self.call("PUT", "/me", {"nickname": "a", "tags": ["微积分"], "public": True}, self.a)
        self.call("PUT", "/me", {"nickname": "b", "tags": ["微积分", "深度学习", "线性代数", "概率统计", "嵌入式系统"], "public": True}, self.b)
        result = self.upload()
        self.assertEqual(result["accepted"], 1)
        self.assertEqual(result["nodes"], [])

    def test_event_id_is_scoped_to_host(self):
        self.upload()
        another = self.call("POST", "/devices", {"kind": "host"}, self.c)
        r = self.client.post("/api/v1/device/events", json={"events": [self.event()]},
                             headers={"X-Device-Token": another["device_token"]})
        self.assertEqual(r.json()["accepted"], 1)

    def test_logout_and_login_expiry_are_independent_of_discovery(self):
        self.upload()
        self.call("POST", "/auth/logout", headers=self.b)
        self.assertEqual(self.client.get("/api/v1/me", headers=self.b).status_code, 401)
        self.assertEqual(len(self.nodes()), 1)
        self.now += 3600
        self.assertEqual(self.client.get("/api/v1/me", headers=self.a).status_code, 401)
        self.assertEqual(self.upload([self.event("after-login-expiry")])["accepted"], 0)

    def test_restart_persists_observation_and_only_digests(self):
        self.upload()
        with TestClient(create_app(self.path, clock=lambda: self.now, matching_version="legacy")) as second:
            self.assertEqual(len(second.get("/api/v1/radar", headers=self.a).json()["nodes"]), 1)
        db = connect(self.path)
        try:
            saved = db.execute("SELECT host_digest FROM devices WHERE kind='host'").fetchone()[0]
            self.assertEqual(saved, digest(self.gateway["device_token"]))
            self.assertNotEqual(saved, self.gateway["device_token"])
        finally:
            db.close()

    def test_foreign_key_failure_rolls_back(self):
        with self.assertRaises(sqlite3.IntegrityError):
            with transaction(self.path) as db:
                db.execute("UPDATE users SET nickname='changed' WHERE login='a'")
                db.execute("INSERT INTO observed VALUES(99999,99999,1,-60)")
        self.assertEqual(self.call("GET", "/me", headers=self.a)["nickname"], "a")

    def test_waiting_upload_sees_committed_revoke(self):
        first = connect(self.path)
        attempted = Event()

        def traced_connect(path):
            db = connect(path)
            db.set_trace_callback(lambda sql: attempted.set() if sql == "BEGIN IMMEDIATE" else None)
            return db

        try:
            with ThreadPoolExecutor(max_workers=1) as pool, patch("database.connect", side_effect=traced_connect):
                first.execute("BEGIN IMMEDIATE")
                first.execute("DELETE FROM sessions WHERE did=?", (self.beacon,))
                future = pool.submit(self.client.post, "/api/v1/device/events", headers=self.radio,
                                     json={"events": [self.event()]})
                try:
                    self.assertTrue(attempted.wait(timeout=2), "upload did not reach write lock")
                finally:
                    first.commit()
                result = future.result(timeout=5)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json()["accepted"], 0)
                self.assertEqual(result.json()["nodes"], [])
        finally:
            first.close()

    def test_healthy_openapi_and_empty_batch(self):
        self.assertEqual(self.call("GET", "/health")["status"], "ok")
        self.assertEqual(self.upload([]), {"accepted": 0, "nodes": [], "feedback": {"match_count": 0, "led": "off"}, "ttl_seconds": 0})
        schema = self.client.get("/openapi.json").json()
        self.assertIn("/api/v1/device/events", schema["paths"])
        self.assertEqual(schema["components"]["securitySchemes"]["DeviceToken"]["name"], "X-Device-Token")
        self.assertEqual(self.client.get("/api/v1/device/events").status_code, 405)


if __name__ == "__main__":
    unittest.main(verbosity=2)
