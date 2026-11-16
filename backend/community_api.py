"""Logged-in academic discussion, with explicit copies of selected private content."""
from fastapi import APIRouter, Depends, Query
from pydantic import Field, field_validator
from database import transaction
from security import ApiError, user
import study_models as models
import study_service as service


def nonblank_body(value):
    if value is not None and not value.strip():
        raise ValueError("正文不能全为空白")
    return value


class QuestionCreate(models.Named):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=20000)
    source_mistake_id: int | None = Field(default=None, ge=1)
    _body = field_validator("body")(nonblank_body)


class QuestionPatch(models.Patch):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    body: str | None = Field(default=None, min_length=1, max_length=20000)
    _body = field_validator("body")(nonblank_body)


class AnswerCreate(models.Named):
    body: str = Field(min_length=1, max_length=20000)
    _body = field_validator("body")(nonblank_body)


class AnswerPatch(models.Patch):
    body: str | None = Field(default=None, min_length=1, max_length=20000)
    _body = field_validator("body")(nonblank_body)


def question(db, qid, *, include_deleted=False):
    row = db.execute("SELECT * FROM questions WHERE id=?", (qid,)).fetchone()
    if not row or (not include_deleted and row["deleted_at"] is not None):
        service.missing()
    return row


def author(row, uid):
    if row["author_uid"] != uid:
        raise ApiError(403, "AUTHOR_REQUIRED", "只有作者可以修改这条内容")


def display(db, row):
    result = dict(row)
    result["author_nickname"] = db.execute("SELECT nickname FROM users WHERE id=?", (row["author_uid"],)).fetchone()[0]
    # No user login, contact information, private source IDs or attachment paths.
    if "question_id" not in result:
        result["answer_count"] = db.execute("SELECT count(*) FROM answers WHERE question_id=? AND deleted_at IS NULL", (row["id"],)).fetchone()[0]
    return result


def build_community_router(path, clock, user_token):
    router = APIRouter(prefix="/api/v1", tags=["学术问答"])

    @router.get("/questions")
    def questions(offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            user(db, token, int(clock()))
            return service.page(db, "SELECT * FROM questions WHERE deleted_at IS NULL", (), offset, limit,
                                lambda row: display(db, row), order="created_at DESC,id DESC")

    @router.post("/questions", status_code=201)
    def create(body: QuestionCreate, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            if body.source_mistake_id is not None:
                service.owned(db, uid, "study_mistakes", body.source_mistake_id)
            item_id = service.insert(db, "questions", {"author_uid": uid, "title": body.title, "body": body.body,
                                                      "created_at": now, "updated_at": now})
            if body.source_mistake_id is not None:
                db.execute("INSERT INTO mistake_question_links VALUES(?,?,?)", (uid, body.source_mistake_id, item_id))
            return display(db, question(db, item_id))

    @router.get("/questions/{qid}")
    def detail(qid: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            user(db, token, int(clock()))
            return display(db, question(db, qid))

    @router.put("/questions/{qid}")
    def update(qid: int, body: QuestionPatch, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            row = question(db, qid)
            author(row, uid)
            service.revision(row, body.revision)
            values = body.model_dump(exclude_unset=True)
            values.pop("revision")
            service.modify(db, "questions", qid, values, int(clock()))
            return display(db, question(db, qid))

    @router.delete("/questions/{qid}")
    def delete(qid: int, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            row = question(db, qid, include_deleted=True)
            author(row, uid)
            service.revision(row, body.revision)
            if row["deleted_at"] is None:
                service.modify(db, "questions", qid, {"deleted_at": int(clock())}, int(clock()))
            return {"ok": True}

    @router.get("/questions/{qid}/answers")
    def answers(qid: int, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            user(db, token, int(clock()))
            question(db, qid)
            return service.page(db, "SELECT * FROM answers WHERE question_id=? AND deleted_at IS NULL", (qid,),
                                offset, limit, lambda row: display(db, row), order="created_at DESC,id DESC")

    @router.post("/questions/{qid}/answers", status_code=201)
    def answer(qid: int, body: AnswerCreate, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            question(db, qid)
            item_id = service.insert(db, "answers", {"question_id": qid, "author_uid": uid, "body": body.body,
                                                    "created_at": now, "updated_at": now})
            return display(db, db.execute("SELECT * FROM answers WHERE id=?", (item_id,)).fetchone())

    def answer_row(db, aid, uid, deleted=False):
        row = db.execute("SELECT * FROM answers WHERE id=?", (aid,)).fetchone()
        if not row or (not deleted and row["deleted_at"] is not None):
            service.missing()
        question(db, row["question_id"])
        author(row, uid)
        return row

    @router.put("/answers/{aid}")
    def edit_answer(aid: int, body: AnswerPatch, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            row = answer_row(db, aid, uid)
            service.revision(row, body.revision)
            service.modify(db, "answers", aid, {"body": body.body}, int(clock()))
            return display(db, answer_row(db, aid, uid))

    @router.delete("/answers/{aid}")
    def delete_answer(aid: int, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            row = answer_row(db, aid, uid, True)
            service.revision(row, body.revision)
            if row["deleted_at"] is None:
                service.modify(db, "answers", aid, {"deleted_at": int(clock())}, int(clock()))
            return {"ok": True}
    return router
