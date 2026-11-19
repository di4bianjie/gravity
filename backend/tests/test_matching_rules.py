import copy
import unittest
from matching_rules import pair_score, coverage
from matching_models import MatchingProfile, Project, TAGS
from pydantic import ValidationError

NOW = 1800000000


def req(tag='stm32', level=2, weight=1, **extra):
    return dict(tag_id=tag, required_level=level, weight=weight, mandatory=False, **extra)


def person(uid):
    return dict(uid=uid, interests=[], enabled=True, questions=[], projects=[],
        profile=dict(matching_enabled=True, allow_help_requests=True, open_to_projects=True,
                     interests=[], skills=[], needs=[]))


class RuleTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = person(1), person(2)

    def score(self):
        return pair_score(self.a, self.b, NOW)

    def skill(self, tag='stm32', level=2, willing=True):
        self.b['profile']['skills'] = [dict(tag_id=tag, level=level, willing_to_help=willing)]

    def need(self):
        self.a['profile']['needs'] = [{**req(), 'status': 'open', 'expires_at': NOW+100}]

    def test_empty_is_zero(self):
        s = self.score()
        self.assertEqual(s['match_score'], 0)
        self.assertFalse(s['matched'])

    def test_jaccard_and_exact_boundary(self):
        self.a['interests'] = ['machine-learning', 'robotics']
        self.b['interests'] = ['machine-learning', 'computer-vision']
        self.assertAlmostEqual(self.score()['score'], 1/3)
        self.a['interests'] = ['python']
        self.b['interests'] = ['python', 'stm32', 'robotics', 'esp32', 'calculus']
        self.assertFalse(self.score()['matched'])

    def test_weighted_coverage(self):
        s, met, unmet, _ = coverage([req(weight=2), req('embedded')],
                                   [dict(tag_id='stm32', level=2, willing_to_help=True)])
        self.assertAlmostEqual(s, 2/3)
        self.assertEqual(unmet, ['embedded'])

    def test_skill_only_matches_and_is_symmetric(self):
        self.need(); self.skill()
        s = self.score()
        self.assertTrue(s['matched']); self.assertEqual(s['match_score'], 100)
        self.assertFalse(s['mutual_help'])
        self.assertEqual(s, pair_score(self.b, self.a, NOW))
        self.assertEqual(s['channels'][0]['requester_uid'], 1)

    def test_mutual_help_label(self):
        self.need(); self.skill()
        self.b['profile']['needs'] = copy.deepcopy(self.a['profile']['needs'])
        self.a['profile']['skills'] = copy.deepcopy(self.b['profile']['skills'])
        self.assertTrue(self.score()['mutual_help'])

    def test_unwilling_insufficient_and_parent_tag(self):
        self.need()
        for tag, level, willing in [('stm32', 1, True), ('stm32', 2, False), ('embedded', 3, True)]:
            self.skill(tag, level, willing)
            self.assertFalse(self.score()['matched'])

    def test_help_optout_and_expired_need(self):
        self.need(); self.skill()
        self.b['profile']['allow_help_requests'] = False
        self.assertFalse(self.score()['matched'])
        self.b['profile']['allow_help_requests'] = True
        self.a['profile']['needs'][0]['expires_at'] = NOW
        self.assertFalse(self.score()['matched'])

    def test_question_only(self):
        self.skill()
        self.a['questions'] = [dict(id=5, title='调试STM32', expires_at=NOW+10, requirements=[req()])]
        self.assertEqual(self.score()['primary_channel'], 'question')

    def test_project_only_and_mandatory(self):
        self.skill('python')
        role = dict(role_id='r1', name='分析', slots=1, status='open',
                    requirements=[{**req('python', weight=2), 'mandatory': True}, req('data-analysis')])
        self.a['projects'] = [dict(id=3, title='机器人', expires_at=NOW+20, roles=[role])]
        self.assertAlmostEqual(self.score()['score'], 2/3)
        role['requirements'][1]['mandatory'] = True
        self.assertFalse(self.score()['matched'])

    def test_full_closed_and_optout_project(self):
        self.test_project_only_and_mandatory()
        role=self.a['projects'][0]['roles'][0]
        role['requirements'][1]['mandatory']=False
        for field, value in [('slots', 0), ('status', 'closed')]:
            old=role[field]; role[field]=value
            self.assertFalse(self.score()['matched']); role[field]=old
        self.b['profile']['open_to_projects']=False
        self.assertFalse(self.score()['matched'])

    def test_maximum_not_average_and_primary_reason(self):
        self.need(); self.skill()
        self.a['interests']=['python', 'esp32']; self.b['interests']=['python', 'stm32']
        s=self.score()
        self.assertEqual(s['match_score'], 100)
        self.assertEqual(s['primary_channel'], 'skill')
        self.assertEqual(s['channel_count'], 2)

    def test_missing_mandatory_does_not_inflate_interest(self):
        self.test_project_only_and_mandatory()
        self.a['interests']=['python', 'esp32']; self.b['interests']=['python', 'stm32']
        self.assertAlmostEqual(self.score()['score'], 1/3)

    def test_matching_optout_preserves_only_interest(self):
        self.need(); self.skill(); self.a['enabled']=False
        self.assertFalse(self.score()['matched'])

    def test_aliases_duplicates_and_unknown_rejected(self):
        p=MatchingProfile(revision=0, interests=['ML','高数'])
        self.assertEqual(p.interests,['machine-learning','calculus'])
        for tags in [['ML','机器学习'],['不存在']]:
            with self.assertRaises(ValidationError):
                MatchingProfile(revision=0,interests=tags)
        self.assertNotEqual(TAGS['machine-learning'],TAGS['deep-learning'])

    def test_strict_types_and_bounds(self):
        for level in [True, '2', 0, 4]:
            with self.assertRaises(ValidationError):
                MatchingProfile(revision=0, skills=[dict(tag_id='python',level=level)])
        with self.assertRaises(ValidationError):
            MatchingProfile(revision=0, interests=['python']*21)

    def test_symmetry_on_varied_inputs(self):
        self.need(); self.skill()
        for a_tags in [[],['python'],['python','stm32']]:
            for b_tags in [[],['python'],['esp32','stm32']]:
                self.a['interests']=a_tags; self.b['interests']=b_tags
                self.assertEqual(self.score(),pair_score(self.b,self.a,NOW))
