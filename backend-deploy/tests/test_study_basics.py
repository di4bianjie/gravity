import sqlite3
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from app import create_app
from database import initialize
from study_support import StudyCase, PROJECT


class Basics(StudyCase):
    def test_vocabulary_and_auth(self):
        tags = self.req("GET", "/interest-tags", headers={})
        self.assertEqual(len(tags["items"]), 16)
        self.assertEqual(self.req("GET", "/study-groups", headers={}, expected=401)["error"]["code"], "USER_UNAUTHORIZED")
        self.req("POST", "/study-groups", {"name": "x", "uid": self.other_uid}, expected=422)

    def test_group_preferences_and_restore(self):
        a, b = self.group(), self.group("C++")
        self.req("PUT", "/me/preferences", {"primary_group_id": a["id"], "revision": 1})
        self.req("DELETE", f"/study-groups/{a['id']}", {"revision": 1})
        self.assertIsNone(self.req("GET", "/me/preferences")["primary_group_id"])
        deleted = self.req("GET", "/study-groups?deleted=true")["items"][0]
        self.req("POST", f"/study-groups/{a['id']}/restore", {"revision": deleted["revision"]})
        self.assertEqual(self.req("GET", "/study-groups")["total"], 2)
        self.assertEqual(self.req("GET", f"/study-groups/{b['id']}")["name"], "C++")

    def test_revision_and_strict_inputs(self):
        g = self.group()
        self.req("PUT", f"/study-groups/{g['id']}", {"name": "改名", "revision": 1})
        r = self.req("PUT", f"/study-groups/{g['id']}", {"name": "覆盖", "revision": 1}, expected=409)
        self.assertEqual(r["error"]["code"], "REVISION_CONFLICT")
        self.req("PUT", f"/study-groups/{g['id']}", {"name": None, "revision": 2}, expected=422)
        self.req("PUT", f"/study-groups/{g['id']}", {"revision": 2}, expected=422)
        self.req("GET", "/study-groups?limit=101", expected=422)

    def test_account_isolation(self):
        g = self.group()
        task = self.item("tasks", g)
        for method, route, body in [
            ("GET", f"/study-groups/{g['id']}", None),
            ("GET", f"/tasks/{task['id']}", None),
            ("PUT", f"/tasks/{task['id']}", {"done": True, "revision": 1}),
            ("POST", f"/study-groups/{g['id']}/tasks", {"title": "越权"}),
            ("PUT", "/me/preferences", {"primary_group_id": g["id"], "revision": 1}),
        ]:
            self.req(method, route, body, headers=self.other, expected=404)
        self.assertEqual(self.req("GET", "/study-groups", headers=self.other)["total"], 0)

    def test_task_dates_and_completion(self):
        task = self.item("tasks", due_date="2026-11-14")
        route = f"/tasks/{task['id']}"
        task = self.req("PUT", route, {"done": True, "revision": 1})
        self.assertEqual(task["completed_at"], self.now)
        self.now += 10
        task = self.req("PUT", route, {"done": True, "revision": 2})
        self.assertEqual(task["completed_at"], self.now - 10)
        task = self.req("PUT", route, {"done": False, "due_date": None, "revision": 3})
        self.assertIsNone(task["completed_at"])
        self.assertIsNone(task["due_date"])
        for data in [{"due_date": "2026-02-30"}, {"done": "false"}, {"title": "   "}]:
            self.req("PUT", route, {**data, "revision": 4}, expected=422)

    def test_deleted_parent_and_children(self):
        g = self.group()
        task = self.item("tasks", g)
        self.req("DELETE", f"/tasks/{task['id']}", {"revision": 1})
        self.req("DELETE", f"/study-groups/{g['id']}", {"revision": 1})
        self.req("POST", f"/tasks/{task['id']}/restore", {"revision": 2}, expected=409)
        self.req("POST", f"/study-groups/{g['id']}/restore", {"revision": 2})
        self.assertEqual(self.req("GET", f"/study-groups/{g['id']}/tasks")["total"], 0)
        self.req("POST", f"/tasks/{task['id']}/restore", {"revision": 2})
        self.assertEqual(self.req("GET", f"/study-groups/{g['id']}")["counts"]["tasks"], 1)

    def test_topic_and_restart(self):
        topic = self.item("topics")
        self.req("PUT", f"/topics/{topic['id']}", {"mastered": True, "revision": 1})
        with TestClient(create_app(self.db, clock=lambda: self.now)) as second:
            r = second.get(f"/api/v1/topics/{topic['id']}", headers=self.headers)
            self.assertTrue(r.json()["mastered"])
            self.assertEqual(r.json()["mastered_at"], self.now)

    def test_migration_is_idempotent_and_preserves_data(self):
        g = self.group()
        initialize(self.db)
        initialize(self.db)
        self.assertEqual(self.req("GET", f"/study-groups/{g['id']}")["name"], g["name"])
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(db.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_migration_failure_and_future_version(self):
        p = Path(self.temp.name) / "rollback.sqlite3"
        with closing(sqlite3.connect(p)) as db:
            db.executescript((PROJECT / "schema.sql").read_text(encoding="utf-8"))
            db.execute("PRAGMA user_version=1")
        script = Path(self.temp.name) / "002_bad.sql"
        script.write_text("CREATE TABLE should_rollback(id INTEGER); INVALID SQL;", encoding="utf-8")
        with patch("database.Path.glob", return_value=[script]):
            with self.assertRaises(sqlite3.OperationalError):
                initialize(p)
        with closing(sqlite3.connect(p)) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 1)
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='should_rollback'").fetchone())
            db.execute("PRAGMA user_version=999")
        with self.assertRaises(RuntimeError):
            initialize(p)
