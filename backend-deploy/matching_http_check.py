"""Real TCP, synthetic isolated DB, 100-candidate load and concurrent requests.

The OS chooses a temporary test port. This never starts or replaces the port-8000 service.
"""
import json
import platform
import statistics
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import httpx
from database import transaction
from security import digest
from smoke_test import running


def main():
    folder=Path(__file__).resolve().parent/'.local'/'test-runs'
    folder.mkdir(parents=True,exist_ok=True)
    result_folder=Path(__file__).resolve().parent/'.local'/'check-results'
    result_folder.mkdir(parents=True,exist_ok=True)
    checks=[]
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        dbpath=Path(temp)/'tcp.sqlite3'
        with running(dbpath) as c:
            def call(method,route,body=None,headers=None):
                r=c.request(method,'/api/v1'+route,json=body,headers=headers)
                assert r.status_code<300,(route,r.status_code,r.text)
                return r.json()
            login=dict(username='tcp_user',password='synthetic-password')
            uid=call('POST','/auth/register',login)['id']
            token=call('POST','/auth/login',dict(account=login['username'],password=login['password']))['access_token']
            auth={'Authorization':'Bearer '+token}
            call('PUT','/me',{'public':True,'tags':['微积分']},auth)
            call('PUT','/consent',{'enabled':True},auth)
            host=call('POST','/devices',{'kind':'host'},auth)
            radio={'X-Device-Token':host['device_token']}
            req=dict(tag_id='python',required_level=2,weight=1,mandatory=True)
            now=int(time.time()); future=now+1800
            profile=dict(matching_enabled=True,allow_help_requests=True,open_to_projects=True,
                interests=['python'],skills=[dict(tag_id='python',level=2,willing_to_help=True)],
                needs=[dict(tag_id=t,required_level=2,weight=1,mandatory=False,status='open',expires_at=future)
                       for t in ['python','stm32','esp32','calculus','robotics','embedded','nlp','rag','hci','signal']])
            call('PUT','/me/matching-profile',{'revision':0,**profile},auth)
            with transaction(dbpath) as db:
                for i in range(100):
                    other=db.execute("INSERT INTO users(login,salt,verifier,nickname,tags,public,discover) VALUES(?,?,?,?,?,1,1)",
                        (f'fixture_{i}',bytes(16),bytes(32),f'同学{i}','[]')).lastrowid
                    beacon=db.execute("INSERT INTO devices(uid,kind) VALUES(?,'beacon')",(other,)).lastrowid
                    db.execute('INSERT INTO sessions VALUES(?,?,?)',(beacon,digest(f'{i:032x}'),future))
                    db.execute('INSERT INTO observed VALUES(?,?,?,?)',(host['did'],beacon,now,-50))
                    db.execute('INSERT INTO matching_profiles VALUES(?,?,1,?)',
                               (other,json.dumps(profile),now))
                    for q in range(10):
                        qid=db.execute('INSERT INTO questions(author_uid,title,body,created_at,updated_at) VALUES(?,?,?,?,?)',
                            (other,f'Python问题{q}','synthetic',now,now)).lastrowid
                        config=dict(enabled=True,status='open',expires_at=future,requirements=[req])
                        db.execute('INSERT INTO question_matching VALUES(?,?,1,?)',(qid,json.dumps(config),now))
                    for role in range(5):
                        payload=dict(title='合成项目',public_summary='',status='open',expires_at=future,
                            roles=[dict(role_id='dev',name='开发',slots=1,status='open',requirements=[req])])
                        db.execute('INSERT INTO research_projects(owner_uid,payload,updated_at) VALUES(?,?,?)',
                                   (other,json.dumps(payload),now))
            near=call('GET','/nearby-matches',headers=auth)
            assert len(near['nodes'])==100 and all(n['match_score']==100 for n in near['nodes'])
            checks.append('real TCP: 100 authorized observed candidates scored')
            radar=call('GET','/radar',headers=auth)
            assert radar['nodes']==near['nodes']
            result=call('POST','/device/events',{'events':[]},radio)
            assert result['nodes']==near['nodes'] and result['feedback']['match_count']==100
            assert len(result['feedback']['notifications'])==100
            checks.append('real TCP: all three entrypoints agree, notifications generated')
            n=result['feedback']['notifications'][0]
            ack=call('POST',f"/device/notifications/{n['notification_id']}/ack",{'state':'sent'},radio)
            assert ack['state']=='sent'
            checks.append('real TCP: device acknowledgement')
            for name in ['matching-demo.html','matching-demo.js','matching-api.js']:
                asset=c.get('/account-demo/'+name); assert asset.status_code==200
            checks.append('real TCP: demo and JS assets served')
            durations=[]
            for _ in range(20):
                start=time.perf_counter();r=call('GET','/nearby-matches',headers=auth)
                durations.append((time.perf_counter()-start)*1000);assert len(r['nodes'])==100
            def concurrent(_):
                with httpx.Client(base_url=str(c.base_url),timeout=15,trust_env=False) as worker:
                    start=time.perf_counter();r=worker.get('/api/v1/nearby-matches',headers=auth)
                    assert r.status_code==200 and len(r.json()['nodes'])==100
                    return (time.perf_counter()-start)*1000
            with ThreadPoolExecutor(max_workers=10) as pool:
                concurrency=list(pool.map(concurrent,range(10)))
            checks.append('real TCP: 10 concurrent reads, no errors')
            call('PUT','/me',{'public':False},auth)
            assert call('GET','/nearby-matches',headers=auth)['nodes']==[]
            checks.append('real TCP: privacy withdrawal clears results')
            document=call('GET','/health')
            openapi=c.get('/openapi.json');assert openapi.status_code==200
            (result_folder/'openapi-v0.5.0.json').write_text(
                json.dumps(openapi.json(),ensure_ascii=False,indent=2),encoding='utf-8')
    ordered=sorted(durations)
    report=dict(checks=checks,python=platform.python_version(),platform=platform.platform(),
        fixture=dict(candidates=100,needs_per_user=10,questions_per_candidate=10,roles_per_candidate=5),
        sequential=dict(requests=20,p50_ms=round(statistics.median(durations),2),p95_ms=round(ordered[18],2)),
        concurrent=dict(requests=10,workers=10,max_ms=round(max(concurrency),2),errors=0),
        service=document,temporary_server_stopped=True)
    (result_folder/'HTTP与性能检测.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=True,indent=2))


if __name__=='__main__':
    main()
