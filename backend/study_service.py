"""Workspace persistence. Table names originate only from this fixed registry."""
from security import ApiError

RESOURCES = {
    "tasks": {"table": "study_tasks", "flag": "done", "time": "completed_at"},
    "topics": {"table": "study_topics", "flag": "mastered", "time": "mastered_at"},
    "notes": {"table": "study_notes"},
    "resources": {"table": "study_resources"},
    "mistakes": {"table": "study_mistakes"},
}


def missing():
    raise ApiError(404, "NOT_FOUND", "记录不存在或不可访问")


def group(db, uid, group_id, *, deleted=False):
    row = db.execute("SELECT * FROM study_groups WHERE id=? AND uid=?", (group_id, uid)).fetchone()
    if not row or (not deleted and row["deleted_at"] is not None):
        missing()
    return row


def owned(db, uid, table, item_id, *, deleted=False, parent=True):
    row = db.execute(f"SELECT * FROM {table} WHERE id=? AND uid=?", (item_id, uid)).fetchone()
    if not row or (not deleted and row["deleted_at"] is not None):
        missing()
    if parent and "group_id" in row.keys():
        group(db, uid, row["group_id"])
    return row


def revision(row, expected):
    if row["revision"] != expected:
        raise ApiError(409, "REVISION_CONFLICT", "记录已被修改，请重新读取")


def dump(row):
    value = dict(row)
    value.pop("uid", None)
    for key in ("done", "mastered"):
        if key in value:
            value[key] = bool(value[key])
    return value


def item_dump(db, key, row):
    value = dump(row)
    if key in ("notes", "mistakes"):
        relation = "note_attachments" if key == "notes" else "mistake_attachments"
        value["attachment_ids"] = [r[0] for r in db.execute(
            f"SELECT attachment_id FROM {relation} WHERE parent_id=? ORDER BY position,attachment_id", (row["id"],))]
    return value


def page(db, query, params, offset, limit, serializer=dump, order="created_at,id"):
    total = db.execute(f"SELECT count(*) FROM ({query})", params).fetchone()[0]
    rows = db.execute(f"{query} ORDER BY {order} LIMIT ? OFFSET ?", (*params, limit, offset)).fetchall()
    return {"items": [serializer(row) for row in rows], "total": total, "offset": offset, "limit": limit}


def insert(db, table, values):
    keys = list(values)
    marks = ",".join("?" for _ in keys)
    return db.execute(f"INSERT INTO {table}({','.join(keys)}) VALUES({marks})", tuple(values.values())).lastrowid


def modify(db, table, item_id, values, now):
    values = {**values, "updated_at": now}
    db.execute(f"UPDATE {table} SET " + ",".join(f"{key}=?" for key in values) +
               ",revision=revision+1 WHERE id=?", (*values.values(), item_id))


def defaults_for(key, data, now, old=None, *, imported=False):
    meta = RESOURCES[key]
    if "flag" in meta:
        flag, stamp = meta["flag"], meta["time"]
        if flag in data:
            data[stamp] = ((old[stamp] if old and old[flag] else (None if imported else now))
                           if data[flag] else None)
    if key == "mistakes" and "status" in data:
        data["resolved_at"] = ((old["resolved_at"] if old and old["status"] == "understood" else
                               (None if imported else now)) if data["status"] == "understood" else None)
    return data


def create_item(db, uid, key, group_id, data, now, *, imported=False):
    group(db, uid, group_id)
    attachments = data.pop("attachment_ids", [])
    defaults_for(key, data, now, imported=imported)
    if key == "mistakes" and not data.get("body", "").strip() and not attachments:
        raise ApiError(422, "INVALID_REQUEST", "错题须提供题目正文或截图")
    table = RESOURCES[key]["table"]
    item_id = insert(db, table, {**data, "uid": uid, "group_id": group_id, "created_at": now, "updated_at": now})
    if key in ("notes", "mistakes"):
        from study_files import bind_attachments
        bind_attachments(db, uid, key, item_id, attachments)
    return item_dump(db, key, owned(db, uid, table, item_id))


def update_item(db, uid, key, item_id, data, now):
    table = RESOURCES[key]["table"]
    row = owned(db, uid, table, item_id)
    revision(row, data.pop("revision"))
    attachments = data.pop("attachment_ids", None)
    defaults_for(key, data, now, row)
    if key == "mistakes":
        ids = item_dump(db, key, row)["attachment_ids"] if attachments is None else attachments
        if not data.get("body", row["body"]).strip() and not ids:
            raise ApiError(422, "INVALID_REQUEST", "错题须提供题目正文或截图")
    if attachments is not None:
        from study_files import bind_attachments
        bind_attachments(db, uid, key, item_id, attachments)
    modify(db, table, item_id, data, now)
    return item_dump(db, key, owned(db, uid, table, item_id))


def toggle_deleted(db, uid, table, item_id, expected, now, restore=False):
    row = owned(db, uid, table, item_id, deleted=True, parent=False)
    revision(row, expected)
    if "group_id" in row.keys():
        parent = group(db, uid, row["group_id"], deleted=True)
        if parent["deleted_at"] is not None:
            if restore:
                raise ApiError(409, "PARENT_DELETED", "请先恢复所属分组")
            missing()
    if (row["deleted_at"] is None) == restore:
        return row
    modify(db, table, item_id, {"deleted_at": None if restore else now}, now)
    if table == "study_groups" and not restore:
        db.execute("UPDATE user_preferences SET primary_group_id=NULL,revision=revision+1 WHERE uid=? AND primary_group_id=?",
                   (uid, item_id))
    return owned(db, uid, table, item_id, deleted=True, parent=False)


def group_dump(db, row):
    value = dump(row)
    value["counts"] = {}
    for key, meta in RESOURCES.items():
        table = meta["table"]
        value["counts"][key] = db.execute(f"SELECT count(*) FROM {table} WHERE group_id=? AND deleted_at IS NULL", (row["id"],)).fetchone()[0]
    return value
