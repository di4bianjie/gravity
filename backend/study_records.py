"""Daily reviews, recent resources and statistics with explicit Shanghai calendar boundaries."""
from datetime import datetime, date, time, timedelta, timezone
from fastapi import APIRouter, Depends, Query, Response
from database import transaction
from security import ApiError, user
import study_models as models
import study_service as service

SHANGHAI = timezone(timedelta(hours=8))
VISIT_TYPES = {"note": "notes", "mistake": "mistakes", "resource": "resources"}


def business_today(now):
    return datetime.fromtimestamp(now, SHANGHAI).date()


def checked_date(value, now=None):
    try:
        models.date_string(value)
        parsed = date.fromisoformat(value)
        if now is not None and parsed > business_today(now):
            raise ValueError()
        return value
    except (ValueError, TypeError):
        raise ApiError(422, "INVALID_REQUEST", "日期须为有效的 YYYY-MM-DD，复盘不能使用未来日期")


def review_save(db, uid, day, values, now):
    checked_date(day, now)
    expected = values.pop("revision")
    row = db.execute("SELECT * FROM daily_reviews WHERE uid=? AND review_date=?", (uid, day)).fetchone()
    if row:
        service.revision(row, expected)
        if row["deleted_at"] is not None:
            raise ApiError(409, "REVIEW_DELETED", "请先恢复已删除的复盘")
    elif expected != 0:
        raise ApiError(409, "REVISION_CONFLICT", "新建复盘须使用 revision=0")
    merged = {key: values.get(key, row[key] if row else "") for key in ("learned", "blocked", "tomorrow_plan")}
    if not any(value.strip() for value in merged.values()):
        raise ApiError(422, "INVALID_REQUEST", "复盘不能全部为空白")
    if row:
        service.modify(db, "daily_reviews", row["id"], values, now)
        item_id, created = row["id"], False
    else:
        item_id = service.insert(db, "daily_reviews", {**merged, "uid": uid, "review_date": day, "created_at": now, "updated_at": now})
        created = True
    return service.dump(service.owned(db, uid, "daily_reviews", item_id, parent=False)), created


def summary(db, uid, now):
    today = business_today(now)
    monday = today - timedelta(days=today.weekday())
    next_week = monday + timedelta(days=7)
    start = int(datetime.combine(monday, time(), SHANGHAI).timestamp())
    end = int(datetime.combine(next_week, time(), SHANGHAI).timestamp())
    def count(key, condition="", params=()):
        table = service.RESOURCES[key]["table"]
        return db.execute(f"SELECT count(*) FROM {table} t JOIN study_groups g ON g.id=t.group_id AND g.uid=t.uid "
                          f"WHERE t.uid=? AND t.deleted_at IS NULL AND g.deleted_at IS NULL {condition}", (uid, *params)).fetchone()[0]
    due = db.execute("SELECT min(t.due_date) FROM study_tasks t JOIN study_groups g ON g.id=t.group_id "
                     "WHERE t.uid=? AND t.deleted_at IS NULL AND g.deleted_at IS NULL AND t.done=0", (uid,)).fetchone()[0]
    return {"timezone": "Asia/Shanghai", "week_start": monday.isoformat(), "week_end_exclusive": next_week.isoformat(),
            "topics_mastered_this_week": count("topics", "AND mastered=1 AND mastered_at>=? AND mastered_at<?", (start, end)),
            "topics_total": count("topics"),
            "mistakes_resolved_this_week": count("mistakes", "AND status='understood' AND resolved_at>=? AND resolved_at<?", (start, end)),
            "mistakes_total": count("mistakes"), "tasks_pending": count("tasks", "AND done=0"), "next_due_date": due,
            "notes_total": count("notes"), "resources_total": count("resources")}


def build_records_router(path, clock, user_token):
    router = APIRouter(tags=["学习记录与统计"])

    @router.get("/me/daily-reviews")
    def reviews(deleted: bool = False, from_date: str | None = Query(None, alias="from"),
                to_date: str | None = Query(None, alias="to"), offset: int = Query(0, ge=0),
                limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            query, params = "SELECT * FROM daily_reviews WHERE uid=? AND (deleted_at IS NOT NULL)=?", [uid, deleted]
            for field, op, value in (("review_date", ">=", from_date), ("review_date", "<=", to_date)):
                if value is not None:
                    checked_date(value)
                    query += f" AND {field}{op}?"
                    params.append(value)
            if from_date and to_date and from_date > to_date:
                raise ApiError(422, "INVALID_REQUEST", "from 不能晚于 to")
            return service.page(db, query, tuple(params), offset, limit, order="review_date DESC,id DESC")

    def owned_review(db, uid, day, deleted=False):
        checked_date(day)
        row = db.execute("SELECT * FROM daily_reviews WHERE uid=? AND review_date=?", (uid, day)).fetchone()
        if not row or (not deleted and row["deleted_at"] is not None):
            service.missing()
        return row

    @router.get("/me/daily-reviews/{day}")
    def detail(day: str, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            return service.dump(owned_review(db, user(db, token, int(clock()))["id"], day))

    @router.put("/me/daily-reviews/{day}")
    def save(day: str, body: models.ReviewPatch, response: Response, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            value, created = review_save(db, uid, day, body.model_dump(exclude_unset=True), int(clock()))
            response.status_code = 201 if created else 200
            return value

    @router.delete("/me/daily-reviews/{day}")
    def delete(day: str, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            row = owned_review(db, uid, day, True)
            service.toggle_deleted(db, uid, "daily_reviews", row["id"], body.revision, now)
            return {"ok": True}

    @router.post("/me/daily-reviews/{day}/restore")
    def restore(day: str, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            uid = user(db, token, int(clock()))["id"]
            row = owned_review(db, uid, day, True)
            return service.dump(service.toggle_deleted(db, uid, "daily_reviews", row["id"], body.revision, int(clock()), True))

    @router.post("/me/recent-visits")
    def visit(body: models.Visit, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = user(db, token, int(clock()))["id"], int(clock())
            service.owned(db, uid, service.RESOURCES[VISIT_TYPES[body.object_type]]["table"], body.object_id)
            db.execute("INSERT INTO recent_visits VALUES(?,?,?,?) ON CONFLICT(uid,object_type,object_id) "
                       "DO UPDATE SET last_visited_at=excluded.last_visited_at", (uid, body.object_type, body.object_id, now))
            return {**body.model_dump(), "last_visited_at": now}

    @router.get("/me/recent-visits")
    def visits(offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            branches = []
            for kind, key in VISIT_TYPES.items():
                table = service.RESOURCES[key]["table"]
                branches.append(f"SELECT v.object_type,v.object_id,v.last_visited_at,t.title FROM recent_visits v "
                                f"JOIN {table} t ON v.object_id=t.id AND v.uid=t.uid "
                                f"JOIN study_groups g ON g.id=t.group_id AND g.uid=t.uid "
                                f"WHERE v.object_type='{kind}' AND v.uid=? AND t.deleted_at IS NULL AND g.deleted_at IS NULL")
            query = " UNION ALL ".join(branches)
            return service.page(db, query, (uid,) * len(branches), offset, limit, dict,
                                order="last_visited_at DESC,object_type,object_id DESC")

    @router.get("/me/study-summary")
    def stats(token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))["id"]
            return summary(db, uid, int(clock()))

    from study_imports import build_import_router
    router.include_router(build_import_router(path, clock, user_token))
    return router
