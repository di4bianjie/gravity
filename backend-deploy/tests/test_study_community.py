from database import transaction
from study_support import StudyCase


class Community(StudyCase):
    def question(self, **fields):
        return self.req("POST", "/questions", {"title": "相关变化率", "body": "如何求变化率？", **fields}, expected=201)

    def test_question_answer_and_author_permissions(self):
        question = self.question()
        route = f"/questions/{question['id']}"
        answer = self.req("POST", route + "/answers", {"body": "对时间求导"}, headers=self.other, expected=201)
        self.assertEqual(self.req("GET", route)["answer_count"], 1)
        self.req("PUT", route, {"title": "越权", "revision": 1}, headers=self.other, expected=403)
        self.req("PUT", f"/answers/{answer['id']}", {"body": "越权", "revision": 1}, expected=403)
        self.req("PUT", f"/answers/{answer['id']}", {"body": "补充链式法则", "revision": 1}, headers=self.other)
        self.req("PUT", route, {"body": "新问题", "revision": 1})
        self.req("PUT", route, {"body": "旧覆盖", "revision": 1}, expected=409)

    def test_publish_copy_does_not_expose_private_source(self):
        mistake = self.item("mistakes", body="私人卡点不可公开", explanation="私人解析")
        question = self.question(source_mistake_id=mistake["id"])
        visible = self.req("GET", f"/questions/{question['id']}", headers=self.other)
        for key in ("source_mistake_id", "email", "phone", "attachment_ids"):
            self.assertNotIn(key, visible)
        self.assertNotIn("私人", visible["body"])
        self.req("GET", f"/mistakes/{mistake['id']}", headers=self.other, expected=404)
        self.req("PUT", f"/mistakes/{mistake['id']}", {"body": "私人变更", "revision": 1})
        self.assertEqual(self.req("GET", f"/questions/{question['id']}")["body"], "如何求变化率？")
        with transaction(self.db, writing=False) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM mistake_question_links").fetchone()[0], 1)

    def test_source_must_belong_to_author(self):
        mistake = self.item("mistakes", body="私人")
        self.req("POST", "/questions", {"title": "冒用", "body": "内容", "source_mistake_id": mistake["id"]},
                 headers=self.other, expected=404)
        self.assertEqual(self.req("GET", "/questions")["total"], 0)

    def test_deleted_question_hides_answers_and_rejects_new_ones(self):
        question = self.question()
        route = f"/questions/{question['id']}"
        answer = self.req("POST", route + "/answers", {"body": "回答"}, headers=self.other, expected=201)
        self.req("DELETE", route, {"revision": 1})
        self.req("GET", route, headers=self.other, expected=404)
        self.req("GET", route + "/answers", headers=self.other, expected=404)
        self.req("POST", route + "/answers", {"body": "新回答"}, expected=404)
        self.req("PUT", f"/answers/{answer['id']}", {"body": "修改", "revision": 1}, headers=self.other, expected=404)
        self.assertEqual(self.req("GET", "/questions")["total"], 0)

    def test_answer_soft_delete_and_contract(self):
        question = self.question()
        route = f"/questions/{question['id']}/answers"
        answer = self.req("POST", route, {"body": "回答"}, headers=self.other, expected=201)
        self.req("DELETE", f"/answers/{answer['id']}", {"revision": 1}, headers=self.other)
        self.assertEqual(self.req("GET", route)["total"], 0)
        self.req("POST", "/questions", {"title": "  ", "body": "内容"}, expected=422)
        self.req("POST", "/questions", {"title": "题目", "body": "  "}, expected=422)
        self.req("POST", "/questions", {"title": "题目", "body": "内容", "attachment_ids": [1]}, expected=422)
        self.req("GET", "/questions", headers={}, expected=401)

    def test_private_profile_does_not_unpublish_explicit_questions(self):
        question = self.question()
        self.req("PUT", "/me", {"public": False})
        self.req("GET", f"/users/{self.uid}", headers=self.other, expected=404)
        visible = self.req("GET", f"/questions/{question['id']}", headers=self.other)
        self.assertEqual(visible["author_nickname"], "study_user")
