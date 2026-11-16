"""Versioned import protocol. Preview never writes, execution is one transaction."""
import hashlib
import json
from typing import Literal
from pydantic import Field, ValidationError, create_model, model_validator
from fastapi import APIRouter, Depends, Response
from schemas import Input
from database import transaction
from security import ApiError, user
import study_models as models
import study_service as service

KINDS = {"groups": models.GroupCreate, "tasks": models.TaskCreate, "topics": models.TopicCreate,
         "notes": models.NoteCreate, "resources": models.ResourceCreate, "mistakes": models.MistakeCreate}
STAMPS = {"tasks": ("done", "completed_at"), "topics": ("mastered", "mastered_at"),
          "mistakes": ("status", "resolved_at")}


class ImportData(Input):
    schema_version: Literal[1]
    source_id: str = Field(min_length=1, max_length=128)
    groups: list[dict] = Field(default_factory=list)
    tasks: list[dict] = Field(default_factory=list)
    topics: list[dict] = Field(default_factory=list)
    notes: list[dict] = Field(default_factory=list)
    resources: list[dict] = Field(default_factory=list)
    mistakes: list[dict] = Field(default_factory=list)
    daily_reviews: list[dict] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def version_is_integer(cls, raw):
        if isinstance(raw, dict) and type(raw.get("schema_version")) is not int:
            raise ValueError("schema_version 必须为整数")
        return raw


class ExecuteImport(Input):
    data: ImportData
    expected_payload_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


class ImportedReview(Input):
    local_id: str = Field(min_length=1, max_length=128)
    review_date: str
    learned: str = Field(default="", max_length=4000)
    blocked: str = Field(default="", max_length=4000)
    tomorrow_plan: str = Field(default="", max_length=4000)


ENTRY_MODELS = {}
for kind, base in KINDS.items():
    fields = {"local_id": (str, Field(min_length=1, max_length=128))}
    if kind != "groups":
        fields["group_local_id"] = (str, Field(min_length=1, max_length=128))
    if kind in STAMPS:
        fields[STAMPS[kind][1]] = (int | None, Field(default=None, ge=0))
    ENTRY_MODELS[kind] = create_model("Import_" + kind, __base__=base, **fields)
ENTRY_MODELS["daily_reviews"] = ImportedReview


