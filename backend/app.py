"""Gravity account integration backend; retains the original device API."""
import json
import math
import mimetypes
import os
import sqlite3
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Request
from fastapi import Query
from pydantic import ValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from database import initialize, transaction
from discovery import accept_batch, consent, enroll, issue, radar_result
from schemas import (Availability, Register, Login, Consent, Device, DeviceEvents, DeviceResponse, ErrorResponse,
                     EventResponse, LoginResponse, PairedClear, PairedObservation, Profile, RadarResponse,
                     SessionResponse)
from device_v2 import observe as observe_pair, clear as clear_pair, revoke_pair
from security import ApiError, digest, host, owner, register, sign_in, user
from study_api import build_router
from request_limits import RequestLimits
from social_api import build_social_router, public_fields, save_fields, PUBLIC_FIELDS
from chat_api import build_chat_router
from admin_api import build_admin_router
from community_api import build_community_router
from matching_api import build_matching_router
from matching_service import nearby, device_notifications

ROOT = Path(__file__).resolve().parent
user_scheme = HTTPBearer(auto_error=False, scheme_name="UserBearer")
device_scheme = APIKeyHeader(name="X-Device-Token", auto_error=False, scheme_name="DeviceToken")


def user_token(credentials: HTTPAuthorizationCredentials | None = Depends(user_scheme), token: str | None = Query(default=None)):
    # 公网网关会用自带 JWT 覆盖 Authorization 头（386 字符的 eyJhb...），那不是本服务的令牌。
    # 因此显式 query token 优先；没有 query token 时才退回 header（本地直连场景）。
    if token:
        return token
    return credentials.credentials if credentials else ""


def device_token(token: str | None = Depends(device_scheme)):
    return token or ""


