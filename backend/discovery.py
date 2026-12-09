import json
import secrets
from security import ApiError, digest, owner

SESSION_SECONDS = 1800
WINDOW_SECONDS = 60
MATCH_THRESHOLD = 0.20

STANDARD_TAGS = {
    "calculus": "微积分", "linear-algebra": "线性代数", "probability": "概率统计",
    "optimization": "最优化", "deep-learning": "深度学习", "computer-vision": "计算机视觉",
    "nlp": "自然语言处理", "rag": "检索增强生成", "knowledge-graph": "知识图谱",
    "hci": "人机交互", "haptics": "触觉反馈", "embedded": "嵌入式系统",
    "signal": "信号处理", "viz": "科学可视化", "threejs": "三维图形", "design": "设计研究",
}
TAG_ALIASES = {**STANDARD_TAGS, **{value: value for value in STANDARD_TAGS.values()},
               "高数": "微积分", "高等数学": "微积分", "线代": "线性代数",
               "概率论": "概率统计", "ml": "深度学习", "机器学习": "深度学习",
               "cv": "计算机视觉", "嵌入式": "嵌入式系统", "three.js": "三维图形"}


def canonical_tags(words, *, strict=False):
    result = []
    for word in words:
        clean = word.strip().lower()
        if not clean or len(word) > 64 or (strict and clean not in TAG_ALIASES):
            raise ValueError("tags 必须使用标准词表或支持的别名，单项最多 64 字符")
        tag = TAG_ALIASES.get(clean, clean)
        if tag not in result:
            result.append(tag)
    return result


def normalize(words):
    # Historical unknown terms remain comparable; new writes use strict validation.
    return set(canonical_tags([word for word in words if word.strip()]))


def enroll(db, uid, kind):
    secret = secrets.token_urlsafe(32) if kind == "host" else None
    did = db.execute("INSERT INTO devices(uid,kind,host_digest) VALUES(?,?,?)",
                     (uid, kind, digest(secret) if secret else None)).lastrowid
    result = {"did": did, "kind": kind}
    if secret:
        result["device_token"] = secret
    return result


def consent(db, uid, enabled):
    db.execute("UPDATE users SET discover=? WHERE id=?", (enabled, uid))
    if not enabled:
        db.execute("DELETE FROM sessions WHERE did IN (SELECT id FROM devices WHERE uid=?)", (uid,))
        db.execute("DELETE FROM observed WHERE host IN (SELECT id FROM devices WHERE uid=?)", (uid,))


def issue(db, actor, did, now):
    owner(db, actor["id"], did, "beacon")
    if not actor["discover"]:
        raise ApiError(403, "CONSENT_REQUIRED", "请先主动同意参与附近发现")
    if db.execute("SELECT 1 FROM managed_device_pairs WHERE beacon=?", (did,)).fetchone():
        raise ApiError(409, "MANAGED_SESSION_REQUIRED", "该信标由受管配对流程配发会话")
    token = secrets.token_hex(16)
    db.execute("DELETE FROM sessions WHERE did=?", (did,))
    db.execute("INSERT INTO sessions VALUES(?,?,?)", (did, digest(token), now+SESSION_SECONDS))
    return {"token": token, "expires_at": now+SESSION_SECONDS, "ttl_seconds": SESSION_SECONDS}


def visible(db, viewer, now, threshold=MATCH_THRESHOLD, *, pair=None):
    if not viewer["discover"]:
        return [], 0
    scope = "AND o.host=? AND o.beacon=?" if pair else ""
    rows = db.execute(f"""
        SELECT u.id,u.nickname,u.tags,o.seen,o.rssi,s.until_s
        FROM observed o JOIN devices h ON h.id=o.host
        JOIN sessions s ON s.did=o.beacon JOIN devices b ON b.id=s.did
        JOIN users u ON u.id=b.uid
        WHERE h.uid=? AND u.id<>? AND u.discover=1 AND u.public=1
          AND s.until_s>? AND o.seen>? {scope}
        ORDER BY o.seen DESC,o.host,o.beacon
    """, (viewer["id"], viewer["id"], now, now-WINDOW_SECONDS, *(pair or ()))).fetchall()
    left = normalize(json.loads(viewer["tags"]))
    nodes, expirations = {}, []
    for row in rows:
        if row["id"] in nodes:
            continue
        right = normalize(json.loads(row["tags"]))
        common, union = sorted(left & right), left | right
        score = len(common)/len(union) if union else 0.0
        if score <= threshold:
            continue
        nodes[row["id"]] = dict(user_id=row["id"], nickname=row["nickname"], score=score,
                              reason=f"{'、'.join(common)}（共同 {len(common)} / 并集 {len(union)}）", method="jaccard-v1",
                              last_seen=row["seen"], signal="observed", rssi=row["rssi"])
        expirations.append(min(row["seen"]+WINDOW_SECONDS, row["until_s"]))
    result = sorted(nodes.values(), key=lambda node: (-node["score"], node["user_id"]))
    return result, max(0, min(expirations)-now) if expirations else 0


