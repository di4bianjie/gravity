import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time

# 登录有效期（秒）。原来 1 小时对演示太短，答辩途中就会失效，账号被迫重登。
# 默认改为 30 天；需要调整时设环境变量 GRAVITY_LOGIN_SECONDS（单位秒）即可，不用改代码。
LOGIN_SECONDS = int(os.environ.get('GRAVITY_LOGIN_SECONDS', 30 * 24 * 3600))
# 公网发布是多实例：令牌必须自带 uid/过期时间，不能只存某一台的 SQLite
TOKEN_SECRET = b'gravity-midterm-2026-token-key'


class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def derive(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**15,
                          r=8, p=1, dklen=32, maxmem=64*1024**2)


def register(db, login, password, *, email=None, phone=None, now=None):
    salt = secrets.token_bytes(16)
    verifier = derive(password, salt)
    try:
        return db.execute(
            "INSERT INTO users(login,salt,verifier,nickname,email,phone,created_at) VALUES(?,?,?,?,?,?,?)",
            (login, salt, verifier, login, email, phone, int(time.time()) if now is None else now),
        ).lastrowid
    except sqlite3.IntegrityError as error:
        for column, value, code, message in (
            ("login", login, "LOGIN_UNAVAILABLE", "用户名已被使用"),
            ("email", email, "EMAIL_UNAVAILABLE", "邮箱已被使用"),
            ("phone", phone, "PHONE_UNAVAILABLE", "手机号已被使用"),
        ):
            if value is not None and db.execute(f"SELECT 1 FROM users WHERE {column}=?", (value,)).fetchone():
                raise ApiError(409, code, message) from error
        raise


def sign_in(db, login, password, now, *, legacy=True):
    column, value = "login", login
    if not legacy:
        account = login.strip()
        if "@" in account:
            column, value = "email", account.lower()
        elif len(account) == 11 and account.isascii() and account.isdigit() and account.startswith("1"):
            column, value = "phone", account
    row = db.execute(f"SELECT * FROM users WHERE {column}=?", (value,)).fetchone()
    trial = derive(password, row["salt"] if row else bytes(16))
    if not row or not hmac.compare_digest(trial, row["verifier"]):
        raise ApiError(401, "INVALID_LOGIN" if legacy else "USER_UNAUTHORIZED", "账号或密码错误")
    payload = base64.urlsafe_b64encode(json.dumps(
        {"uid": row["id"], "exp": now + LOGIN_SECONDS, "u": {
            "id": row["id"], "login": row["login"], "nickname": row["nickname"],
            "tags": row["tags"] if "tags" in row.keys() else "[]",
            "public": row["public"] if "public" in row.keys() else 1,
            "discover": row["discover"] if "discover" in row.keys() else 1,
            "email": row["email"] if "email" in row.keys() else "",
            "phone": row["phone"] if "phone" in row.keys() else "",
            "created_at": row["created_at"] if "created_at" in row.keys() else int(now),
        }}, separators=(",", ":")
    ).encode()).decode().rstrip("=")
    sig = hmac.new(TOKEN_SECRET, payload.encode(), hashlib.sha256).hexdigest()
    token = f"{payload}.{sig}"
    db.execute("INSERT INTO logins VALUES(?,?,?)", (digest(token), row["id"], now+LOGIN_SECONDS))
    return {"access_token": token, "token_type": "bearer", "expires_in": LOGIN_SECONDS}


def user(db, token, now):
    uid = None
    if isinstance(token, str) and "." in token:
        payload, sig = token.rsplit(".", 1)
        expected = hmac.new(TOKEN_SECRET, payload.encode(), hashlib.sha256).hexdigest()
        if hmac.compare_digest(sig, expected):
            try:
                data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
                if int(data["exp"]) > now:
                    uid = int(data["uid"])
            except Exception:
                uid = None
    if uid is not None:
        row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
        if row is None:
            # 公网多实例：用户可能在另一个实例的数据库里，令牌自带资料兜底
            try:
                payload = token.rsplit(".", 1)[0]
                data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
                info = dict(data.get("u") or {})
                info.setdefault("id", uid)
                info.setdefault("login", "")
                info.setdefault("nickname", info["login"])
                info.setdefault("tags", "[]")
                info.setdefault("public", 1)
                info.setdefault("discover", 1)
                info.setdefault("email", "")
                info.setdefault("phone", "")
                info.setdefault("created_at", int(now))
                row = info
            except Exception:
                row = None
    else:
        row = db.execute("""
            SELECT u.* FROM users u JOIN logins l ON l.uid=u.id
            WHERE l.digest=? AND l.until_s>?
        """, (digest(token), now)).fetchone()
    if not row:
        raise ApiError(401, "USER_UNAUTHORIZED", "用户令牌缺失、无效或已过期")
    return row


def owner(db, uid, did, kind=None):
    row = db.execute("SELECT * FROM devices WHERE id=? AND uid=?", (did, uid)).fetchone()
    if not row or (kind and row["kind"] != kind):
        raise ApiError(403, "DEVICE_FORBIDDEN", "无权操作该设备或设备角色不符")
    return row


def host(db, token, now):
    row = db.execute("""
        SELECT d.*,u.discover FROM devices d JOIN users u ON u.id=d.uid
        LEFT JOIN expiring_host_credentials x ON x.host=d.id
        WHERE d.host_digest=? AND d.kind='host' AND (x.host IS NULL OR x.until_s>?)
    """, (digest(token), now)).fetchone()
    if not row:
        raise ApiError(401, "DEVICE_UNAUTHORIZED", "设备 Token 缺失或无效")
    if not row["discover"]:
        raise ApiError(403, "DISCOVERY_DISABLED", "主机所属用户尚未开启发现或已撤回")
    return row