def payload_hash(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def normalized_envelope(raw):
    # Literal accepts some numerically equal values; reject them explicitly at the wire boundary.
    if type(raw.get("schema_version")) is not int:
        raise ApiError(422, "INVALID_REQUEST", "schema_version 必须是整数 1")
    try:
        return ImportData.model_validate(raw)
    except ValidationError as error:
        raise ApiError(422, "INVALID_REQUEST", "导入外层字段或数据版本不合法") from error


def analyze(db, uid, raw, now):
    data = normalized_envelope(raw)
    digest = payload_hash(raw)
    counts = {kind: len(getattr(data, kind)) for kind in ENTRY_MODELS}
    errors, records = [], {kind: [] for kind in ENTRY_MODELS}
    if sum(counts.values()) > 1000:
        errors.append({"path": "", "code": "IMPORT_LIMIT", "message": "每批最多 1000 条记录"})
    if len(json.dumps(raw, ensure_ascii=False).encode()) > 2 * 1024 * 1024:
        errors.append({"path": "", "code": "IMPORT_LIMIT", "message": "导入 JSON 最多 2 MiB"})
    if errors:
        return {"valid": False, "counts": counts, "errors": errors, "payload_hash": digest, "existing_batch_id": None}, records, data
    existing = db.execute("SELECT * FROM study_import_batches WHERE uid=? AND source_id=?", (uid, data.source_id)).fetchone()
    if existing:
        if existing["payload_hash"] != digest:
            errors.append({"path": "source_id", "code": "IMPORT_SOURCE_CONFLICT", "message": "来源 ID 已用于其他内容"})
        return {"valid": not errors, "counts": counts, "errors": errors, "payload_hash": digest,
                "existing_batch_id": existing["id"]}, records, data
    group_ids, seen_dates, used_attachments = set(), set(), set()
    for kind, schema in ENTRY_MODELS.items():
        seen = set()
        for index, raw_item in enumerate(getattr(data, kind)):
            prefix = f"{kind}.{index}"
            try:
                record = schema.model_validate(raw_item).model_dump()
                local_id = record["local_id"]
                if local_id in seen:
                    raise ApiError(422, "IMPORT_DUPLICATE_ID", "同类 local_id 重复")
                seen.add(local_id)
                if kind == "groups":
                    group_ids.add(local_id)
                elif kind != "daily_reviews" and record["group_local_id"] not in group_ids:
                    raise ApiError(422, "IMPORT_REFERENCE_INVALID", "找不到 group_local_id")
                if kind in STAMPS:
                    flag, stamp = STAMPS[kind]
                    enabled = record[flag] == ("understood" if kind == "mistakes" else True)
                    if record[stamp] is not None and (record[stamp] > now or not enabled):
                        raise ApiError(422, "IMPORT_TIME_INVALID", "完成时间须与状态一致且不能晚于当前时间")
                if kind == "daily_reviews":
                    from study_records import checked_date
                    day = checked_date(record["review_date"], now)
                    if day in seen_dates or db.execute("SELECT 1 FROM daily_reviews WHERE uid=? AND review_date=?", (uid, day)).fetchone():
                        raise ApiError(409, "IMPORT_REVIEW_CONFLICT", "复盘日期重复或与云端已有记录冲突")
                    seen_dates.add(day)
                    if not any(record[k].strip() for k in ("learned", "blocked", "tomorrow_plan")):
                        raise ApiError(422, "INVALID_REQUEST", "复盘不能全部为空白")
                if kind in ("notes", "mistakes"):
                    from study_files import visible_attachment, binding
                    ids = record["attachment_ids"]
                    if len(ids) != len(set(ids)) or any(i <= 0 for i in ids):
                        raise ApiError(422, "IMPORT_ATTACHMENT_INVALID", "附件编号重复或不合法")
                    for aid in ids:
                        visible_attachment(db, uid, aid)
                        if aid in used_attachments or binding(db, aid):
                            raise ApiError(409, "ATTACHMENT_BOUND", "附件已经绑定或在批次中重复使用")
                        used_attachments.add(aid)
                    if kind == "mistakes" and not record["body"].strip() and not ids:
                        raise ApiError(422, "INVALID_REQUEST", "错题须提供正文或截图")
                records[kind].append(record)
            except ValidationError as error:
                for item in error.errors():
                    errors.append({"path": prefix + "." + ".".join(map(str, item["loc"])),
                                   "code": "INVALID_REQUEST", "message": "字段类型、长度或内容不符合规范"})
            except ApiError as error:
                errors.append({"path": prefix, "code": error.code, "message": error.message})
    return {"valid": not errors, "counts": counts, "errors": errors, "payload_hash": digest,
            "existing_batch_id": None}, records, data


def execute(db, uid, raw, expected, now):
    preview, records, data = analyze(db, uid, raw, now)
    if expected != preview["payload_hash"]:
        raise ApiError(409, "IMPORT_PREVIEW_CHANGED", "内容与预览不一致，请重新预览")
    if not preview["valid"]:
        code = "IMPORT_SOURCE_CONFLICT" if any(e["code"] == "IMPORT_SOURCE_CONFLICT" for e in preview["errors"]) else "IMPORT_INVALID"
        raise ApiError(409 if code == "IMPORT_SOURCE_CONFLICT" else 422, code, "导入校验失败，请查看预览中的逐项错误")
    if preview["existing_batch_id"] is not None:
        row = db.execute("SELECT result FROM study_import_batches WHERE id=?", (preview["existing_batch_id"],)).fetchone()
        return json.loads(row[0]), False
    mapping, group_map = {}, {}
    batch_id = service.insert(db, "study_import_batches", {"uid": uid, "source_id": data.source_id,
        "schema_version": 1, "payload_hash": preview["payload_hash"], "status": "completed", "result": "{}", "created_at": now})
    for kind, items in records.items():
        mapping[kind] = {}
        for item in items:
            item = dict(item)
            local_id = item.pop("local_id")
            if kind == "groups":
                item_id = service.insert(db, "study_groups", {**item, "uid": uid, "created_at": now, "updated_at": now})
                group_map[local_id] = item_id
            elif kind == "daily_reviews":
                item_id = service.insert(db, "daily_reviews", {**item, "uid": uid, "created_at": now, "updated_at": now})
            else:
                group_id = group_map[item.pop("group_local_id")]
                stamp = STAMPS.get(kind, (None, None))[1]
                timestamp = item.pop(stamp) if stamp else None
                created = service.create_item(db, uid, kind, group_id, item, now, imported=True)
                item_id = created["id"]
                if stamp:
                    # Unknown historical time remains NULL instead of becoming today's progress.
                    db.execute(f"UPDATE {service.RESOURCES[kind]['table']} SET {stamp}=? WHERE id=?", (timestamp, item_id))
            mapping[kind][local_id] = item_id
            db.execute("INSERT INTO study_import_items VALUES(?,?,?,?)", (batch_id, kind, local_id, item_id))
    result = {"batch_id": batch_id, "status": "completed", "counts": preview["counts"], "mapping": mapping,
              "time_policy": "missing_completion_times_remain_null"}
    db.execute("UPDATE study_import_batches SET result=? WHERE id=?", (json.dumps(result, ensure_ascii=False), batch_id))
    return result, True


def build_import_router(path, clock, user_token):
    router = APIRouter(tags=["学习数据导入"])

    @router.post("/me/study-imports/preview")
    def preview(body: dict, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            return analyze(db, uid, body, int(clock()))[0]

    @router.post("/me/study-imports")
    def submit(body: ExecuteImport, response: Response, token=Depends(user_token)):
        # exclude_unset retains the exact normalized JSON supplied to preview, including omitted defaults.
        raw = body.data.model_dump(exclude_unset=True)
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            result, created = execute(db, uid, raw, body.expected_payload_hash, int(clock()))
            response.status_code = 201 if created else 200
            return result

    @router.get("/me/study-imports/{batch_id}")
    def batch(batch_id: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            row = db.execute("SELECT result FROM study_import_batches WHERE id=? AND uid=?", (batch_id, uid)).fetchone()
            if not row:
                service.missing()
            return json.loads(row[0])
    return router
