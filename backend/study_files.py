"""Authenticated attachments. Files are never mounted as a public static directory."""
import hashlib
import io
import os
import secrets
import warnings
from pathlib import Path
from PIL import Image
from fastapi import APIRouter, Depends, UploadFile, File
from fastapi.responses import FileResponse
from database import transaction
from security import ApiError, user
from study_models import Revision
import study_service as service

MAX_FILE = 10 * 1024 * 1024
USER_QUOTA = 200 * 1024 * 1024
TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".webp": "image/webp", ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/plain"}


def upload_root(path):
    # Each database has an isolated sibling file store, including test databases.
    return Path(str(path) + ".uploads")


def file_path(path, key):
    if len(key) != 48 or any(c not in "0123456789abcdef" for c in key):
        raise ApiError(500, "STORAGE_FAILURE", "附件索引异常")
    return upload_root(path) / key


def validate_file(name, claimed_type, content):
    if not name or len(name) > 255 or name in (".", "..") or any(c in name for c in ("/", "\\", "\x00", "\r", "\n", ":")):
        raise ApiError(422, "INVALID_REQUEST", "文件名不合法")
    ext = Path(name).suffix.lower()
    mime = TYPES.get(ext)
    if not mime or claimed_type.split(";")[0].strip().lower() not in (mime, "text/markdown" if ext == ".md" else mime):
        raise ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "文件类型与扩展名不匹配")
    if not content:
        raise ApiError(422, "INVALID_REQUEST", "文件不能为空")
    try:
        if mime.startswith("image/"):
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(content)) as image:
                    expected = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}[mime]
                    if image.format != expected or image.width * image.height > 20000000:
                        raise ValueError()
                    image.verify()
        elif mime == "application/pdf":
            if not content.startswith(b"%PDF-") or b"%%EOF" not in content[-1024:]:
                raise ValueError()
        else:
            text = content.decode("utf-8")
            if any(ord(c) < 32 and c not in "\t\r\n" for c in text):
                raise ValueError()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
        raise ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "文件内容与声明类型不匹配或文件损坏") from error
    return mime


def binding(db, attachment_id):
    for key, relation in (("notes", "note_attachments"), ("mistakes", "mistake_attachments")):
        row = db.execute(f"SELECT parent_id FROM {relation} WHERE attachment_id=?", (attachment_id,)).fetchone()
        if row:
            return key, row[0]
    return None


def visible_attachment(db, uid, attachment_id, *, deleted=False, parent=True):
    row = service.owned(db, uid, "attachments", attachment_id, deleted=deleted, parent=False)
    if row["state"] != "ready":
        service.missing()
    linked = binding(db, attachment_id)
    if parent and linked:
        service.owned(db, uid, service.RESOURCES[linked[0]]["table"], linked[1])
    return row


def attachment_dump(db, row):
    value = service.dump(row)
    value.pop("storage_key")
    value["state"] = "bound" if binding(db, row["id"]) else "unbound"
    return value


def bind_attachments(db, uid, key, item_id, ids):
    if len(set(ids)) != len(ids) or any(type(i) is not int or i <= 0 for i in ids):
        raise ApiError(422, "INVALID_REQUEST", "附件编号须为不重复的正整数")
    for attachment_id in ids:
        visible_attachment(db, uid, attachment_id)
        linked = binding(db, attachment_id)
        if linked and linked != (key, item_id):
            raise ApiError(409, "ATTACHMENT_BOUND", "附件已经属于其他记录")
    relation = "note_attachments" if key == "notes" else "mistake_attachments"
    db.execute(f"DELETE FROM {relation} WHERE parent_id=?", (item_id,))
    for position, attachment_id in enumerate(ids):
        db.execute(f"INSERT INTO {relation}(parent_id,attachment_id,uid,position) VALUES(?,?,?,?)",
                   (item_id, attachment_id, uid, position))


