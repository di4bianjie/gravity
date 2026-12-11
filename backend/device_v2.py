"""Device pairing and event ordering inside the caller's SQLite write transaction."""
import json
import secrets

from discovery import visible
from matching_service import nearby
from security import ApiError, digest

MAX_TEST_TTL = 1800
CLEAR_HISTORY_SECONDS = 7 * 24 * 3600


def _pair_session(db, host, session_digest):
    row = db.execute("""SELECT m.*,s.until_s AS live_until
        FROM managed_device_sessions m
        JOIN managed_device_pairs p ON p.host=m.host AND p.beacon=m.beacon
        JOIN devices b ON b.id=m.beacon AND b.kind='beacon'
        JOIN users u ON u.id=b.uid AND u.discover=1
        LEFT JOIN sessions s ON s.did=m.beacon AND s.digest=m.session_digest
        WHERE m.host=? AND m.session_digest=? AND m.state IN ('current','retired')""",
        (host, session_digest)).fetchone()
    if row is None:
        raise ApiError(403, 'PAIR_SESSION_FORBIDDEN', '该主机没有此配对会话的授权')
    return row


def _reply(accepted=0, snapshot=None):
    snapshot = snapshot or {'nodes': [], 'ttl_seconds': 0}
    nodes = snapshot['nodes']
    return {**snapshot, 'accepted': accepted, 'paired_match': bool(nodes),
            'feedback': {'match_count': len(nodes), 'led': 'on' if nodes else 'off'}}


def _snapshot(db, gateway, beacon, now, threshold, matching_version):
    viewer = db.execute('SELECT * FROM users WHERE id=?', (gateway['uid'],)).fetchone()
    pair = (gateway['id'], beacon)
    if matching_version == 'rules':
        return nearby(db, viewer, now, threshold, pair=pair)
    nodes, ttl = visible(db, viewer, now, threshold, pair=pair) if viewer['public'] else ([], 0)
    return {'nodes': nodes, 'ttl_seconds': ttl}


def observe(db, gateway, event, now, threshold, matching_version):
    host = gateway['id']
    token = event.token.lower()
    generation = event.generation
    fingerprint = digest(json.dumps([token, event.rssi, generation], separators=(',', ':')))
    receipt = db.execute("""SELECT r.fingerprint,v.matched_until FROM receipts r
        LEFT JOIN v2_event_receipts v USING (host,event_id) WHERE r.host=? AND r.event_id=?""",
        (host, event.event_id)).fetchone()
    if receipt and receipt['fingerprint'] != fingerprint:
        raise ApiError(409, 'EVENT_ID_CONFLICT', '同一主机的 event_id 已用于不同内容')
    session_digest = digest(token)
    session = _pair_session(db, host, session_digest)
    if (session['state'] != 'current' or session['until_s'] <= now
            or (session['live_until'] or 0) <= now or generation < session['generation']
            or (generation == session['generation'] and session['revoked'])):
        return _reply()

    beacon = session['beacon']
    if receipt:
        if (receipt['matched_until'] is None or receipt['matched_until'] <= now
                or generation != session['generation']):
            return _reply()
        snapshot = _snapshot(db, gateway, beacon, now, threshold, matching_version)
        ttl = min(snapshot['ttl_seconds'], receipt['matched_until'] - now)
        if ttl <= 0:
            return _reply()
        snapshot['ttl_seconds'] = ttl
        for node in snapshot['nodes']:
            if 'expires_in_seconds' in node:
                node['expires_in_seconds'] = min(node['expires_in_seconds'], ttl)
        return _reply(snapshot=snapshot)

    db.execute("INSERT INTO receipts VALUES(?,?,?)", (host, event.event_id, fingerprint))
    db.execute("""UPDATE managed_device_sessions SET generation=?,revoked=0
        WHERE host=? AND session_digest=?""", (generation, host, session_digest))
    db.execute("""INSERT INTO observed VALUES(?,?,?,?) ON CONFLICT(host,beacon)
        DO UPDATE SET seen=excluded.seen,rssi=excluded.rssi""", (host, beacon, now, event.rssi))
    snapshot = _snapshot(db, gateway, beacon, now, threshold, matching_version)
    matched_until = now + snapshot['ttl_seconds'] if snapshot['nodes'] else None
    db.execute("INSERT INTO v2_event_receipts VALUES(?,?,?,?,?,?)",
               (host, event.event_id, session_digest, generation, now, matched_until))
    return _reply(1, snapshot)


