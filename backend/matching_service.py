"""Batch-load authorized inputs; GET is read-only, device delivery is transactional."""
import json
import secrets
from discovery import normalize, WINDOW_SECONDS
from matching_models import ALIASES
from matching_rules import VERSION, pair_score
from security import ApiError

DEFAULT_PROFILE = dict(matching_enabled=False, allow_help_requests=False, open_to_projects=False,
                       interests=[], skills=[], needs=[])


def profile(db, uid):
    row = db.execute('SELECT * FROM matching_profiles WHERE uid=?', (uid,)).fetchone()
    return {**(json.loads(row['payload']) if row else DEFAULT_PROFILE),
            'revision': row['revision'] if row else 0}


def load_inputs(db, uids, now):
    # All inputs are loaded for the current authorized candidate pool only.
    marks = ','.join('?' for _ in uids)
    users = {r['id']: r for r in db.execute(f'SELECT * FROM users WHERE id IN ({marks})', uids)}
    profiles = {r['uid']: json.loads(r['payload']) for r in db.execute(
        f'SELECT uid,payload FROM matching_profiles WHERE uid IN ({marks})', uids)}
    result = {}
    for uid, row in users.items():
        p = profiles.get(uid, DEFAULT_PROFILE)
        enabled = bool(p['matching_enabled'])
        legacy = [ALIASES.get(t.lower(), t) for t in normalize(json.loads(row['tags']))]
        result[uid] = dict(uid=uid, nickname=row['nickname'], interests=p['interests'] if enabled else legacy,
                           enabled=enabled, profile=p, questions=[], projects=[])
    for row in db.execute(f'''SELECT q.id,q.author_uid,q.title,m.payload FROM questions q
            JOIN question_matching m ON m.question_id=q.id
            WHERE q.deleted_at IS NULL AND q.author_uid IN ({marks})''', uids):
        p = json.loads(row['payload'])
        if p['enabled'] and p['status'] == 'open' and p['expires_at'] > now:
            result[row['author_uid']]['questions'].append({**p, 'id': row['id'], 'title': row['title']})
    for row in db.execute(f'SELECT * FROM research_projects WHERE owner_uid IN ({marks})', uids):
        p = json.loads(row['payload'])
        if p['status'] == 'open' and p['expires_at'] > now:
            result[row['owner_uid']]['projects'].append({**p, 'id': row['id']})
    return result


def nearby(db, viewer, now, threshold=0.20, *, pair=None):
    empty = dict(algorithm_version=VERSION, tag_version='tags-v2', nodes=[], ttl_seconds=0)
    if not viewer['discover'] or not viewer['public']:
        return empty
    scope = 'AND o.host=? AND o.beacon=?' if pair else ''
    rows = db.execute(f'''SELECT u.id,u.nickname,o.seen,o.rssi,s.until_s
        FROM observed o JOIN devices h ON h.id=o.host
        JOIN sessions s ON s.did=o.beacon JOIN devices b ON b.id=s.did
        JOIN users u ON u.id=b.uid
        WHERE h.uid=? AND u.id<>? AND u.discover=1 AND u.public=1
        AND s.until_s>? AND o.seen>? {scope}
        ORDER BY o.seen DESC,o.host,o.beacon''',
        (viewer['id'], viewer['id'], now, now-WINDOW_SECONDS, *(pair or ()))).fetchall()
    candidates = {}
    for row in rows:
        candidates.setdefault(row['id'], row)
    if not candidates:
        return empty
    inputs = load_inputs(db, [viewer['id'], *candidates], now)
    nodes = []
    for uid, row in candidates.items():
        scored = pair_score(inputs[viewer['id']], inputs[uid], now, threshold)
        if not scored['matched']:
            continue
        expiry = min([row['seen']+WINDOW_SECONDS, row['until_s']] +
                     [e['expires_at'] for e in scored['channels'] if 'expires_at' in e])
        nodes.append(dict(user_id=uid, nickname=row['nickname'], **scored, method=VERSION,
                          last_seen=row['seen'], rssi=row['rssi'], signal='observed', demo=False,
                          expires_in_seconds=expiry-now))
    nodes.sort(key=lambda n: (-n['score'], -n['channel_count'], -n['last_seen'], n['user_id']))
    return {**empty, 'nodes': nodes, 'ttl_seconds': min((n['expires_in_seconds'] for n in nodes), default=0)}


