"""Private messages between accepted friends. Acceptance grants chat, not study data."""
from fastapi import APIRouter, Depends, Query
from pydantic import Field

from database import transaction
from schemas import Input
from security import ApiError, user
import study_service as service


class MessageCreate(Input):
    recipient_uid: int = Field(ge=1)
    body: str = Field(min_length=1, max_length=2000)


def are_friends(db, a, b):
    """好友 = 双方之间有一条 accepted 的交流申请（不分方向）。"""
    return db.execute(
        "SELECT 1 FROM contact_requests WHERE status='accepted' AND "
        "((sender_uid=? AND recipient_uid=?) OR (sender_uid=? AND recipient_uid=?)) LIMIT 1",
        (a, b, b, a),
    ).fetchone() is not None


def dump(db, row, viewer):
    return {
        "id": row["id"],
        "sender_uid": row["sender_uid"],
        "recipient_uid": row["recipient_uid"],
        "body": row["body"],
        "created_at": row["created_at"],
        "read_at": row["read_at"],
        "mine": row["sender_uid"] == viewer,
    }


def build_chat_router(path, clock, user_token):
    router = APIRouter(prefix="/api/v1", tags=["私聊"])

    @router.post("/messages", status_code=201)
    def send(body: MessageCreate, token=Depends(user_token)):
        with transaction(path) as db:
            me, now = user(db, token, int(clock()))["id"], int(clock())
            if body.recipient_uid == me:
                raise ApiError(422, "INVALID_RECIPIENT", "不能给自己发消息")
            target = db.execute("SELECT 1 FROM users WHERE id=?", (body.recipient_uid,)).fetchone()
            if not target:
                service.missing()
            if not are_friends(db, me, body.recipient_uid):
                raise ApiError(403, "NOT_FRIEND", "只能和好友私聊")
            text = body.body.strip()
            if not text:
                raise ApiError(422, "EMPTY_MESSAGE", "消息不能为空")
            item_id = service.insert(db, "messages", {
                "sender_uid": me,
                "recipient_uid": body.recipient_uid,
                "body": text,
                "created_at": now,
            })
            row = db.execute("SELECT * FROM messages WHERE id=?", (item_id,)).fetchone()
            return dump(db, row, me)

    @router.get("/messages/{peer_uid}")
    def thread(peer_uid: int, offset: int = Query(0, ge=0),
               limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path) as db:
            me = user(db, token, int(clock()))["id"]
            if peer_uid == me:
                raise ApiError(422, "INVALID_RECIPIENT", "不能和自己会话")
            target = db.execute("SELECT 1 FROM users WHERE id=?", (peer_uid,)).fetchone()
            if not target:
                service.missing()
            if not are_friends(db, me, peer_uid):
                raise ApiError(403, "NOT_FRIEND", "只能查看好友的会话")
            rows = db.execute(
                "SELECT * FROM messages WHERE "
                "((sender_uid=? AND recipient_uid=?) OR (sender_uid=? AND recipient_uid=?)) "
                "ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
                (me, peer_uid, peer_uid, me, limit, offset),
            ).fetchall()
            # 反向分页后倒回时间正序，聊天窗口直接按这个顺序渲染
            items = [dump(db, row, me) for row in reversed(rows)]
            total = db.execute(
                "SELECT count(*) FROM messages WHERE "
                "((sender_uid=? AND recipient_uid=?) OR (sender_uid=? AND recipient_uid=?))",
                (me, peer_uid, peer_uid, me),
            ).fetchone()[0]
            return {"items": items, "total": total, "offset": offset, "limit": limit}

    @router.put("/messages/read/{peer_uid}")
    def mark_read(peer_uid: int, token=Depends(user_token)):
        with transaction(path) as db:
            me, now = user(db, token, int(clock()))["id"], int(clock())
            if not are_friends(db, me, peer_uid):
                raise ApiError(403, "NOT_FRIEND", "只能查看好友的会话")
            db.execute(
                "UPDATE messages SET read_at=? WHERE recipient_uid=? AND sender_uid=? AND read_at IS NULL",
                (now, me, peer_uid),
            )
            return {"ok": True}
    return router
