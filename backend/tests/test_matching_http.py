import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
from app import create_app
from database import transaction, initialize
from security import register, sign_in
from ble_protocol import encode, decode


class MatchingHTTPTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.path=Path(self.temp.name)/'test.sqlite3'
        self.now=1800000000
        self.client=TestClient(create_app(self.path,clock=lambda:self.now,matching_version='rules')).__enter__()
        self.headers=[]; self.uids=[]
        with transaction(self.path) as db:
            for name in ['alice','bob']:
                uid=register(db,name,'synthetic-password',now=self.now)
                db.execute('UPDATE users SET public=1,discover=1 WHERE id=?',(uid,))
                self.uids.append(uid)
                self.headers.append({'Authorization':'Bearer '+sign_in(db,name,'synthetic-password',self.now)['access_token']})
        self.a,self.b=self.headers
        h=self.call('POST','/devices',{'kind':'host'},self.a)
        self.radio={'X-Device-Token':h['device_token']}; self.host=h['did']
        self.beacon=self.call('POST','/devices',{'kind':'beacon'},self.b)['did']
        self.token=self.call('POST',f'/devices/{self.beacon}/session',None,self.b)['token']
        self.save(self.a,interests=['python'])
        self.save(self.b,interests=['python'])

    def tearDown(self):
        self.client.__exit__(None,None,None); self.temp.cleanup()

    def call(self,method,path,body=None,headers=None,status=200):
        r=self.client.request(method,'/api/v1'+path,json=body,headers=headers or self.a)
        expected = 201 if method=='POST' and path in ['/devices','/questions','/research-projects','/matching-feedback'] and status==200 else status
        self.assertEqual(r.status_code,expected,r.text)
        return r.json()

    def save(self,headers,**changes):
        p=self.call('GET','/me/matching-profile',headers=headers)
        p.update(dict(matching_enabled=True,allow_help_requests=True,open_to_projects=True)); p.update(changes)
        return self.call('PUT','/me/matching-profile',p,headers)

    def upload(self,eid='first',events=None):
        return self.call('POST','/device/events',{'events':events if events is not None else [
            dict(event_id=eid,token=self.token,rssi=-50)]},self.radio)

    def radar(self):
        return self.call('GET','/radar')

    def test_all_three_entrypoints_same_and_get_readonly(self):
        result=self.upload()
        self.assertEqual(result['nodes'],self.radar()['nodes'])
        self.assertEqual(result['nodes'],self.call('GET','/nearby-matches')['nodes'])
        self.assertEqual(result['nodes'][0]['match_score'],100)
        with transaction(self.path,writing=False) as db:
            before=dict(db.execute('SELECT * FROM matching_notifications').fetchone())
        for _ in range(3): self.radar()
        with transaction(self.path,writing=False) as db:
            self.assertEqual(before,dict(db.execute('SELECT * FROM matching_notifications').fetchone()))

    def test_notification_retry_ack_cooldown(self):
        first=self.upload()['feedback']['notifications'][0]
        self.assertEqual(self.upload()['feedback']['notifications'],[])
        self.now+=2
        retry=self.upload()['feedback']['notifications'][0]
        self.assertEqual(first['notification_id'],retry['notification_id'])
        self.call('POST',f"/device/notifications/{first['notification_id']}/ack",{'state':'sent'},self.radio)
        self.now+=2
        self.assertEqual(self.upload()['feedback']['notifications'],[])
        self.now+=60
        fresh=self.upload('fresh')['feedback']['notifications'][0]
        self.assertNotEqual(first['notification_id'],fresh['notification_id'])

    def test_ble_roundtrip_and_duplicate(self):
        command=self.upload()['feedback']['notifications'][0]
        cache={}; payload=encode(command)
        self.assertEqual(len(payload),21)
        self.assertEqual(decode(payload,own_token=self.token,now=self.now,seen_ids=cache)['state'],'received')
        self.assertIsNone(decode(payload,own_token=self.token,now=self.now,seen_ids=cache))
        self.assertIsNone(decode(payload,own_token='0'*32,now=self.now,seen_ids={}))
        self.now+=60
        self.assertIsNone(decode(payload,own_token=self.token,now=self.now,seen_ids={}))

    def test_expiry_and_old_event_no_refresh(self):
        self.upload(); self.now+=60
        result=self.upload()
        self.assertEqual(result['accepted'],0); self.assertEqual(result['nodes'],[])
        self.assertEqual(result['feedback']['notifications'],[])

    def test_revoke_blocks_nodes_and_ack(self):
        n=self.upload()['feedback']['notifications'][0]
        self.call('PUT','/consent',{'enabled':False},self.b)
        self.assertEqual(self.radar()['nodes'],[])
        self.call('POST',f"/device/notifications/{n['notification_id']}/ack",{'state':'sent'},self.radio,status=409)

    def test_revision_conflict_no_partial_save(self):
        old=self.call('GET','/me/matching-profile')
        self.save(self.a,interests=['stm32'])
        self.call('PUT','/me/matching-profile',old,status=409)
        self.assertEqual(self.call('GET','/me/matching-profile')['interests'],['stm32'])

    def test_invalid_profile_atomic(self):
        p=self.call('GET','/me/matching-profile'); before=dict(p)
        p['skills']=[dict(tag_id='stm32',level=4)]
        self.call('PUT','/me/matching-profile',p,status=422)
        self.assertEqual(self.call('GET','/me/matching-profile'),before)

    def setup_help(self):
        self.save(self.a,interests=[],needs=[dict(tag_id='stm32',required_level=2,weight=1,mandatory=False,
                    status='open',expires_at=self.now+120)])
        self.save(self.b,interests=[],skills=[dict(tag_id='stm32',level=2,willing_to_help=True)])

    def test_skill_only_triggers_notification(self):
        self.setup_help()
        result=self.upload()
        self.assertEqual(result['nodes'][0]['primary_channel'],'skill')
        self.assertEqual(len(result['feedback']['notifications']),1)

    def test_question_only_and_resolve(self):
        self.setup_help(); self.save(self.a,needs=[])
        q=self.call('POST','/questions',{'title':'STM32问题','body':'请帮忙调试'})
        body=dict(revision=0,enabled=True,status='open',expires_at=self.now+120,
                  requirements=[dict(tag_id='stm32',required_level=2,weight=1,mandatory=False)])
        self.call('PUT',f"/questions/{q['id']}/matching",body,self.b,status=404)
        settings=self.call('PUT',f"/questions/{q['id']}/matching",body)
        r=self.upload(); self.assertEqual(r['nodes'][0]['primary_channel'],'question')
        settings['status']='resolved'
        self.call('PUT',f"/questions/{q['id']}/matching",settings)
        self.assertEqual(self.radar()['nodes'],[])

    def test_question_publish_not_automatic_optin(self):
        self.setup_help(); self.save(self.a,needs=[])
        self.call('POST','/questions',{'title':'STM32问题','body':'请帮忙调试'})
        self.assertEqual(self.upload()['nodes'],[])

    def test_project_only_and_close_and_ownership(self):
        self.setup_help(); self.save(self.a,needs=[])
        body=dict(title='机器人',expires_at=self.now+120,roles=[dict(role_id='dev',name='控制开发',slots=1,
              requirements=[dict(tag_id='stm32',required_level=2,mandatory=True)])])
        p=self.call('POST','/research-projects',body)
        result=self.upload()
        self.assertEqual(result['nodes'][0]['primary_channel'],'project')
        self.call('GET',f"/research-projects/{p['id']}",headers=self.b,status=404)
        payload={k:v for k,v in p.items() if k not in ['id','owner_uid']}; payload['status']='closed'
        self.call('PUT',f"/research-projects/{p['id']}",payload)
        self.assertEqual(self.radar()['nodes'],[])

    def test_no_observation_no_result_and_no_reverse_fabrication(self):
        self.assertEqual(self.radar()['nodes'],[])
        self.upload()
        self.assertEqual(self.call('GET','/radar',headers=self.b)['nodes'],[])

    def test_all_channels_merge_single_node_and_notification(self):
        self.setup_help(); self.save(self.a,interests=['python']); self.save(self.b,interests=['python'])
        q=self.call('POST','/questions',{'title':'STM32问题','body':'调试'})
        self.call('PUT',f"/questions/{q['id']}/matching",dict(revision=0,enabled=True,expires_at=self.now+120,
                  requirements=[dict(tag_id='stm32')]))
        self.call('POST','/research-projects',dict(title='机器人',expires_at=self.now+120,
            roles=[dict(role_id='r',name='开发',requirements=[dict(tag_id='stm32')])]))
        r=self.upload()
        self.assertEqual(len(r['nodes']),1); self.assertEqual(r['nodes'][0]['channel_count'],4)
        self.assertEqual(r['feedback']['match_count'],1)
        self.assertEqual(len(r['feedback']['notifications']),1)

    def test_short_content_ttl(self):
        self.setup_help()
        p=self.call('GET','/me/matching-profile'); p['needs'][0]['expires_at']=self.now+3
        self.call('PUT','/me/matching-profile',p)
        r=self.upload(); self.assertEqual(r['ttl_seconds'],3)
        self.now+=3; self.assertEqual(self.radar()['nodes'],[])

    def test_wrong_device_cannot_ack(self):
        n=self.upload()['feedback']['notifications'][0]
        other=self.call('POST','/devices',{'kind':'host'},self.b)
        self.call('POST',f"/device/notifications/{n['notification_id']}/ack",{'state':'sent'},
                  {'X-Device-Token':other['device_token']},status=404)

    def test_pending_conflict_rolls_back_notifications(self):
        self.upload()
        self.now+=2
        e=dict(event_id='first',token=self.token,rssi=-30)
        self.call('POST','/device/events',{'events':[e]},self.radio,status=409)
        with transaction(self.path,writing=False) as db:
            self.assertEqual(db.execute('SELECT last_attempt_at FROM matching_notifications').fetchone()[0],self.now-2)

    def test_feedback_is_minimal_and_target_checked(self):
        self.call('POST','/matching-feedback',{'target_uid':self.uids[1],'action':'useful'},status=404)
        self.upload()
        self.call('POST','/matching-feedback',{'target_uid':self.uids[1],'action':'useful'})
        self.call('POST','/matching-feedback',{'target_uid':self.uids[1],'action':'hide'},status=422)

    def test_migration_idempotent_and_foreign_keys(self):
        initialize(self.path); initialize(self.path)
        with transaction(self.path,writing=False) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],7)
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[])
            self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0],'ok')

    def test_legacy_switch_all_three_paths(self):
        self.call('PUT','/me',{'tags':['微积分']},self.a)
        self.call('PUT','/me',{'tags':['微积分']},self.b)
        with TestClient(create_app(self.path,clock=lambda:self.now,matching_version='legacy')) as legacy:
            results=[legacy.post('/api/v1/device/events',headers=self.radio,json={'events':[
                dict(event_id='old',token=self.token,rssi=-50)]}).json(),
                legacy.get('/api/v1/radar',headers=self.a).json(),
                legacy.get('/api/v1/nearby-matches',headers=self.a).json()]
            self.assertTrue(all(r['nodes'][0]['method']=='jaccard-v1' for r in results))
            self.assertNotIn('notifications',results[0]['feedback'])

    def test_public_off_prevents_pair_information(self):
        self.upload(); self.call('PUT','/me',{'public':False},self.b)
        self.assertEqual(self.radar()['nodes'],[])

    def test_rotated_session_cannot_ack_old_target_handle(self):
        n=self.upload()['feedback']['notifications'][0]
        self.token=self.call('POST',f'/devices/{self.beacon}/session',None,self.b)['token']
        self.upload('rotated')
        self.call('POST',f"/device/notifications/{n['notification_id']}/ack",{'state':'received'},self.radio,status=409)

    def test_upgrade_v6_preserves_data_and_failed_v7_rolls_back(self):
        old_path=Path(self.temp.name)/'v6.sqlite3'
        migrations=sorted((Path(__file__).resolve().parents[1]/'migrations').glob('*.sql'))
        with patch('database.Path.glob',return_value=migrations[:5]):
            initialize(old_path)
        with transaction(old_path) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],6)
            uid=register(db,'preserved','synthetic-password',now=self.now)
            db.execute("UPDATE users SET tags='[\"深度学习\"]' WHERE id=?",(uid,))
        bad=Path(self.temp.name)/'007_bad.sql'
        bad.write_text('CREATE TABLE must_rollback(id INTEGER); INVALID SQL;',encoding='utf-8')
        import sqlite3
        with patch('database.Path.glob',return_value=[*migrations[:5],bad]):
            with self.assertRaises(sqlite3.OperationalError): initialize(old_path)
        with transaction(old_path,writing=False) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],6)
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='must_rollback'").fetchone())
        initialize(old_path)
        with transaction(old_path,writing=False) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],7)
            self.assertEqual(db.execute('SELECT tags FROM users WHERE id=?',(uid,)).fetchone()[0],'["深度学习"]')
