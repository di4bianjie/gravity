import tempfile
import unittest
from pathlib import Path
from fastapi.testclient import TestClient
from app import create_app
from database import transaction
from security import register, sign_in

PROJECT = Path(__file__).resolve().parents[1]


class StudyCase(unittest.TestCase):
    def setUp(self):
        folder = PROJECT / ".local" / "test-runs"
        folder.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=folder)
        self.db = Path(self.temp.name) / "study.sqlite3"
        self.now = 1794528000
        self.app = create_app(self.db, clock=lambda: self.now)
        self.client = TestClient(self.app).__enter__()
        with transaction(self.db) as db:
            self.uid = register(db, "study_user", "test-password", now=self.now)
            self.other_uid = register(db, "other_user", "test-password", now=self.now)
            self.headers = {"Authorization": "Bearer " + sign_in(db, "study_user", "test-password", self.now)["access_token"]}
            self.other = {"Authorization": "Bearer " + sign_in(db, "other_user", "test-password", self.now)["access_token"]}

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.temp.cleanup()

    def req(self, method, route, data=None, *, headers=None, expected=200, **kwargs):
        r = self.client.request(method, "/api/v1" + route, json=data,
                                headers=self.headers if headers is None else headers, **kwargs)
        self.assertEqual(r.status_code, expected, r.text)
        return r.json()

    def group(self, name="微积分"):
        return self.req("POST", "/study-groups", {"name": name}, expected=201)

    def item(self, kind, group=None, **values):
        group = group or self.group()
        return self.req("POST", f"/study-groups/{group['id']}/{kind}", {"title": "测试内容", **values}, expected=201)
