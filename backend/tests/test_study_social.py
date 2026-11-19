from database import transaction
from security import register, sign_in
from study_support import StudyCase


class Social(StudyCase):
    def setUp(self):
        super().setUp()
        for headers in (self.headers, self.other):
            self.req("PUT", "/me", {"public": True}, headers=headers)

    def contact(self):
        return self.req("POST", "/contact-requests", {"recipient_uid": self.other_uid, "message": "讨论微积分"}, expected=201)

    def test_profile_fields_and_white_list(self):
        self.req("PUT", "/me", {"school": "测试大学", "department": "测试学院",
                 "learning_intro": "正在学微积分", "discussion_intro": "交流极限"})
        private = self.req("GET", "/me")
        self.assertEqual(private["school"], "测试大学")
        public = self.req("GET", f"/users/{self.uid}", headers=self.other)
        self.assertEqual(public["learning_intro"], "正在学微积分")
        for field in ("email", "phone", "login", "username", "discover", "uid", "salt", "verifier"):
            self.assertNotIn(field, public)
        self.req("PUT", "/me", {"school": None})
        self.assertIsNone(self.req("GET", "/me")["school"])
        self.req("PUT", "/me", {"nickname": None}, expected=422)
        self.req("PUT", "/me", {"school": "x"*121}, expected=422)

    def test_private_profile_hidden_and_study_data_stays_private(self):
        note = self.item("notes", body="私人笔记")
        self.req("GET", f"/notes/{note['id']}", headers=self.other, expected=404)
        self.req("PUT", "/me", {"public": False})
        self.req("GET", f"/users/{self.uid}", headers=self.other, expected=404)
        self.req("GET", f"/users/{self.uid}", headers={}, expected=401)
        self.assertEqual(self.req("GET", f"/notes/{note['id']}")["body"], "私人笔记")

    def test_accept_does_not_grant_private_access(self):
        request = self.contact()
        note = self.item("notes")
        r = self.req("PUT", f"/contact-requests/{request['id']}", {"action": "accept", "revision": 1}, headers=self.other)
        self.assertEqual(r["status"], "accepted")
        self.assertEqual(r["handled_at"], self.now)
        self.req("GET", f"/notes/{note['id']}", headers=self.other, expected=404)
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "reject", "revision": 2}, headers=self.other, expected=409)

    def test_duplicate_reverse_and_role_checks(self):
        request = self.contact()
        self.req("POST", "/contact-requests", {"recipient_uid": self.uid}, headers=self.other, expected=409)
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "accept", "revision": 1}, expected=403)
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "cancel", "revision": 1}, headers=self.other, expected=403)
        self.assertEqual(self.req("GET", "/contact-requests?direction=incoming", headers=self.other)["total"], 1)
        self.assertEqual(self.req("GET", "/contact-requests?direction=outgoing")["total"], 1)
        self.req("POST", "/contact-requests", {"recipient_uid": self.uid}, expected=422)

    def test_cancel_reject_and_reapply(self):
        request = self.contact()
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "cancel", "revision": 1})
        request = self.contact()
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "reject", "revision": 1}, headers=self.other)
        self.assertEqual(self.req("GET", f"/contact-requests/{request['id']}")["status"], "rejected")

    def test_third_party_cannot_read_or_handle(self):
        request = self.contact()
        with transaction(self.db) as db:
            register(db, "third_user", "test-password", now=self.now)
            token = sign_in(db, "third_user", "test-password", self.now)["access_token"]
        h = {"Authorization": "Bearer " + token}
        self.req("GET", f"/contact-requests/{request['id']}", headers=h, expected=404)
        self.req("PUT", f"/contact-requests/{request['id']}", {"action": "accept", "revision": 1}, headers=h, expected=404)
        self.assertEqual(self.req("GET", "/contact-requests", headers=h)["total"], 0)

    def test_cannot_request_nonpublic_target(self):
        self.req("PUT", "/me", {"public": False}, headers=self.other)
        self.req("POST", "/contact-requests", {"recipient_uid": self.other_uid}, expected=404)