def device_notifications(db, gateway, result, now):
    """Return retryable commands to this host only; device must deduplicate IDs."""
    commands = []
    active_ids = {n['user_id'] for n in result['nodes']}
    for row in db.execute('SELECT * FROM matching_notifications WHERE host_id=?', (gateway['id'],)).fetchall():
        if row['target_uid'] not in active_ids or row['expires_at'] <= now:
            db.execute("UPDATE matching_notifications SET state='expired' WHERE host_id=? AND target_uid=?",
                       (gateway['id'], row['target_uid']))
    for node in result['nodes']:
        # Use this specific host's observation, never a sibling host's observation.
        observation = db.execute('''SELECT s.digest,s.until_s,o.seen FROM observed o
            JOIN sessions s ON s.did=o.beacon JOIN devices b ON b.id=s.did
            WHERE o.host=? AND b.uid=? AND s.until_s>? AND o.seen>?
            ORDER BY o.seen DESC,o.beacon LIMIT 1''',
            (gateway['id'], node['user_id'], now, now-WINDOW_SECONDS)).fetchone()
        if not observation:
            continue
        expiry = min(now+node['expires_in_seconds'], observation['seen']+WINDOW_SECONDS, observation['until_s'])
        handle = observation['digest'][:16]
        row = db.execute('SELECT * FROM matching_notifications WHERE host_id=? AND target_uid=?',
                         (gateway['id'], node['user_id'])).fetchone()
        # No new logical notification inside cooldown, even after leave/re-enter.
        if row and now-row['created_at'] < 60:
            if row['state'] != 'pending' or row['expires_at'] <= now or row['target_handle'] != handle:
                continue
            expiry = min(expiry, row['expires_at'])
            if now-row['last_attempt_at'] < 2:
                continue
            nid = row['notification_id']
            db.execute('UPDATE matching_notifications SET expires_at=?,last_attempt_at=? WHERE notification_id=?',
                       (expiry, now, nid))
        else:
            nid = secrets.token_hex(8)
            db.execute('''INSERT INTO matching_notifications VALUES(?,?,?,?,?,?,?,?)
                ON CONFLICT(host_id,target_uid) DO UPDATE SET notification_id=excluded.notification_id,
                target_handle=excluded.target_handle,created_at=excluded.created_at,expires_at=excluded.expires_at,
                last_attempt_at=excluded.last_attempt_at,state=excluded.state''',
                (gateway['id'], node['user_id'], nid, handle, now, expiry, now, 'pending'))
        commands.append(dict(notification_id=nid, target_handle=handle, should_notify=True, expires_at=expiry,
                             protocol_version=1))
    return commands


def acknowledge(db, gateway, nid, state, now, threshold):
    row = db.execute('SELECT * FROM matching_notifications WHERE notification_id=? AND host_id=?',
                     (nid, gateway['id'])).fetchone()
    if not row:
        raise ApiError(404, 'NOT_FOUND', '提醒不存在或不属于该设备')
    viewer = db.execute('SELECT * FROM users WHERE id=?', (gateway['uid'],)).fetchone()
    current = nearby(db, viewer, now, threshold)
    observation = db.execute('''SELECT 1 FROM observed o JOIN sessions s ON s.did=o.beacon
        JOIN devices b ON b.id=s.did WHERE o.host=? AND b.uid=? AND s.until_s>?
        AND o.seen>? AND substr(s.digest,1,16)=?''',
        (gateway['id'], row['target_uid'], now, now-WINDOW_SECONDS, row['target_handle'])).fetchone()
    if row['expires_at'] <= now or row['state'] == 'expired' or not any(
            n['user_id'] == row['target_uid'] for n in current['nodes']) or not observation:
        raise ApiError(409, 'NOTIFICATION_EXPIRED', '匹配依据已失效，不能确认旧提醒')
    # Never downgrade received to sent; duplicate ACK is idempotent.
    state = 'received' if row['state'] == 'received' else state
    db.execute('UPDATE matching_notifications SET state=? WHERE notification_id=?', (state, nid))
    return dict(notification_id=nid, state=state, evidence='device_reported')