def _expire_pending(db, host, session_digest):
    db.execute("""UPDATE matching_notifications SET state='expired'
        WHERE host_id=? AND target_handle=? AND state='pending'""", (host, session_digest[:16]))


def clear(db, gateway, revocation, now):
    host = gateway['id']
    session_digest = digest(revocation.token.lower())
    session = _pair_session(db, host, session_digest)
    if now >= session['until_s'] + CLEAR_HISTORY_SECONDS:
        raise ApiError(403, 'PAIR_SESSION_FORBIDDEN', '该配对会话已超出撤销确认期限')
    generation = revocation.generation
    if generation < session['generation']:
        outcome = 'superseded'
    elif generation == session['generation'] and session['revoked']:
        outcome = 'already_revoked'
    else:
        db.execute("""UPDATE managed_device_sessions SET generation=?,revoked=1
            WHERE host=? AND session_digest=?""", (generation, host, session_digest))
        if session['live_until'] is not None:
            db.execute('DELETE FROM observed WHERE host=? AND beacon=?', (host, session['beacon']))
        _expire_pending(db, host, session_digest)
        outcome = 'applied'
    return {**_reply(), 'revocation_generation': generation, 'revocation_outcome': outcome}


def revoke_pair(db, host, beacon):
    session = db.execute("""SELECT session_digest FROM managed_device_sessions
        WHERE host=? AND beacon=? AND state='current'""", (host, beacon)).fetchone()
    if session:
        session_digest = session[0]
        _expire_pending(db, host, session_digest)
        db.execute('DELETE FROM sessions WHERE did=? AND digest=?', (beacon, session_digest))
    db.execute("""UPDATE managed_device_sessions SET state='revoked' WHERE host=? AND beacon=?
        AND state IN ('current','retired')""", (host, beacon))
    db.execute('DELETE FROM managed_device_pairs WHERE host=? AND beacon=?', (host, beacon))


def provision_test_pair(db, host, beacon, now, ttl):
    """Trusted offline operator only. Secrets are returned once, with digests in SQLite."""
    if type(ttl) is not int or not 1 <= ttl <= MAX_TEST_TTL:
        raise ValueError('测试 Session TTL 必须为 1 至 1800 秒')
    rows = db.execute("""SELECT d.id,d.kind,d.uid,u.discover FROM devices d
        JOIN users u ON u.id=d.uid WHERE d.id IN (?,?)""", (host, beacon)).fetchall()
    devices = {row['id']: row for row in rows}
    if (host not in devices or beacon not in devices or devices[host]['kind'] != 'host'
            or devices[beacon]['kind'] != 'beacon' or devices[host]['uid'] == devices[beacon]['uid']
            or not all(row['discover'] for row in rows)):
        raise ValueError('须绑定两个不同且均已开启发现的用户，并核对 Host/Beacon 角色')
    occupied = db.execute("""SELECT 1 FROM managed_device_pairs WHERE (host=? OR beacon=?)
        AND NOT (host=? AND beacon=?)""", (host, beacon, host, beacon)).fetchone()
    if occupied:
        raise ValueError('设备已有其他受管配对，请先解除该配对')
    previous = db.execute('SELECT digest FROM sessions WHERE did=?', (beacon,)).fetchone()
    if previous:
        _expire_pending(db, host, previous[0])
    db.execute("""UPDATE managed_device_sessions SET state='retired'
        WHERE host=? AND beacon=? AND state='current'""", (host, beacon))
    db.execute('INSERT INTO managed_device_pairs VALUES(?,?) ON CONFLICT(host) DO NOTHING', (host, beacon))
    db.execute('DELETE FROM sessions WHERE did=?', (beacon,))
    token = secrets.token_hex(16)
    session_digest = digest(token)
    db.execute('INSERT INTO sessions VALUES(?,?,?)', (beacon, session_digest, now + ttl))
    db.execute("""INSERT INTO managed_device_sessions(host,session_digest,beacon,until_s,state)
        VALUES(?,?,?,?,'current')""", (host, session_digest, beacon, now + ttl))
    credential = secrets.token_urlsafe(32)
    host_until = now + MAX_TEST_TTL
    db.execute('UPDATE devices SET host_digest=? WHERE id=?', (digest(credential), host))
    db.execute("""INSERT INTO expiring_host_credentials VALUES(?,?) ON CONFLICT(host)
        DO UPDATE SET until_s=excluded.until_s""", (host, host_until))
    return {'host': host, 'beacon': beacon, 'device_token': credential, 'session_token': token,
            'session_expires_at': now + ttl, 'device_expires_at': host_until}
