"""Study routes reuse the existing authentication, error handling and SQLite transactions."""
from fastapi import APIRouter, Depends, Query
from database import transaction
from discovery import STANDARD_TAGS, TAG_ALIASES
from security import ApiError, user
import study_models as models
import study_service as service


def build_router(path, clock, user_token):
    router = APIRouter(prefix="/api/v1", tags=["个人学习空间"])

    @router.get("/interest-tags", tags=["词表"])
    def vocabulary():
        return {"version": "tags-v1", "items": [
            {"id": key, "label": label, "aliases": sorted(alias for alias, target in TAG_ALIASES.items()
             if target == label and alias not in (key, label))}
            for key, label in STANDARD_TAGS.items()]}

    def actor(db, token):
        return user(db, token, int(clock()))["id"]

    @router.get("/me/preferences")
    def preferences(token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = actor(db, token)
            row = db.execute("SELECT * FROM user_preferences WHERE uid=?", (uid,)).fetchone()
            return service.dump(row) if row else {"primary_group_id": None, "timezone": "Asia/Shanghai", "revision": 1}

    @router.put("/me/preferences")
    def save_preferences(body: models.Preferences, token=Depends(user_token)):
        with transaction(path) as db:
            uid = actor(db, token)
            db.execute("INSERT OR IGNORE INTO user_preferences(uid) VALUES(?)", (uid,))
            row = db.execute("SELECT * FROM user_preferences WHERE uid=?", (uid,)).fetchone()
            service.revision(row, body.revision)
            if body.primary_group_id is not None:
                service.group(db, uid, body.primary_group_id)
            db.execute("UPDATE user_preferences SET primary_group_id=?,revision=revision+1 WHERE uid=?", (body.primary_group_id, uid))
            return service.dump(db.execute("SELECT * FROM user_preferences WHERE uid=?", (uid,)).fetchone())

    @router.get("/study-groups")
    def groups(deleted: bool = False, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100),
               token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = actor(db, token)
            return service.page(db, "SELECT * FROM study_groups WHERE uid=? AND (deleted_at IS NOT NULL)=?",
                                (uid, deleted), offset, limit, order="position,id")

    @router.post("/study-groups", status_code=201)
    def create_group(body: models.GroupCreate, token=Depends(user_token)):
        with transaction(path) as db:
            uid, now = actor(db, token), int(clock())
            item_id = service.insert(db, "study_groups", {**body.model_dump(), "uid": uid, "created_at": now, "updated_at": now})
            return service.dump(service.group(db, uid, item_id))

    @router.get("/study-groups/{item_id}")
    def group_detail(item_id: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            return service.group_dump(db, service.group(db, actor(db, token), item_id))

    @router.put("/study-groups/{item_id}")
    def update_group(item_id: int, body: models.GroupPatch, token=Depends(user_token)):
        with transaction(path) as db:
            uid = actor(db, token)
            row = service.group(db, uid, item_id)
            service.revision(row, body.revision)
            values = body.model_dump(exclude_unset=True)
            values.pop("revision")
            service.modify(db, "study_groups", item_id, values, int(clock()))
            return service.dump(service.group(db, uid, item_id))

    @router.delete("/study-groups/{item_id}")
    def delete_group(item_id: int, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            service.toggle_deleted(db, actor(db, token), "study_groups", item_id, body.revision, int(clock()))
            return {"ok": True}

    @router.post("/study-groups/{item_id}/restore")
    def restore_group(item_id: int, body: models.Revision, token=Depends(user_token)):
        with transaction(path) as db:
            return service.dump(service.toggle_deleted(db, actor(db, token), "study_groups", item_id, body.revision, int(clock()), True))

    def register_resource(key, create_schema, update_schema):
        table = service.RESOURCES[key]["table"]

        def collection(group_id: int, deleted: bool = False,
                       done: bool | None = None, mastered: bool | None = None, status: str | None = None,
                       offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
            with transaction(path, writing=False) as db:
                uid = actor(db, token)
                service.group(db, uid, group_id)
                query = f"SELECT * FROM {table} WHERE uid=? AND group_id=? AND (deleted_at IS NOT NULL)=?"
                params = [uid, group_id, deleted]
                for field, value in (("done", done), ("mastered", mastered), ("status", status)):
                    if value is not None:
                        expected = service.RESOURCES[key].get("flag") == field or (key == "mistakes" and field == "status")
                        if not expected or (field == "status" and value not in ("pending", "discussion", "understood")):
                            raise ApiError(422, "INVALID_REQUEST", "状态过滤参数不适用或不合法")
                        query += f" AND {field}=?"
                        params.append(value)
                return service.page(db, query, tuple(params), offset, limit, lambda row: service.item_dump(db, key, row))

        def create(group_id: int, body: create_schema, token=Depends(user_token)):
            with transaction(path) as db:
                return service.create_item(db, actor(db, token), key, group_id, body.model_dump(), int(clock()))

        def detail(item_id: int, token=Depends(user_token)):
            with transaction(path, writing=False) as db:
                return service.item_dump(db, key, service.owned(db, actor(db, token), table, item_id))

        def update(item_id: int, body: update_schema, token=Depends(user_token)):
            with transaction(path) as db:
                return service.update_item(db, actor(db, token), key, item_id, body.model_dump(exclude_unset=True), int(clock()))

        def delete(item_id: int, body: models.Revision, token=Depends(user_token)):
            with transaction(path) as db:
                service.toggle_deleted(db, actor(db, token), table, item_id, body.revision, int(clock()))
                return {"ok": True}

        def restore(item_id: int, body: models.Revision, token=Depends(user_token)):
            with transaction(path) as db:
                return service.item_dump(db, key, service.toggle_deleted(db, actor(db, token), table, item_id, body.revision, int(clock()), True))

        router.add_api_route(f"/study-groups/{{group_id}}/{key}", collection, methods=["GET"], name=key+"_list")
        router.add_api_route(f"/study-groups/{{group_id}}/{key}", create, methods=["POST"], status_code=201, name=key+"_create")
        for method, handler in (("GET", detail), ("PUT", update), ("DELETE", delete)):
            router.add_api_route(f"/{key}/{{item_id}}", handler, methods=[method], name=key+"_"+method.lower())
        router.add_api_route(f"/{key}/{{item_id}}/restore", restore, methods=["POST"], name=key+"_restore")

    register_resource("tasks", models.TaskCreate, models.TaskPatch)
    register_resource("topics", models.TopicCreate, models.TopicPatch)
    register_resource("notes", models.NoteCreate, models.NotePatch)
    register_resource("resources", models.ResourceCreate, models.ResourcePatch)
    register_resource("mistakes", models.MistakeCreate, models.MistakePatch)
    from study_files import build_file_router
    router.include_router(build_file_router(path, clock, user_token))
    from study_records import build_records_router
    router.include_router(build_records_router(path, clock, user_token))
    return router