def create_app(path=None, clock=time.time, allowed_origins=None, *, radar_demo=None, match_threshold=None, matching_version=None):
    matching_version = matching_version or os.environ.get('GRAVITY_MATCHING_VERSION', 'rules')
    if matching_version not in ('rules', 'legacy'):
        raise ValueError('GRAVITY_MATCHING_VERSION 只能为 rules 或 legacy')
    path = Path(path or os.environ.get("GRAVITY_DB", str(ROOT / ".local" / "gravity.sqlite3"))).resolve()
    if radar_demo is None:
        setting = os.environ.get("GRAVITY_RADAR_DEMO", "0")
        if setting not in ("0", "1"):
            raise ValueError("GRAVITY_RADAR_DEMO 只能为 0 或 1")
        radar_demo = setting == "1"
    if type(radar_demo) is not bool:
        raise ValueError("radar_demo 必须为布尔值")
    if match_threshold is None:
        match_threshold = float(os.environ.get("GRAVITY_MATCH_THRESHOLD", "0.20"))
    if isinstance(match_threshold, bool) or not math.isfinite(match_threshold) or not 0 <= match_threshold <= 1:
        raise ValueError("GRAVITY_MATCH_THRESHOLD 必须为 0 到 1 之间的有限数")
    if allowed_origins is None:
        # 默认在本地开发地址之外，一并放行已发布的前端站点，
        # 这样即使部署时忘了传 GRAVITY_ALLOWED_ORIGINS，浏览器也不会被 CORS 拦成"网络错误"。
        allowed_origins = [item.strip() for item in os.environ.get(
            "GRAVITY_ALLOWED_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5180,http://127.0.0.1:5180,"
            "https://gravity-lab-18123.app.workbuddy.host"
        ).split(",") if item.strip()]
    # This demo uses an explicit Bearer header, not cross-origin cookies.
    for origin in allowed_origins:
        parsed = urlsplit(origin)
        if (origin != origin.strip() or parsed.scheme not in ("http", "https")
                or not parsed.netloc or parsed.hostname in (None, "*")
                or parsed.username is not None or parsed.password is not None
                or parsed.path or parsed.query or parsed.fragment or "*" in origin):
            raise ValueError("GRAVITY_ALLOWED_ORIGINS 必须为逗号分隔的完整来源，如 http://localhost:5173，不带末尾斜杠")

    @asynccontextmanager
    async def lifespan(application):
        initialize(path)
        yield

    application = FastAPI(
        title="Gravity 学术雷达四场景匹配后端", version="0.5.0", lifespan=lifespan,
        description="局域网账号联调版本；保留设备接口，/account-demo/ 提供账号功能示例。",
        responses={code: {"model": ErrorResponse} for code in (401, 403, 404, 409, 413, 415, 422, 429, 500, 503)},
    )
    application.add_middleware(RequestLimits)
    # IF.Link / Poteto 的预览域名是随机 ID 前缀，无法逐个写进白名单；
    # 用严格正则只放行该平台下的 https 预览站，不放行任意来源。
    allow_origin_regex = os.environ.get(
        "GRAVITY_ALLOWED_ORIGIN_REGEX", r"^https://[a-z0-9-]+\.page\.iflink\.tech$"
    )
    application.add_middleware(
        CORSMiddleware, allow_origins=list(allowed_origins), allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Device-Token"],
        allow_origin_regex=allow_origin_regex,
    )

    def error_response(status, code, message):
        headers = {"WWW-Authenticate": "Bearer"} if status == 401 and code == "USER_UNAUTHORIZED" else None
        return JSONResponse({"error": {"code": code, "message": message}}, status_code=status, headers=headers)

    @application.exception_handler(ApiError)
    async def api_error(request, error):
        return error_response(error.status, error.code, error.message)

    @application.exception_handler(RequestValidationError)
    async def invalid_input(request, error):
        legacy = (isinstance(error.body, dict) and "login" in error.body
                  and not ({"username", "account"} & error.body.keys()))
        account_request = request.url.path in ("/api/v1/auth/register", "/api/v1/auth/login")
        first = error.errors()[0]
        field = ".".join(str(item) for item in first["loc"] if item not in ("body", "query")) or "请求体"
        detail = {"extra_forbidden": "字段不被接受", "missing": "缺少必填字段",
                  "string_too_short": "长度不足", "string_too_long": "长度超出限制",
                  "string_type": "必须为字符串", "bool_type": "必须为布尔值",
                  "json_invalid": "JSON 格式不正确"}.get(first["type"], "类型或取值不符合约定")
        if first["type"] == "value_error":
            detail = str(first.get("ctx", {}).get("error", detail))
        # Validation metadata contains input values; never echo it or password values.
        return error_response(422, "USER_INVALID_FIELD" if account_request and not legacy else "INVALID_REQUEST",
                              f"字段 {field}：{detail}")

    @application.exception_handler(HTTPException)
    async def http_error(request, error):
        code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(error.status_code, "HTTP_ERROR")
        return error_response(error.status_code, code, str(error.detail))

    @application.exception_handler(sqlite3.OperationalError)
    async def database_error(request, error):
        if getattr(error, "sqlite_errorname", "") in ("SQLITE_BUSY", "SQLITE_LOCKED"):
            return error_response(503, "DATABASE_BUSY", "数据库繁忙，请稍后重试")
        return error_response(500, "DATABASE_FAILURE", "数据库操作失败")

    @application.exception_handler(Exception)
    async def unexpected_error(request, error):
        return error_response(500, "INTERNAL_ERROR", "服务内部错误")

    @application.get("/api/v1/health", tags=["状态"])
    def health():
        with transaction(path, writing=False) as db:
            db.execute("SELECT 1 FROM users LIMIT 1").fetchone()
        return {"status": "ok", "service": "gravity-account-api", "version": "0.5.0", "matching_version": matching_version}

    @application.post("/api/v1/auth/register", status_code=201, tags=["账号"])
    def signup(body: Register):
        with transaction(path) as db:
            uid = register(db, body.username if body.username is not None else body.login, body.password,
                           email=body.email, phone=body.phone, now=int(clock()))
            if body.username is None:
                return {"uid": uid}
            row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            return dict(id=uid, username=row["login"], nickname=row["nickname"],
                        email=row["email"], phone=row["phone"], created_at=row["created_at"])

    @application.post("/api/v1/auth/login", response_model=LoginResponse, tags=["账号"])
    def login(body: Login):
        with transaction(path) as db:
            return sign_in(db, body.login if body.login is not None else body.account, body.password,
                           int(clock()), legacy=body.login is not None)

    @application.get("/api/v1/users/check", tags=["账号"])
    def availability(request: Request, username: str | None = None, email: str | None = None, phone: str | None = None):
        try:
            supplied = {key: value for key, value in (("username", username), ("email", email), ("phone", phone))
                        if value is not None}
            # 前端会为所有请求自动追加 sharecode / token；这两个是传输层参数，
            # 不属于查重字段，不应让接口把它们当成非法字段而 422。
            allowed_query = {"username", "email", "phone", "sharecode", "token"}
            if set(request.query_params) - allowed_query:
                raise ValueError("查重仅接受 username、email、phone")
            fields = Availability.model_validate(supplied).model_dump(exclude_none=True)
        except (ValidationError, ValueError):
            raise ApiError(422, "USER_INVALID_FIELD", "请提供格式正确的 username、email 或 phone") from None
        now = int(clock())
        client = request.client.host if request.client else "unknown"
        with transaction(path) as db:
            db.execute("DELETE FROM availability_requests WHERE seen<=?", (now-60,))
            count = db.execute("SELECT count(*) FROM availability_requests WHERE client=?", (client,)).fetchone()[0]
            if count >= 60:
                raise ApiError(429, "RATE_LIMITED", "查重请求过于频繁，请稍后重试")
            db.execute("INSERT INTO availability_requests VALUES(?,?)", (client, now))
            columns = {"username": "login", "email": "email", "phone": "phone"}
            return {key: db.execute(f"SELECT 1 FROM users WHERE {columns[key]}=?", (value,)).fetchone() is None
                    for key, value in fields.items()}

    @application.post("/api/v1/auth/logout", tags=["账号"])
    def logout(token: str = Depends(user_token)):
        with transaction(path) as db:
            user(db, token, int(clock()))
            db.execute("DELETE FROM logins WHERE digest=?", (digest(token),))
            return {"ok": True}

    @application.get("/api/v1/me", tags=["本人"])
    def me(token: str = Depends(user_token)):
        with transaction(path, writing=False) as db:
            actor = user(db, token, int(clock()))
            return dict(uid=actor["id"], nickname=actor["nickname"], tags=json.loads(actor["tags"]),
                        public=bool(actor["public"]), discover=bool(actor["discover"]),
                        id=actor["id"], username=actor["login"], login=actor["login"],
                        email=actor["email"], phone=actor["phone"], created_at=actor["created_at"],
                        **public_fields(db, actor["id"]))

    @application.put("/api/v1/me", tags=["本人"])
    def edit(body: Profile, token: str = Depends(user_token)):
        values = body.model_dump(exclude_unset=True)
        with transaction(path) as db:
            actor = user(db, token, int(clock()))
            extra = {key: values.pop(key) for key in PUBLIC_FIELDS if key in values}
            save_fields(db, actor["id"], extra)
            if "tags" in values:
                values["tags"] = json.dumps(values["tags"], ensure_ascii=False)
            # Keys come exclusively from Profile's fixed fields, never client SQL.
            assignments = ",".join(f"{name}=?" for name in values)
            if values:
                db.execute(f"UPDATE users SET {assignments} WHERE id=?", (*values.values(), actor["id"]))
            return {"ok": True}

    @application.put("/api/v1/consent", tags=["本人"])
    def set_consent(body: Consent, token: str = Depends(user_token)):
        with transaction(path) as db:
            actor = user(db, token, int(clock()))
            if not body.enabled:
                pairs = db.execute("""SELECT p.host,p.beacon FROM managed_device_pairs p
                    JOIN devices h ON h.id=p.host JOIN devices b ON b.id=p.beacon
                    WHERE h.uid=? OR b.uid=?""", (actor["id"], actor["id"])).fetchall()
                for pair in pairs:
                    revoke_pair(db, pair["host"], pair["beacon"])
            consent(db, actor["id"], body.enabled)
            return {"enabled": body.enabled}

    @application.post("/api/v1/devices", status_code=201, response_model=DeviceResponse,
                      response_model_exclude_none=True, tags=["设备"])
    def bind(body: Device, token: str = Depends(user_token)):
        with transaction(path) as db:
            actor = user(db, token, int(clock()))
            return enroll(db, actor["id"], body.kind)

    @application.get("/api/v1/devices", tags=["设备"])
    def list_devices(token: str = Depends(user_token)):
        with transaction(path, writing=False) as db:
            actor = user(db, token, int(clock()))
            return [dict(row) for row in db.execute("SELECT id AS did,kind FROM devices WHERE uid=? ORDER BY id", (actor["id"],))]

    @application.delete("/api/v1/devices/{did}", tags=["设备"])
    def unbind(did: int, token: str = Depends(user_token)):
        with transaction(path) as db:
            actor = user(db, token, int(clock()))
            owner(db, actor["id"], did)
            pair = db.execute("SELECT host,beacon FROM managed_device_pairs WHERE host=? OR beacon=?",
                              (did, did)).fetchone()
            if pair:
                revoke_pair(db, pair["host"], pair["beacon"])
            db.execute("DELETE FROM devices WHERE id=?", (did,))
            return {"ok": True}

    @application.post("/api/v1/devices/{did}/session", response_model=SessionResponse, tags=["设备"])
    def session(did: int, token: str = Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            return issue(db, user(db, token, now), did, now)

    @application.post("/api/v1/device/events", response_model=EventResponse, response_model_exclude_none=True, tags=["硬件"])
    def events(body: DeviceEvents, token: str = Depends(device_token)):
        with transaction(path) as db:
            now = int(clock())
            gateway = host(db, token, now)
            if isinstance(body, PairedClear):
                return clear_pair(db, gateway, body.revocation, now)
            if isinstance(body, PairedObservation):
                return observe_pair(db, gateway, body.events[0], now, match_threshold, matching_version)
            result = accept_batch(db, gateway, body.events, now, match_threshold)
            if matching_version == 'rules':
                viewer = db.execute('SELECT * FROM users WHERE id=?', (gateway['uid'],)).fetchone()
                matches = nearby(db, viewer, now, match_threshold)
                notifications = device_notifications(db, gateway, matches, now)
                result.update(matches)
                result['feedback'] = dict(match_count=len(matches['nodes']),
                    led='on' if matches['nodes'] else 'off', notifications=notifications)
            return result

    @application.get("/api/v1/radar", response_model=RadarResponse, response_model_exclude_none=True, tags=["本人"])
    def radar(token: str = Depends(user_token)):
        with transaction(path, writing=False) as db:
            now = int(clock())
            viewer = user(db, token, now)
            if matching_version == 'rules':
                return nearby(db, viewer, now, match_threshold)
            return radar_result(db, viewer, now, demo=radar_demo, threshold=match_threshold)

    application.include_router(build_router(path, clock, user_token))
    application.include_router(build_social_router(path, clock, user_token))
    application.include_router(build_chat_router(path, clock, user_token))
    application.include_router(build_admin_router(path, clock))
    application.include_router(build_community_router(path, clock, user_token))
    application.include_router(build_matching_router(path, clock, user_token, device_token, match_threshold, matching_version))
    # Windows registry entries can map .js to text/plain.
    mimetypes.add_type("text/javascript", ".js")
    application.mount("/account-demo", StaticFiles(directory=ROOT / "frontend", html=True), name="account-demo")
    return application


app = create_app()
