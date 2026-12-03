"""Pure symmetric pair scoring. Discovery and notification are separate concerns."""
from matching_models import TAGS

VERSION = 'nearby-rules-v1'
PRIORITY = {'question': 0, 'project': 1, 'skill': 2, 'interest': 3}


def coverage(requirements, skills, *, helping=False):
    if not requirements:
        return 0.0, [], [], False
    available = {s['tag_id']: s['level'] for s in skills
                 if not helping or s['willing_to_help']}
    met = [r['tag_id'] for r in requirements if available.get(r['tag_id'], 0) >= r['required_level']]
    unmet = [r['tag_id'] for r in requirements if r['tag_id'] not in met]
    total = sum(r['weight'] for r in requirements)
    score = sum(r['weight'] for r in requirements if r['tag_id'] in met) / total
    mandatory_ok = all(not r.get('mandatory', False) or r['tag_id'] in met for r in requirements)
    return score, met, unmet, mandatory_ok


def pair_score(a, b, now, interest_threshold=0.20):
    """a/b contain public, authorized matching inputs loaded by the service."""
    evidence = []
    left, right = set(a['interests']), set(b['interests'])
    common, union = sorted(left & right), left | right
    interest = len(common) / len(union) if union else 0.0
    if interest > interest_threshold:
        evidence.append(dict(type='interest', score=interest, matched_tags=common, unmet_tags=[],
                             reason='共同关注' + '、'.join(TAGS.get(t, t) for t in common)))
    if a['enabled'] and b['enabled']:
        for requester, helper in ((a, b), (b, a)):
            hp = helper['profile']
            if hp['allow_help_requests']:
                needs = [r for r in requester['profile']['needs']
                         if r['status'] == 'open' and r['expires_at'] > now]
                score, met, unmet, _ = coverage(needs, hp['skills'], helping=True)
                if met and score >= 0.50:
                    # The earliest active input expiry can change the denominator too.
                    evidence.append(dict(type='skill', score=score, matched_tags=met, unmet_tags=unmet,
                        requester_uid=requester['uid'], helper_uid=helper['uid'],
                        expires_at=min(r['expires_at'] for r in needs),
                        reason=f"{helper.get('nickname', '对方')}愿意帮助{requester.get('nickname', '需求方')}学习" + '、'.join(TAGS[t] for t in met)))
                for q in requester['questions']:
                    score, met, unmet, _ = coverage(q['requirements'], hp['skills'], helping=True)
                    if met and score >= 0.60:
                        evidence.append(dict(type='question', score=score, matched_tags=met, unmet_tags=unmet,
                            requester_uid=requester['uid'], helper_uid=helper['uid'], entity_id=q['id'],
                            expires_at=q['expires_at'], reason=f"{helper.get('nickname', '对方')}可能帮助讨论问题：{q['title']}"))
            if hp['open_to_projects']:
                for project in requester['projects']:
                    for role in project['roles']:
                        if role['status'] != 'open' or role['slots'] <= 0:
                            continue
                        score, met, unmet, mandatory_ok = coverage(role['requirements'], hp['skills'])
                        if met and mandatory_ok and score >= 0.60:
                            evidence.append(dict(type='project', score=score, matched_tags=met, unmet_tags=unmet,
                                requester_uid=requester['uid'], helper_uid=helper['uid'], entity_id=project['id'],
                                role_id=role['role_id'], expires_at=project['expires_at'],
                                reason=f"{helper.get('nickname', '对方')}符合项目《{project['title']}》的{role['name']}招募条件"))
    evidence.sort(key=lambda e: (-e['score'], PRIORITY[e['type']], e.get('entity_id', 0),
                                e.get('role_id', ''), e.get('requester_uid', 0), e.get('helper_uid', 0)))
    score = evidence[0]['score'] if evidence else 0.0
    channel_scores = {c: max((e['score'] for e in evidence if e['type'] == c), default=0.0)
                      for c in PRIORITY}
    helper_directions = {(e['requester_uid'], e['helper_uid']) for e in evidence if e['type'] == 'skill'}
    counts = {}
    visible_evidence = []
    for e in evidence:
        limit = 3 if e['type'] in ('question', 'project') else 2
        counts[e['type']] = counts.get(e['type'], 0) + 1
        if counts[e['type']] <= limit:
            visible_evidence.append(e)
    return dict(matched=bool(evidence), score=score, match_score=100 * score,
                primary_channel=evidence[0]['type'] if evidence else None,
                reason=evidence[0]['reason'] if evidence else '', channels=visible_evidence,
                channel_scores=channel_scores, mutual_help=len(helper_directions) == 2,
                channel_count=sum(v > 0 for v in channel_scores.values()),
                pair_key=f"{min(a['uid'], b['uid'])}:{max(a['uid'], b['uid'])}")
