import copy
from datetime import datetime
from unittest.mock import patch
from database import transaction
from security import ApiError
from study_records import SHANGHAI, business_today
from study_support import StudyCase


class Records(StudyCase):
    def day(self):
        return business_today(self.now).isoformat()

    def import_data(self):
        return {"schema_version": 1, "source_id": "browser-001", "groups": [{"local_id": "g1", "name": "导入组"}],
                "tasks": [{"local_id": "t1", "group_local_id": "g1", "title": "旧任务", "done": True}],
                "topics": [{"local_id": "p1", "group_local_id": "g1", "title": "旧考点", "mastered": True}]}

    def submit(self, data, expected=201):
        preview = self.req("POST", "/me/study-imports/preview", data)
        self.assertTrue(preview["valid"], preview)
        return self.req("POST", "/me/study-imports",
                        {"data": data, "expected_payload_hash": preview["payload_hash"]}, expected=expected)

    def test_reviews_unique_edit_delete_restore(self):
        route = "/me/daily-reviews/" + self.day()
        r = self.req("PUT", route, {"learned": "导数", "revision": 0}, expected=201)
        self.req("PUT", route, {"blocked": "符号", "revision": 0}, expected=409)
        r = self.req("PUT", route, {"blocked": "符号", "revision": 1})
        self.assertEqual(r["learned"], "导数")
        self.req("DELETE", route, {"revision": 2})
        self.req("GET", route, expected=404)
        self.req("PUT", route, {"learned": "覆盖", "revision": 3}, expected=409)
        self.req("POST", route + "/restore", {"revision": 3})
        self.assertEqual(self.req("GET", "/me/daily-reviews")["total"], 1)
        self.req("GET", route, headers=self.other, expected=404)
        self.req("PUT", "/me/daily-reviews/2999-01-01", {"learned": "未来", "revision": 0}, expected=422)
        self.req("PUT", route, {"learned": "", "blocked": "", "revision": 4}, expected=422)

    def test_recent_visits_update_and_visibility(self):
        note = self.item("notes")
        data = {"object_type": "note", "object_id": note["id"]}
        self.req("POST", "/me/recent-visits", data)
        self.now += 10
        self.req("POST", "/me/recent-visits", data)
        self.assertEqual(self.req("GET", "/me/recent-visits")["total"], 1)
        self.req("POST", "/me/recent-visits", data, headers=self.other, expected=404)
        self.req("DELETE", f"/notes/{note['id']}", {"revision": 1})
        self.assertEqual(self.req("GET", "/me/recent-visits")["total"], 0)

    def test_week_boundary_and_uncomplete(self):
        self.now = int(datetime(2026, 11, 15, 23, 59, 59, tzinfo=SHANGHAI).timestamp())
        with transaction(self.db) as db:
            db.execute("UPDATE logins SET until_s=?", (self.now + 10000,))
        topic = self.item("topics", mastered=True)
        self.item("mistakes", body="错题", status="understood")
        self.item("tasks", due_date="2026-11-14")
        before = self.req("GET", "/me/study-summary")
        self.assertEqual(before["topics_mastered_this_week"], 1)
        self.assertEqual(before["next_due_date"], "2026-11-14")
        self.now += 1
        after = self.req("GET", "/me/study-summary")
        self.assertEqual(after["week_start"], "2026-11-16")
        self.assertEqual(after["topics_mastered_this_week"], 0)
        topic = self.req("PUT", f"/topics/{topic['id']}", {"mastered": False, "revision": 1})
        topic = self.req("PUT", f"/topics/{topic['id']}", {"mastered": True, "revision": 2})
        self.assertEqual(self.req("GET", "/me/study-summary")["topics_mastered_this_week"], 1)
        self.req("DELETE", f"/study-groups/{topic['group_id']}", {"revision": 1})
        self.assertEqual(self.req("GET", "/me/study-summary")["topics_total"], 0)

    def test_import_preview_has_no_writes_and_retry_idempotent(self):
        data = self.import_data()
        self.req("POST", "/me/study-imports/preview", data)
        self.assertEqual(self.req("GET", "/study-groups")["total"], 0)
        result = self.submit(data)
        self.assertEqual(self.submit(data, 200), result)
        self.assertEqual(self.req("GET", "/study-groups")["total"], 1)
        task_id = result["mapping"]["tasks"]["t1"]
        self.assertIsNone(self.req("GET", f"/tasks/{task_id}")["completed_at"])
        self.assertEqual(self.req("GET", "/me/study-summary")["topics_mastered_this_week"], 0)
        self.req("GET", f"/me/study-imports/{result['batch_id']}", headers=self.other, expected=404)

    def test_import_changed_source_and_preview_mismatch(self):
        data = self.import_data()
        preview = self.req("POST", "/me/study-imports/preview", data)
        changed = copy.deepcopy(data)
        changed["groups"][0]["name"] = "变更"
        self.req("POST", "/me/study-imports", {"data": changed, "expected_payload_hash": preview["payload_hash"]}, expected=409)
        self.submit(data)
        p = self.req("POST", "/me/study-imports/preview", changed)
        self.assertFalse(p["valid"])
        self.req("POST", "/me/study-imports", {"data": changed, "expected_payload_hash": p["payload_hash"]}, expected=409)

    def test_import_errors_and_review_conflict(self):
        data = self.import_data()
        data["tasks"][0]["group_local_id"] = "missing"
        data["topics"][0]["uid"] = self.other_uid
        p = self.req("POST", "/me/study-imports/preview", data)
        self.assertFalse(p["valid"])
        self.assertGreaterEqual(len(p["errors"]), 2)
        data = self.import_data()
        self.req("PUT", "/me/daily-reviews/" + self.day(), {"learned": "已有", "revision": 0}, expected=201)
        data["daily_reviews"] = [{"local_id": "r1", "review_date": self.day(), "learned": "旧记录"}]
        p = self.req("POST", "/me/study-imports/preview", data)
        self.assertFalse(p["valid"])
        self.assertEqual(p["errors"][0]["code"], "IMPORT_REVIEW_CONFLICT")

    def test_import_failure_rolls_back_whole_batch(self):
        data = self.import_data()
        preview = self.req("POST", "/me/study-imports/preview", data)
        with patch("study_imports.service.create_item", side_effect=ApiError(503, "SIMULATED_FAILURE", "故障注入")):
            self.req("POST", "/me/study-imports", {"data": data, "expected_payload_hash": preview["payload_hash"]}, expected=503)
        self.assertEqual(self.req("GET", "/study-groups")["total"], 0)
        with transaction(self.db, writing=False) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM study_import_batches").fetchone()[0], 0)
        self.submit(data)

    def test_empty_summary_and_invalid_filters(self):
        s = self.req("GET", "/me/study-summary")
        self.assertEqual(s["topics_total"], 0)
        self.assertIsNone(s["next_due_date"])
        self.req("GET", "/me/daily-reviews?from=2026-11-14&to=2026-11-13", expected=422)
        self.req("GET", "/me/daily-reviews?from=2026-02-30", expected=422)

    def test_import_all_content_types_with_explicit_history(self):
        data = self.import_data()
        upload = self.client.post("/api/v1/attachments", files={"file": ("note.txt", b"old note", "text/plain")}, headers=self.headers)
        self.assertEqual(upload.status_code, 201)
        data["notes"] = [{"local_id": "n1", "group_local_id": "g1", "title": "笔记", "body": "内容", "attachment_ids": [upload.json()["id"]]}]
        data["resources"] = [{"local_id": "u1", "group_local_id": "g1", "title": "资料", "url": "https://example.org"}]
        data["mistakes"] = [{"local_id": "m1", "group_local_id": "g1", "title": "错题", "body": "题目", "status": "understood", "resolved_at": self.now-10}]
        data["daily_reviews"] = [{"local_id": "r1", "review_date": self.day(), "learned": "导入复盘"}]
        result = self.submit(data)
        self.assertEqual(self.req("GET", "/me/study-summary")["notes_total"], 1)
        mistake = self.req("GET", "/mistakes/" + str(result["mapping"]["mistakes"]["m1"]))
        self.assertEqual(mistake["resolved_at"], self.now-10)
        self.assertEqual(self.req("GET", "/me/daily-reviews")["total"], 1)

    def test_import_limits_and_strict_version(self):
        data = self.import_data()
        data["schema_version"] = True
        self.req("POST", "/me/study-imports/preview", data, expected=422)
        data = self.import_data()
        data["groups"] = [{"local_id": str(i), "name": "g"} for i in range(1001)]
        p = self.req("POST", "/me/study-imports/preview", data)
        self.assertFalse(p["valid"])
        self.assertEqual(p["errors"][0]["code"], "IMPORT_LIMIT")
