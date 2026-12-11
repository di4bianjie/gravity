"""Matching profile, question opt-in, recruitment and read-only radar APIs."""
import json
from fastapi import APIRouter, Depends, Query
from database import transaction
from security import ApiError, user, host
from matching_models import (TAGS, MatchingProfile, QuestionMatching, Project,
                             FeedbackInput, NotificationAck)
from matching_service import profile, nearby, acknowledge
from matching_rules import VERSION


def missing():
    raise ApiError(404, 'NOT_FOUND', '记录不存在或无权访问')


def check_revision(actual, expected):
    if actual != expected:
        raise ApiError(409, 'REVISION_CONFLICT', '资料已变化，请重新读取再保存')


def packed(row):
    return {**json.loads(row['payload']), 'revision': row['revision']}


def build_matching_router(path, clock, user_token, device_token, threshold, version):
    router = APIRouter(prefix='/api/v1', tags=['匹配与组队'])

    @router.get('/matching-tags')
    def tags():
        return dict(version='tags-v2', items=[dict(id=k, name=v) for k, v in TAGS.items()])

    @router.get('/me/matching-profile')
    def get_profile(token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))['id']
            return profile(db, uid)

    @router.put('/me/matching-profile')
    def save_profile(body: MatchingProfile, token=Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            uid = user(db, token, now)['id']
            check_revision(profile(db, uid)['revision'], body.revision)
            payload = body.model_dump(exclude={'revision'})
            db.execute('''INSERT INTO matching_profiles VALUES(?,?,?,?) ON CONFLICT(uid)
                DO UPDATE SET payload=excluded.payload,revision=excluded.revision,updated_at=excluded.updated_at''',
                (uid, json.dumps(payload, ensure_ascii=False), body.revision+1, now))
            return {**payload, 'revision': body.revision+1}

    def own_question(db, uid, qid):
        row = db.execute('SELECT * FROM questions WHERE id=? AND author_uid=? AND deleted_at IS NULL',
                         (qid, uid)).fetchone()
        if not row:
            missing()
        return row

    @router.get('/questions/{qid}/matching')
    def get_question(qid: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))['id']
            own_question(db, uid, qid)
            row = db.execute('SELECT * FROM question_matching WHERE question_id=?', (qid,)).fetchone()
            return packed(row) if row else dict(revision=0, enabled=False, status='closed', expires_at=None, requirements=[])

    @router.put('/questions/{qid}/matching')
    def save_question(qid: int, body: QuestionMatching, token=Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            uid = user(db, token, now)['id']
            own_question(db, uid, qid)
            row = db.execute('SELECT revision FROM question_matching WHERE question_id=?', (qid,)).fetchone()
            check_revision(row['revision'] if row else 0, body.revision)
            payload = body.model_dump(exclude={'revision'})
            db.execute('''INSERT INTO question_matching VALUES(?,?,?,?) ON CONFLICT(question_id)
                DO UPDATE SET payload=excluded.payload,revision=excluded.revision,updated_at=excluded.updated_at''',
                (qid, json.dumps(payload, ensure_ascii=False), body.revision+1, now))
            return {**payload, 'revision': body.revision+1}

    def own_project(db, uid, pid):
        row = db.execute('SELECT * FROM research_projects WHERE id=? AND owner_uid=?', (pid, uid)).fetchone()
        if not row:
            missing()
        return row

    @router.post('/research-projects', status_code=201)
    def create_project(body: Project, token=Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            uid = user(db, token, now)['id']
            check_revision(0, body.revision)
            pid = db.execute('INSERT INTO research_projects(owner_uid,payload,updated_at) VALUES(?,?,?)',
                             (uid, json.dumps(body.model_dump(exclude={'revision'}), ensure_ascii=False), now)).lastrowid
            return {'id': pid, 'owner_uid': uid, **packed(own_project(db, uid, pid))}

    @router.get('/research-projects')
    def projects(offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))['id']
            total = db.execute('SELECT count(*) FROM research_projects WHERE owner_uid=?', (uid,)).fetchone()[0]
            rows = db.execute('SELECT * FROM research_projects WHERE owner_uid=? ORDER BY id DESC LIMIT ? OFFSET ?',
                              (uid, limit, offset)).fetchall()
            return dict(items=[{'id': r['id'], 'owner_uid': uid, **packed(r)} for r in rows],
                        total=total, offset=offset, limit=limit)

    @router.get('/research-projects/{pid}')
    def project(pid: int, token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            uid = user(db, token, int(clock()))['id']
            row = own_project(db, uid, pid)
            return {'id': pid, 'owner_uid': uid, **packed(row)}

    @router.put('/research-projects/{pid}')
    def update_project(pid: int, body: Project, token=Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            uid = user(db, token, now)['id']
            row = own_project(db, uid, pid)
            check_revision(row['revision'], body.revision)
            payload = body.model_dump(exclude={'revision'})
            db.execute('UPDATE research_projects SET payload=?,revision=revision+1,updated_at=? WHERE id=?',
                       (json.dumps(payload, ensure_ascii=False), now, pid))
            return {'id': pid, 'owner_uid': uid, **payload, 'revision': body.revision+1}

    @router.get('/nearby-matches')
    def matches(token=Depends(user_token)):
        with transaction(path, writing=False) as db:
            now = int(clock())
            actor = user(db, token, now)
            if version == 'legacy':
                from discovery import radar_result
                return radar_result(db, actor, now, threshold=threshold)
            return nearby(db, actor, now, threshold)

    @router.post('/matching-feedback', status_code=201)
    def feedback(body: FeedbackInput, token=Depends(user_token)):
        with transaction(path) as db:
            now = int(clock())
            actor = user(db, token, now)
            if not any(n['user_id'] == body.target_uid for n in nearby(db, actor, now, threshold)['nodes']):
                missing()
            fid = db.execute('''INSERT INTO matching_feedback(viewer_uid,target_uid,action,algorithm_version,created_at)
                VALUES(?,?,?,?,?)''', (actor['id'], body.target_uid, body.action, VERSION, now)).lastrowid
            return dict(id=fid, action=body.action)

    @router.post('/device/notifications/{nid}/ack')
    def ack(nid: str, body: NotificationAck, token=Depends(device_token)):
        with transaction(path) as db:
            if version != 'rules':
                raise ApiError(409, 'MATCHING_DISABLED', '旧算法模式不发送新提醒')
            now = int(clock())
            return acknowledge(db, host(db, token, now), nid, body.state, now, threshold)

    return router