def radar_result(db, viewer, now, *, demo=False, threshold=MATCH_THRESHOLD):
    nodes, ttl = visible(db, viewer, now, threshold)
    result = {"nodes": nodes, "ttl_seconds": ttl}
    if not demo or not viewer["discover"] or nodes:
        return result
    has_host = db.execute("SELECT 1 FROM devices WHERE uid=? AND kind='host'", (viewer["id"],)).fetchone()
    recent = db.execute("""SELECT 1 FROM observed o JOIN devices h ON h.id=o.host
                           WHERE h.uid=? AND o.seen>? LIMIT 1""", (viewer["id"], now-120)).fetchone()
    if has_host and recent:
        return result
    left = normalize(json.loads(viewer["tags"]))
    common_pool = sorted(left & set(STANDARD_TAGS.values()))
    outside = sorted(set(STANDARD_TAGS.values()) - left)
    result.update(demo=True)
    if len(common_pool) < 2:
        result["demo_notice"] = "请先保存至少两个标准兴趣标签，才能生成具有真实共同标签的演示节点"
        return result
    candidates = {}
    for count in range(1, len(common_pool)+1):
        for extra in range(len(outside)+1):
            score = count/(len(left)+extra)
            if .34 <= score <= .82 and score > threshold:
                candidates.setdefault(score, (common_pool[:count], extra))
    names = ("许砚", "陈屿", "林知", "周予", "沈禾")
    for index, score in enumerate(sorted(candidates, reverse=True)[:5]):
        common, extra = candidates[score]
        result["nodes"].append(dict(
            user_id=-9001-index, nickname=names[index], score=score,
            reason=f"{'、'.join(common)}（共同 {len(common)} / 并集 {len(left)+extra}）",
            method="jaccard-v1", last_seen=now-(5+index*10), signal="observed",
            rssi=-48-index*8, demo=True,
        ))
    result["ttl_seconds"] = 30 if result["nodes"] else 0
    if len(result["nodes"]) < 3:
        result["demo_notice"] = "当前标签和匹配阈值无法生成三个不同且达标的演示分数，请补充标签或调整阈值"
    return result


def accept_batch(db, gateway, events, now, threshold=MATCH_THRESHOLD):
    accepted = 0
    for event in events:
        fingerprint = digest(json.dumps([event.token.lower(), event.rssi], separators=(",", ":")))
        receipt = db.execute("SELECT fingerprint FROM receipts WHERE host=? AND event_id=?",
                             (gateway["id"], event.event_id)).fetchone()
        if receipt:
            if receipt["fingerprint"] != fingerprint:
                raise ApiError(409, "EVENT_ID_CONFLICT", "同一主机的 event_id 已用于不同内容")
            continue
        candidate = db.execute("""
            SELECT s.did FROM sessions s JOIN devices d ON d.id=s.did
            JOIN users u ON u.id=d.uid
            WHERE s.digest=? AND s.until_s>? AND u.discover=1 AND d.uid<>?
            AND NOT EXISTS (SELECT 1 FROM managed_device_sessions m WHERE m.session_digest=s.digest)
        """, (digest(event.token.lower()), now, gateway["uid"])).fetchone()
        if not candidate:
            continue
        db.execute("INSERT INTO receipts VALUES(?,?,?)", (gateway["id"], event.event_id, fingerprint))
        db.execute("""
            INSERT INTO observed VALUES(?,?,?,?)
            ON CONFLICT(host,beacon) DO UPDATE SET seen=excluded.seen,rssi=excluded.rssi
        """, (gateway["id"], candidate["did"], now, event.rssi))
        accepted += 1
    viewer = db.execute("SELECT * FROM users WHERE id=?", (gateway["uid"],)).fetchone()
    nodes, ttl = visible(db, viewer, now, threshold)
    return dict(accepted=accepted, nodes=nodes,
                feedback={"match_count": len(nodes), "led": "on" if nodes else "off"},
                ttl_seconds=ttl)
