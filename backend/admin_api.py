"""管理后台：列出用户、重置密码、删除账号、导出数据。用管理员口令保护。"""
import hmac
import json
import os
import secrets
import time

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from pydantic import Field

from database import transaction
from schemas import Input
from security import ApiError, derive
import study_service as service


def _secret():
    value = os.environ.get("GRAVITY_ADMIN_SECRET", "").strip()
    if not value:
        raise RuntimeError("管理后台未启用：请设置 GRAVITY_ADMIN_SECRET")
    return value


def _authorized(x_admin_secret: str | None = Header(default=None)):
    if not x_admin_secret or not hmac.compare_digest(x_admin_secret, _secret()):
        raise ApiError(401, "ADMIN_UNAUTHORIZED", "管理员口令错误")
    return True


class PasswordReset(Input):
    password: str = Field(min_length=6, max_length=128)


def _public(row):
    return {
        "uid": row["id"],
        "username": row["login"],
        "nickname": row["nickname"],
        "tags": json.loads(row["tags"] or "[]"),
        "public": bool(row["public"]),
        "discover": bool(row["discover"]),
        "email": row["email"],
        "phone": row["phone"],
        "created_at": row["created_at"],
    }


def build_admin_router(path, clock):
    router = APIRouter(prefix="/api/v1/admin", tags=["管理后台"])

    @router.get("/users")
    def list_users(ok=Depends(_authorized)):
        with transaction(path, writing=False) as db:
            rows = db.execute("SELECT * FROM users ORDER BY id").fetchall()
            return {"total": len(rows), "users": [_public(r) for r in rows]}

    @router.get("/stats")
    def stats(ok=Depends(_authorized)):
        with transaction(path, writing=False) as db:
            def count(table):
                return db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            tables = ["users", "devices", "contact_requests", "messages", "questions", "answers"]
            result = {}
            for table in tables:
                try:
                    result[table] = count(table)
                except Exception:
                    result[table] = 0
            return result

    @router.put("/users/{uid}/password")
    def reset_password(uid: int, body: PasswordReset, ok=Depends(_authorized)):
        with transaction(path) as db:
            if not db.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
                service.missing()
            salt = secrets.token_bytes(16)
            db.execute("UPDATE users SET salt=?, verifier=? WHERE id=?",
                       (salt, derive(body.password, salt), uid))
            return {"ok": True, "uid": uid}

    @router.put("/users/{uid}/profile")
    def update_user(uid: int, body: dict, ok=Depends(_authorized)):
        allowed = {"nickname", "tags", "public", "discover", "email", "phone"}
        fields = {k: v for k, v in body.items() if k in allowed}
        if "tags" in fields and not isinstance(fields["tags"], str):
            fields["tags"] = json.dumps(fields["tags"], ensure_ascii=False)
        if not fields:
            raise ApiError(422, "EMPTY_UPDATE", "没有可更新的字段")
        with transaction(path) as db:
            if not db.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
                service.missing()
            db.execute("UPDATE users SET " + ",".join(f"{k}=?" for k in fields) + " WHERE id=?",
                       (*fields.values(), uid))
            return {"ok": True, "uid": uid}

    @router.delete("/users/{uid}")
    def delete_user(uid: int, ok=Depends(_authorized)):
        with transaction(path) as db:
            if not db.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
                service.missing()
            for table in ["sessions", "devices", "messages", "contact_requests",
                          "user_public_profiles", "observed", "receipts"]:
                try:
                    db.execute(f"DELETE FROM {table} WHERE uid=? OR sender_uid=? OR recipient_uid=? "
                               f"OR host IN (SELECT id FROM devices WHERE uid=?)",
                               (uid, uid, uid, uid))
                except Exception:
                    pass
            db.execute("DELETE FROM users WHERE id=?", (uid,))
            return {"ok": True, "uid": uid}

    @router.get("/export")
    def export_all(ok=Depends(_authorized)):
        with transaction(path, writing=False) as db:
            users = [_public(r) for r in db.execute("SELECT * FROM users ORDER BY id").fetchall()]
            contacts = [dict(r) for r in db.execute("SELECT * FROM contact_requests ORDER BY id").fetchall()]
            messages = [dict(r) for r in db.execute("SELECT * FROM messages ORDER BY id").fetchall()]
            return JSONResponse({
                "exported_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "users": users, "contacts": contacts, "messages": messages,
            })
    return router
