import io
from unittest.mock import patch
from PIL import Image
from study_support import StudyCase
from study_files import upload_root
from backup_data import create_snapshot, restore_snapshot
from fastapi.testclient import TestClient
from app import create_app
from pathlib import Path


class Content(StudyCase):
    def test_database_and_files_restore_together(self):
        a = self.upload()
        note = self.item("notes", attachment_ids=[a["id"]])
        destination = Path(self.temp.name) / "snapshot"
        create_snapshot(self.db, destination)
        restored = Path(self.temp.name) / "restored.sqlite3"
        restore_snapshot(destination, restored)
        with TestClient(create_app(restored, clock=lambda: self.now)) as c:
            self.assertEqual(c.get(f"/api/v1/notes/{note['id']}", headers=self.headers).status_code, 200)
            self.assertEqual(c.get(f"/api/v1/attachments/{a['id']}/content", headers=self.headers).content, b"hello")
        with self.assertRaises(ValueError):
            restore_snapshot(destination, restored)

    def upload(self, name="note.txt", content=b"hello", media="text/plain", headers=None, expected=201):
        r = self.client.post("/api/v1/attachments", headers=headers or self.headers,
                             files={"file": (name, content, media)})
        self.assertEqual(r.status_code, expected, r.text)
        return r.json()

    def test_notes_resources_and_mistakes(self):
        g = self.group()
        note = self.item("notes", g, body="课堂笔记")
        self.req("PUT", f"/notes/{note['id']}", {"body": "", "revision": 1})
        resource = self.item("resources", g, url="https://example.org/class")
        self.req("PUT", f"/resources/{resource['id']}", {"url": "javascript:alert(1)", "revision": 1}, expected=422)
        self.req("POST", f"/study-groups/{g['id']}/mistakes", {"title": "空错题"}, expected=422)
        mistake = self.item("mistakes", g, body="题目", status="discussion")
        done = self.req("PUT", f"/mistakes/{mistake['id']}", {"status": "understood", "revision": 1})
        self.assertEqual(done["resolved_at"], self.now)
        self.now += 10
        again = self.req("PUT", f"/mistakes/{mistake['id']}", {"explanation": "解析", "status": "understood", "revision": 2})
        self.assertEqual(again["resolved_at"], self.now - 10)
        undone = self.req("PUT", f"/mistakes/{mistake['id']}", {"status": "pending", "revision": 3})
        self.assertIsNone(undone["resolved_at"])

    def test_upload_bind_download_and_deleted_parent(self):
        attachment = self.upload()
        self.assertNotIn("storage_key", attachment)
        note = self.item("notes", attachment_ids=[attachment["id"]])
        response = self.client.get(f"/api/v1/attachments/{attachment['id']}/content", headers=self.headers)
        self.assertEqual(response.content, b"hello")
        self.assertIn("attachment;", response.headers["content-disposition"])
        self.req("GET", f"/attachments/{attachment['id']}/content", headers=self.other, expected=404)
        self.req("DELETE", f"/study-groups/{note['group_id']}", {"revision": 1})
        self.req("GET", f"/attachments/{attachment['id']}", expected=404)
        self.req("POST", f"/study-groups/{note['group_id']}/restore", {"revision": 2})
        self.assertEqual(self.req("GET", f"/attachments/{attachment['id']}")["state"], "bound")

    def test_binding_is_atomic_and_owner_checked(self):
        attachment = self.upload()
        g = self.group()
        note = self.item("notes", g, attachment_ids=[attachment["id"]])
        self.req("POST", f"/study-groups/{g['id']}/notes",
                 {"title": "二次绑定", "attachment_ids": [attachment["id"]]}, expected=409)
        self.assertEqual(self.req("GET", f"/study-groups/{g['id']}/notes")["total"], 1)
        other_file = self.upload(headers=self.other)
        self.req("PUT", f"/notes/{note['id']}", {"attachment_ids": [other_file["id"]], "revision": 1}, expected=404)
        self.assertEqual(self.req("GET", f"/notes/{note['id']}")["attachment_ids"], [attachment["id"]])

    def test_delete_restore_attachment_changes_parent_revision(self):
        a = self.upload()
        note = self.item("notes", attachment_ids=[a["id"]])
        self.req("DELETE", f"/attachments/{a['id']}", {"revision": 1})
        self.req("GET", f"/attachments/{a['id']}/content", expected=404)
        parent = self.req("GET", f"/notes/{note['id']}")
        self.assertEqual(parent["revision"], 2)
        self.assertEqual(parent["attachment_ids"], [])
        restored = self.req("POST", f"/attachments/{a['id']}/restore", {"revision": 2})
        self.assertEqual(restored["state"], "unbound")

    def test_signature_filename_and_size(self):
        self.upload(name="../evil.txt", expected=422)
        self.upload(name="fake.png", media="image/png", expected=415)
        self.upload(name="fake.pdf", media="application/pdf", expected=415)
        self.upload(content=b"\x00binary", expected=415)
        stream = io.BytesIO()
        Image.new("RGB", (2, 2)).save(stream, format="PNG")
        self.upload("image.png", stream.getvalue(), "image/png")
        self.upload("wrong.jpg", stream.getvalue(), "image/jpeg", expected=415)
        self.upload(content=b"x" * (10 * 1024 * 1024 + 1), expected=413)

    def test_quota_and_disk_failure_leave_no_record(self):
        with patch("study_files.USER_QUOTA", 4):
            self.upload(expected=409)
        self.assertFalse(upload_root(self.db).exists() and list(upload_root(self.db).iterdir()))
        with patch("study_files.os.fsync", side_effect=OSError("simulated disk failure")):
            self.upload(expected=503)
        self.assertEqual(list(upload_root(self.db).iterdir()), [])

    def test_missing_file_and_required_mistake_image(self):
        a = self.upload()
        mistake = self.item("mistakes", attachment_ids=[a["id"]])
        self.req("DELETE", f"/attachments/{a['id']}", {"revision": 1}, expected=409)
        for p in upload_root(self.db).iterdir():
            p.unlink()
        self.req("GET", f"/attachments/{a['id']}/content", expected=503)
        self.req("PUT", f"/mistakes/{mistake['id']}", {"body": "", "attachment_ids": [], "revision": 1}, expected=422)

    def test_request_body_limit_with_cors(self):
        r = self.client.post("/api/v1/attachments", content=b"x" * (11 * 1024 * 1024 + 1),
                             headers={**self.headers, "Origin": "http://localhost:5180"})
        self.assertEqual(r.status_code, 413)
        self.assertEqual(r.headers["access-control-allow-origin"], "http://localhost:5180")
