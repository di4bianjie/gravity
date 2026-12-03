"""Public profiles and private contact requests; acceptance grants no study-data access."""
import json
from typing import Literal
from fastapi import APIRouter, Depends, Query
from pydantic import Field
from database import transaction
from schemas import Input
from security import ApiError, user
import study_service as service

PUBLIC_FIELDS = ("school", "department", "learning_intro", "discussion_intro")


def public_fields(db, uid):
    row = db.execute("SELECT school,department,learning_intro,discussion_intro FROM user_public_profiles WHERE uid=?", (uid,)).fetchone()
    return dict(row) if row else {key: None for key in PUBLIC_FIELDS}


def save_fields(db, uid, fields):
    if not fields:
        return
    db.execute("INSERT OR IGNORE INTO user_public_profiles(uid) VALUES(?)", (uid,))
    db.execute("UPDATE user_public_profiles SET " + ",".join(f"{key}=?" for key in fields) + " WHERE uid=?",
               (*fields.values(), uid))


def mask_email(value):
    if not value or "@" not in value:
        return ""
    name, domain = value.rsplit("@", 1)
    head = name[:2] if len(name) > 2 else name[:1]
    return head + "***@" + domain


def mask_phone(value):
    if not value or len(value) < 7:
        return ""
    return value[:3] + "****" + value[-4:]


class ContactCreate(Input):
    recipient_uid: int = Field(ge=1)
    message: str = Field(default="", max_length=500)


class ContactUpdate(Input):
    action: Literal["accept", "reject", "cancel"]
    revision: int = Field(ge=1)


def contact_owned(db, uid, item_id):
    row = db.execute("SELECT * FROM contact_requests WHERE id=? AND (sender_uid=? OR recipient_uid=?)",
                     (item_id, uid, uid)).fetchone()
    if not row:
        service.missing()
    return row


def contact_dump(db, row):
    value = dict(row)
    for role in ("sender", "recipient"):
        value[role + "_nickname"] = db.execute("SELECT nickname FROM users WHERE id=?", (row[role+"_uid"],)).fetchone()[0]
    return value


def build_social_router(path, clock, user_token):
    router = APIRouter(prefix="/api/v1", tags=["公开资料与交流"])

    @router.get("/users/search")
    def search_users(
        q: str = Query(..., min_length=1, max_length=64),
        by: Literal["username", "email", "phone", "nickname"] = "username",
        offset: int = Query(0, ge=0), limit: int = Query(20, ge=1, le=50),
        token=Depends(user_token),
    ):
        """
        找同学：按用户名 / 邮箱 / 手机号 / 昵称模糊匹配。
        联系方式一律脱敏；不返回 salt、登录名以外的登录凭据。
        """
        with transaction(path, writing=False) as db:
            viewer = user(db, token, int(clock()))["id"]
            fields = {"username": "login", "email": "email", "phone": "phone", "nickname": "nickname"}
            column = fields[by]
            kw = q.strip()
            if not kw:
                return {"items": [], "total": 0, "offset": offset, "limit": limit}
            pattern = "%" + kw.replace("%", "").replace("_", "") + "%"
            total = db.execute(
                f"SELECT count(*) FROM users WHERE {column} LIKE ? AND id<>?", (pattern, viewer)
            ).fetchone()[0]
            rows = db.execute(
                f"SELECT id,login,nickname,email,phone,public FROM users "
                f"WHERE {column} LIKE ? AND id<>? ORDER BY id LIMIT ? OFFSET ?",
                (pattern, viewer, limit, offset),
            ).fetchall()
            items = [{
                "userId": str(row["id"]),
                "uid": row["id"],
                "username": row["login"],
                "nickname": row["nickname"],
                "maskedEmail": mask_email(row["email"]),
                "maskedPhone": mask_phone(row["phone"]),
                "department": "",
                "public": bool(row["public"]),
            } for row in rows]
            return {"items": items, "total": total, "offset": offset, "limit": limit}

    @router.get("/users/{uid}")
    def public_profile(uid: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            user(db, token, int(clock()))
            row = db.execute("SELECT id,nickname,tags FROM users WHERE id=? AND public=1", (uid,)).fetchone()
            if not row:
                service.missing()
            return {"id": row["id"], "nickname": row["nickname"], "tags": json.loads(row["tags"]), **public_fields(db, uid)}

    @router.post("/contact-requests", status_code=201)
    def create(body: ContactCreate, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            if uid == body.recipient_uid:
                raise ApiError(422, "INVALID_REQUEST", "不能向自己发起申请")
            target = db.execute("SELECT id FROM users WHERE id=? AND public=1", (body.recipient_uid,)).fetchone()
            if not target:
                service.missing()
            if db.execute("SELECT 1 FROM contact_requests WHERE min(sender_uid,recipient_uid)=? AND max(sender_uid,recipient_uid)=? AND status='pending'",
                          tuple(sorted((uid, body.recipient_uid)))).fetchone():
                raise ApiError(409, "CONTACT_PENDING", "双方已有待处理交流申请")
            item_id = service.insert(db, "contact_requests", {"sender_uid": uid, "recipient_uid": body.recipient_uid,
                "message": body.message, "created_at": now, "updated_at": now})
            return contact_dump(db, contact_owned(db, uid, item_id))

    @router.get("/contact-requests")
    def collection(direction: Literal["incoming", "outgoing"] = "incoming",
                   offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            field = "recipient_uid" if direction == "incoming" else "sender_uid"
            return service.page(db, f"SELECT * FROM contact_requests WHERE {field}=?", (uid,), offset, limit,
                                lambda row: contact_dump(db, row), order="created_at DESC,id DESC")

    @router.get("/contact-requests/{item_id}")
    def detail(item_id: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            return contact_dump(db, contact_owned(db, uid, item_id))

    @router.put("/contact-requests/{item_id}")
    def update(item_id: int, body: ContactUpdate, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            row = contact_owned(db, uid, item_id)
            service.revision(row, body.revision)
            if row["status"] != "pending":
                raise ApiError(409, "CONTACT_STATE_CONFLICT", "申请已经处理")
            expected = row["sender_uid"] if body.action == "cancel" else row["recipient_uid"]
            if uid != expected:
                raise ApiError(403, "CONTACT_FORBIDDEN", "当前账号不能执行这个申请操作")
            status = {"accept": "accepted", "reject": "rejected", "cancel": "cancelled"}[body.action]
            service.modify(db, "contact_requests", item_id, {"status": status, "handled_at": now}, now)
            return contact_dump(db, contact_owned(db, uid, item_id))
    return router