def build_file_router(path, clock, user_token):
    router = APIRouter(tags=["私人附件"])

    @router.post("/attachments", status_code=201)
    async def upload(file: UploadFile = File(...), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
        try:
            content = await file.read(MAX_FILE + 1)
        finally:
            await file.close()
        if len(content) > MAX_FILE:
            raise ApiError(413, "FILE_TOO_LARGE", "单文件最多 10 MiB")
        mime = validate_file(file.filename, file.content_type or "", content)
        key = secrets.token_hex(24)
        target = file_path(path, key)
        temp = target.with_suffix(".pending")
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            # A failed database insert cannot leave a downloadable record.
            with transaction(path) as db:
                user(db, token, int(clock()))
                used = db.execute("SELECT coalesce(sum(size),0) FROM attachments WHERE uid=?", (uid,)).fetchone()[0]
                if used + len(content) > USER_QUOTA:
                    raise ApiError(409, "STORAGE_QUOTA_EXCEEDED", "附件占用超过 200 MiB 配额，软删除不会释放物理空间")
                with temp.open("xb") as stream:
                    stream.write(content)
                    stream.flush()
                    os.fsync(stream.fileno())
                temp.replace(target)
                now = int(clock())
                item_id = service.insert(db, "attachments", {"uid": uid, "storage_key": key, "original_name": file.filename,
                    "media_type": mime, "size": len(content), "sha256": hashlib.sha256(content).hexdigest(),
                    "state": "ready", "created_at": now, "updated_at": now})
                result = attachment_dump(db, service.owned(db, uid, "attachments", item_id, parent=False))
            return result
        except BaseException as error:
            # These exact paths were generated for this upload; existing files are never deleted here.
            for created in (temp, target):
                if created.exists():
                    created.unlink()
            if isinstance(error, OSError):
                raise ApiError(503, "STORAGE_FAILURE", "文件存储失败，请稍后重试") from error
            raise

    @router.get("/attachments/{item_id}")
    def metadata(item_id: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            return attachment_dump(db, visible_attachment(db, uid, item_id))

    @router.get("/attachments/{item_id}/content")
    def download(item_id: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            row = visible_attachment(db, uid, item_id)
            target = file_path(path, row["storage_key"])
            if not target.is_file() or target.stat().st_size != row["size"]:
                raise ApiError(503, "STORAGE_FAILURE", "附件文件缺失或大小异常，请联系维护者")
            return FileResponse(target, media_type=row["media_type"], filename=row["original_name"],
                                headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})

    @router.delete("/attachments/{item_id}")
    def delete(item_id: int, body: Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            row = visible_attachment(db, uid, item_id, deleted=True)
            service.revision(row, body.revision)
            if row["deleted_at"] is None:
                linked = binding(db, item_id)
                if linked:
                    parent = service.owned(db, uid, service.RESOURCES[linked[0]]["table"], linked[1])
                    if linked[0] == "mistakes" and not parent["body"].strip():
                        count = db.execute("SELECT count(*) FROM mistake_attachments WHERE parent_id=?", (parent["id"],)).fetchone()[0]
                        if count <= 1:
                            raise ApiError(409, "ATTACHMENT_REQUIRED", "请先补充题目正文，再移除最后一张截图")
                    service.modify(db, service.RESOURCES[linked[0]]["table"], linked[1], {}, now)
                for relation in ("note_attachments", "mistake_attachments"):
                    db.execute(f"DELETE FROM {relation} WHERE attachment_id=?", (item_id,))
                service.modify(db, "attachments", item_id, {"deleted_at": now}, now)
            return {"ok": True}

    @router.post("/attachments/{item_id}/restore")
    def restore(item_id: int, body: Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            row = visible_attachment(db, uid, item_id, deleted=True, parent=False)
            service.revision(row, body.revision)
            if not file_path(path, row["storage_key"]).is_file():
                raise ApiError(503, "STORAGE_FAILURE", "附件文件缺失")
            if row["deleted_at"] is not None:
                service.modify(db, "attachments", item_id, {"deleted_at": None}, now)
            return attachment_dump(db, service.owned(db, uid, "attachments", item_id, parent=False))
    return router
