"""Run the controlled serial/proxy cases against the connected Phase 2A-3 Host and Sprint 5 Beacon."""
import argparse
import contextlib
import ctypes
from datetime import datetime
import http.client
import json
import re
import ssl
import time
from uuid import uuid4

from physical_https_lab import (ADDR, DB, EVIDENCE, HOSTNAME, PORT, PRIVATE, SESSION,
                               STATE, db_state, expire_session, load, note, save, send, transaction)

A='A-serial.log'; B='B-serial.log'; P='proxy.log'


def mark(filename):
    p=EVIDENCE/filename
    return p.stat().st_size if p.is_file() else 0


def observed_at(match):
    return datetime.fromisoformat(match.string.split(' ',1)[0])


def lines(filename, offset=0):
    p=EVIDENCE/filename
    if not p.is_file(): return []
    with p.open('rb') as stream:
        stream.seek(offset); return stream.read().decode(errors='replace').splitlines()


def until(filename, pattern, offset, seconds=30, not_before=None):
    deadline=time.monotonic()+seconds
    next_beacon_status=time.monotonic()+.4
    while time.monotonic()<deadline:
        for line in lines(filename,offset):
            found=re.search(pattern,line)
            if found and (not_before is None or observed_at(found)>=not_before): return found
        if filename==B and not pattern.startswith(('LINK','OPEN')) and time.monotonic()>=next_beacon_status:
            send('B','STATUS')
            next_beacon_status=time.monotonic()+1.5
        time.sleep(.15)
    raise AssertionError(f'{filename} timeout on {pattern}')


def mode(name, enable_time=None):
    state=load(STATE); state.update(mode=name,epoch=time.time())
    if enable_time is not None: state['time_enabled']=enable_time
    save(STATE,state); note('bench.log',f'case mode={name} time_enabled={state["time_enabled"]}')


def command(role, payload):
    send(role,payload)


def set_wifi(enabled):
    suffix='ON' if enabled else 'OFF'
    for _ in range(2):
        a=mark(A); command('A','LAB WIFI_'+suffix)
        try:
            until(A,'LAB_COMMAND WIFI_'+suffix,a,5)
            return
        except AssertionError:
            continue
    raise AssertionError(f'A did not acknowledge Wi-Fi {suffix}')


def persisted_revocation(generation, offset):
    pattern=rf'BLE_PAIR_STATS rounds=\d+ valid_rounds=\d+ generation=0 revoked={generation}\b'
    for _ in range(3):
        command('A','STATUS')
        try:
            until(A,pattern,offset,2)
            return
        except AssertionError:
            continue
    raise AssertionError(f'Durable revocation {generation} not reported by A STATUS')


def fresh_match(seconds=1200):
    mode('normal'); command('A','RESUME')
    prior = max((int(x[1]) for line in lines(A) if
                 (x:=re.search(r'BLE_PAIR_OBSERVATION generation=(\d+)',line))),default=0)
    a,p,b=mark(A),mark(P),mark(B)
    command('B',f'SET {seconds}')
    until(B,r'BEACON_SET (remaining_s=)|BEACON_SET_QUEUED',b,10)
    deadline=time.monotonic()+40
    while time.monotonic()<deadline:
        for line in lines(P,p):
            match=re.search(r'UPSTREAM code=200 mode=normal gen=(\d+) clear=0 accepted=1 paired=True',line)
            if match and int(match[1])>prior:
                generation=int(match[1]); break
        else:
            time.sleep(.15); continue
        until(A,rf'BLE_PAIR_OBSERVATION generation={generation}\b',a,10)
        until(A,r'FEEDBACK confirmed=true match_count=1 led=on',a,30,not_before=observed_at(match))
        return generation
    raise AssertionError(f'New matched generation did not exceed {prior}')


def run_case(name, call):
    note('results.log',f'CASE {name} START')
    try:
        detail=call()
    except Exception as error:
        note('results.log',f'CASE {name} FAIL {type(error).__name__}: {error}')
        print(f'{name} FAIL {error}',flush=True)
        mode('normal',True); command('A','LAB WIFI_ON'); command('A','LAB ALLOW_REVOKE'); command('A','RESUME')
        return False
    note('results.log',f'CASE {name} PASS {detail or ""}')
    print(f'{name} PASS {detail or ""}',flush=True)
    return True


def tls_suite():
    results=[]
    for scenario,flag in [('ca','08'),('name','04'),('expired','01'),('future','200')]:
        def invalid():
            fresh_match()
            a,p=mark(A),mark(P); mode(scenario)
            value=until(A,rf'TLS_RESULT rc=-9984 flags=0x0*{flag}\b',a,30)
            until(P,rf'TLS/socket end mode={scenario}\b',p,15)
            assert not any(f'APP recv mode={scenario} ' in x for x in lines(P,p))
            mode('normal'); command('A','RESUME')
            return value[0]
        results.append(run_case('TLS_'+scenario,invalid))

    for scenario,pattern in (
        ('401',r'UPLOAD_ERROR http=401 code=DEVICE_UNAUTHORIZED transport=none'),
        ('403',r'UPLOAD_ERROR http=403 .*transport=non_json_gateway_response'),
        ('redirect',r'UPLOAD_ERROR http=302 .*transport=redirect_blocked'),
        ('slow',r'UPLOAD_ERROR http=0 .*transport=deadline'),
        ('truncated',r'UPLOAD_ERROR http=200 .*transport=truncated'),
        ('large',r'UPLOAD_ERROR http=200 .*transport=response_too_large'),
        ('chunked',r'UPLOAD_OK accepted=1 paired_match=1'),
    ):
        def transport():
            fresh_match()
            a,p=mark(A),mark(P); mode(scenario)
            val=until(A,pattern,a,28)
            until(P,rf'APP recv mode={scenario} op=POST',p,12)
            if scenario=='401':
                command('A','STATUS'); until(A,r'FEEDBACK confirmed=false match_count=0 led=off',a,6)
            if scenario=='redirect':
                assert not any('redirect_target=True' in x for x in lines(P,p))
            mode('normal'); command('A','RESUME')
            return val[0]
        results.append(run_case('HTTP_'+scenario,transport))
    return all(results)


def clear_once(scenario):
    generation=fresh_match()
    a,b,p=mark(A),mark(B),mark(P)
    fault_limits={'handshake':6,'slow':4.2,'late':2.4}
    if scenario in fault_limits:
        mode(scenario)
        started=until(P,rf'FAULT {scenario}_start',p,15)
    if scenario=='offline':
        set_wifi(False)
    command('B','CLEAR')
    until(B,'BEACON_REVOKE_BURST_START',b,6)
    elapsed=until(A,rf'LAB_DRIVER_OFF clear={generation} lag_ms=(\d+)',a,6)
    beacon_sent=until(B,r'TX CLEAR\b',b,5)
    serial_span=round((observed_at(elapsed)-observed_at(beacon_sent)).total_seconds()*1000,1)
    persisted_revocation(generation,a)
    if scenario in fault_limits:
        assert 0 <= (observed_at(elapsed)-observed_at(started)).total_seconds() < fault_limits[scenario]
    if scenario=='offline':
        assert not any(f'gen={generation} clear=1' in x for x in lines(P,p))
        set_wifi(True)
    if scenario=='late':
        cleared_offset=mark(A)
        delivered=until(P,'FAULT late_delivered',p,6)
        assert observed_at(elapsed)<observed_at(delivered)
        until(A,'NET_RESOURCE',a,10,not_before=observed_at(delivered))
        time.sleep(1)
        assert not any('led=on' in x for x in lines(A,cleared_offset) if 'FEEDBACK' in x)
    mode('normal')
    until(P,rf'UPSTREAM code=200 .*gen={generation} clear=1 .*outcome=applied',p,45)
    until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,15)
    with transaction(DB,writing=False) as db:
        applied=db.execute("SELECT generation,revoked FROM managed_device_sessions WHERE state='current'").fetchone()
        assert tuple(applied)==(generation,1) and db.execute('SELECT count(*) FROM observed').fetchone()[0]==0
    lag=int(elapsed[1]); assert lag<=1000, f'local driver command took {lag} ms'
    # B keeps its six-second revocation advertising interval even after HTTP confirmation.
    time.sleep(6.2)
    return f'generation={generation} driver_lag_ms={lag} beacon_command_to_driver_log_ms={serial_span}'


def expiry_once(scenario):
    generation=fresh_match(1200 if scenario=='missed' else 6)
    a,b,p=mark(A),mark(B),mark(P)
    if scenario=='missed':
        command('A','LAB DROP_REVOKE'); until(A,'LAB_COMMAND DROP_REVOKE',a,5)
        command('B','CLEAR'); until(B,'BEACON_REVOKE_BURST_START',b,5)
        until(A,'LAB_REVOKE_SUPPRESSED',a,6)
    else:
        if scenario=='slow': mode('slow'); until(P,'FAULT slow_start',p,10)
        if scenario=='offline':
            set_wifi(False)
        until(B,'BEACON_EXPIRED',b,14)
    value=until(A,r'LAB_DRIVER_OFF ttl=1 lag_ms=(\d+)',a,80)
    until(A,'FEEDBACK confirmed=false match_count=0 led=off state=expired',a,8)
    assert int(value[1])<=250
    assert not any(f'gen={generation} clear=1' in x for x in lines(P,p))
    if scenario=='natural':
        body=(PRIVATE/'last-observation.bin').read_bytes()
        packet=json.loads(body)['events'][0]
        assert packet['generation']==generation
        with transaction(DB,writing=False) as db:
            before=[tuple(row) for row in db.execute('SELECT host,beacon,seen,rssi FROM observed')]
            receipt_deadline=db.execute('SELECT matched_until FROM v2_event_receipts WHERE event_id=?',
                                        (packet['event_id'],)).fetchone()[0]
        time.sleep(max(0,receipt_deadline-time.time()+.1))
        code,data=submit(body)
        assert (code,data['accepted'],data['paired_match'],data['ttl_seconds'])==(200,0,False,0)
        with transaction(DB,writing=False) as db:
            assert [tuple(row) for row in db.execute('SELECT host,beacon,seen,rssi FROM observed')]==before
    if scenario=='missed': command('A','LAB ALLOW_REVOKE')
    if scenario=='offline': set_wifi(True)
    mode('normal')
    return f'generation={generation} driver_lag_ms={value[1]} scenario={scenario}'


def retries():
    generation=fresh_match(); a,p=mark(A),mark(P)
    mode('drop_once')
    lost=until(P,r'FAULT dropped committed response body_fingerprint=(\w+)',p,15)
    first=until(P,rf'UPSTREAM code=200 mode=drop_once gen={generation} clear=0 accepted=1 paired=True ttl=(\d+).*body_fingerprint={lost[1]}',p,5)
    retry=until(P,rf'UPSTREAM code=200 mode=drop_once gen={generation} clear=0 accepted=0 paired=True ttl=(\d+).*body_fingerprint={lost[1]}',p,15)
    assert 0 < int(retry[1]) < int(first[1])
    until(A,'UPLOAD_OK accepted=0 paired_match=1',a,10)
    mode('normal')
    return f'same_body_fingerprint={lost[1]} ttl_original={first[1]} ttl_duplicate={retry[1]}'


class LocalConnection(http.client.HTTPSConnection):
    def connect(self):
        import socket
        unwrapped=socket.create_connection((ADDR,PORT),self.timeout)
        try: self.sock=self._context.wrap_socket(unwrapped,server_hostname=HOSTNAME)
        except Exception: unwrapped.close(); raise


def submit(body):
    context=ssl.create_default_context(cafile=PRIVATE/'good-root.pem')
    cmd={'X-Device-Token':load(SESSION)['device_token'],'Content-Type':'application/json'}
    with contextlib.closing(LocalConnection(HOSTNAME,PORT,context=context,timeout=5)) as client:
        client.request('POST','/api/v1/device/events',body=body,headers=cmd)
        reply=client.getresponse(); return reply.status,json.loads(reply.read())


def replay():
    generation=fresh_match()
    body=(PRIVATE/'last-observation.bin').read_bytes()
    a,p=mark(A),mark(P); command('B','CLEAR'); until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,20)
    old_clear=(PRIVATE/'last-clear.bin').read_bytes()
    time.sleep(6.2)
    code,data=submit(old_clear)
    assert (code,data['revocation_generation'],data['revocation_outcome'])==(200,generation,'already_revoked')
    code,data=submit(body)
    assert (code,data['accepted'],data['paired_match'],data['ttl_seconds'])==(200,0,False,0)
    higher=fresh_match(); assert higher>generation
    distinct_old=json.loads(body)
    distinct_old['events'][0]['event_id']=uuid4().hex
    code,data=submit(json.dumps(distinct_old).encode('utf-8'))
    assert (code,data['accepted'],data['paired_match'],data['ttl_seconds'])==(200,0,False,0)
    code,data=submit(old_clear)
    assert (code,data['revocation_generation'],data['revocation_outcome'])==(200,generation,'superseded')
    with transaction(DB,writing=False) as db:
        row=db.execute("SELECT generation,revoked FROM managed_device_sessions WHERE state='current'").fetchone()
        assert tuple(row)==(higher,0)
        assert db.execute('SELECT count(*) FROM observed').fetchone()[0]==1
    return f'old={generation} current={higher} repeated CLEAR and unseen stale Event ID rejected by generation fence'


def boot_fault(after):
    generation=fresh_match(); a=mark(A)
    position='AFTER' if after else 'BEFORE'
    command('A','LAB RESET_'+position); until(A,f'LAB_COMMAND RESET_{position}',a,8)
    command('B','CLEAR')
    until(A,f'LAB_RESET_{position}_NVS',a,10)
    rebooted=until(A,r'LAB_BOOT reset_reason=3\b|OPEN COM\d+',a,20)
    until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,45)
    assert not any('led=on' in x for x in lines(A,a) if 'FEEDBACK' in x
                   and datetime.fromisoformat(x.split(' ',1)[0])>=observed_at(rebooted))
    time.sleep(6.2)
    return f'reset={position} generation={generation} recovered without light command'


def offline_reboot():
    generation=fresh_match(); a,p=mark(A),mark(P)
    set_wifi(False)
    command('B','CLEAR'); turned_off=until(A,rf'LAB_DRIVER_OFF clear={generation}\b',a,8)
    persisted_revocation(generation,a)
    assert not any(f'gen={generation} clear=1' in x for x in lines(P,p))
    time.sleep(6.5)
    command('A','LAB RESTART')
    until(A,r'LAB_BOOT reset_reason=|OPEN COM\d+',a,20)
    until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,45)
    assert not any('led=on' in x for x in lines(A,a) if 'FEEDBACK' in x
                   and datetime.fromisoformat(x.split(' ',1)[0])>=observed_at(turned_off))
    return f'generation={generation} durable revocation synced after burst ended and firmware reset'


def manual_a():
    generation=fresh_match(); a,p=mark(A),mark(P)
    note('results.log',f'MANUAL_READY A generation={generation}')
    until(A,r'LINK unavailable',a,100)
    reopened=until(A,r'OPEN COM\d+',a,30).string.split(' ',1)[0]
    reconnected=mark(A)
    command('A','STATUS')
    until(A,r'FEEDBACK confirmed=false match_count=0 led=off',reconnected,15)
    until(A,r'HEALTH http=200 healthy=true',reconnected,45)
    time.sleep(5)
    assert not any('led=on' in x for x in lines(A,a)
                   if 'FEEDBACK' in x and x.split(' ',1)[0] > reopened)
    assert not any(f'gen={generation} clear=0' in x for x in lines(P,p)
                   if x.split(' ',1)[0] > reopened)
    db_state('manual-a-restarted')
    return f'generation={generation} old same-generation radio activity did not restore matching after actual USB re-enumeration'


def manual_b():
    generation=fresh_match(); a,b=mark(A),mark(B)
    note('results.log',f'MANUAL_READY B generation={generation}')
    until(B,r'LINK unavailable',b,100)
    until(B,r'OPEN COM\d+',b,30)
    status_offset=mark(B)
    command('B','STATUS'); until(B,r'BEACON_STATUS remaining_s=0\b',status_offset,10)
    expiry=until(A,r'LAB_DRIVER_OFF ttl=1 lag_ms=(\d+)',a,80)
    assert int(expiry[1])<=250
    higher=fresh_match(); assert higher>generation
    return f'prior={generation} new={higher} TTL_driver_lag_ms={expiry[1]} after actual USB re-enumeration'


def manual_offline():
    generation=fresh_match(); a,b,p=mark(A),mark(B),mark(P)
    set_wifi(False)
    command('B','CLEAR'); until(A,rf'LAB_DRIVER_OFF clear={generation}\b',a,8)
    persisted_revocation(generation,a)
    until(B,'BEACON_REVOKE_BURST_END',b,12)
    assert not any(f'gen={generation} clear=1' in x for x in lines(P,p))
    db_state('before-offline-physical-power-loss')
    disconnected=mark(A)
    note('results.log',f'MANUAL_READY A_OFFLINE generation={generation}')
    until(A,'LINK unavailable',disconnected,100)
    until(A,r'OPEN COM\d+',disconnected,30)
    until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',disconnected,45)
    until(P,rf'UPSTREAM code=200 .*gen={generation} clear=1 .*outcome=applied',p,8)
    assert not any('led=on' in x for x in lines(A,disconnected) if 'FEEDBACK' in x)
    db_state('after-offline-physical-power-loss')
    return f'generation={generation} offline revocation survived actual USB re-enumeration after burst ended'


def session_expired():
    generation=fresh_match(); a,p=mark(A),mark(P)
    expire_session()
    until(P,rf'UPSTREAM code=200 mode=normal gen={generation} clear=0 accepted=0 paired=False ttl=0',p,18)
    until(A,'FEEDBACK confirmed=false match_count=0 led=off',a,15)
    # B continues broadcasting and increments its real generation using the existing command.
    p=mark(P); command('B','SET 120')
    until(P,rf'UPSTREAM code=200 mode=normal gen={generation+1} clear=0 accepted=0 paired=False ttl=0',p,18)
    a=mark(A); command('A','LAB RESTART')
    rebooted=until(A,r'LAB_BOOT reset_reason=3\b|OPEN COM\d+',a,20)
    until(A,r'HEALTH http=200 healthy=true',a,45,not_before=observed_at(rebooted))
    p=mark(P); command('B','SET 120')
    until(P,rf'UPSTREAM code=200 mode=normal gen={generation+2} clear=0 accepted=0 paired=False ttl=0',p,20)
    command('A','STATUS')
    until(A,r'FEEDBACK confirmed=false match_count=0 led=off',a,10,not_before=observed_at(rebooted))
    assert not any('led=on' in x for x in lines(A,a) if 'FEEDBACK' in x)
    with transaction(DB,writing=False) as db:
        assert db.execute("SELECT generation FROM managed_device_sessions WHERE state='current'").fetchone()[0]==generation
    db_state('expired-session')
    return f'old={generation} candidates={generation+1},{generation+2} rejected across firmware reset'


def stress(seconds):
    if seconds<7200: raise ValueError('Physical stress plan requires 7200 seconds')
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)
    try:
        fresh_match(1350)
        started=time.monotonic(); a,p=mark(A),mark(P)
        note('stress.log',f'7200 second run start A_offset={a} proxy_offset={p}')
        last_set=started; last_status=started-30; checkpoint=610
        while (now:=time.monotonic())-started<seconds:
            if now-last_set>=1140:
                command('B','SET 1350'); last_set=now
            if now-last_status>=25:
                command('A','STATUS'); last_status=now
            if now-started>=checkpoint:
                note('stress.log',f'{checkpoint} second checkpoint '+json.dumps(summarize(a,p,started)))
                if checkpoint==610: db_state('stress-610')
                checkpoint+=600
            if (PRIVATE/'stress.stop').exists(): raise AssertionError('Stress explicitly stopped')
            time.sleep(1)
        sample=mark(A); command('A','STATUS')
        until(A,r'BLE_PAIR_STATS rounds=',sample,8)
        stats=summarize(a,p,started)
        note('stress.log',json.dumps(stats)); db_state('stress-7200')
        validate_stress(stats)
        return json.dumps(stats)
    finally:
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)


def validate_stress(stats):
    assert stats['elapsed_s']>=7200 and stats['handshakes']>=100,stats
    assert not any(stats[key] for key in ('boots','serial_reopens','allocation_failures','watchdog_events')),stats
    assert stats['matches']>=100,stats
    assert stats['tls_resources']['before_tls_setup']['internal_largest_min']>=24*1024,stats
    handshake=stats['tls_resources']['during_tls_handshake']
    assert handshake['internal_free_min']>=16*1024 and handshake['internal_largest_min']>=8*1024,stats
    assert min(stats[key+'_min'] for key in ('ble_stack','rgb_stack','net_stack_low'))>=1024,stats


def verify_stress():
    records=lines('stress.log')
    start,offset=next((i,m) for i,line in reversed(list(enumerate(records)))
                      if (m:=re.search(r'7200 second run start A_offset=(\d+) proxy_offset=(\d+)',line)))
    end=next(line for line in records[start+1:] if re.search(r'^\S+ \{"elapsed_s":',line))
    cutoff, data=end.split(' ',1)
    elapsed=json.loads(data)['elapsed_s']
    stats=summarize(int(offset[1]),int(offset[2]),time.monotonic()-elapsed,cutoff=cutoff)
    note('stress-verified.log',json.dumps(stats))
    validate_stress(stats)
    return json.dumps(stats)


def summarize(a,p,started,cutoff=None):
    serial=lines(A,a); proxy=lines(P,p)
    if cutoff is not None:
        serial=[line for line in serial if line.split(' ',1)[0]<=cutoff]
        proxy=[line for line in proxy if line.split(' ',1)[0]<=cutoff]
    values=lambda pat:[int(n) for x in serial if (n:=re.search(pat,x)) and (n:=n[1])]
    def stat(field, where): return sum(field in line for line in where)
    scan=values(r'BLE_PAIR_STATS rounds=(\d+)')
    valid=values(r'BLE_PAIR_STATS rounds=\d+ valid_rounds=(\d+)')
    result=dict(elapsed_s=round(time.monotonic()-started,1),handshakes=stat('TLS established mode=normal',proxy),
        matches=stat('accepted=1 paired=True',proxy),uploads=stat('UPLOAD_OK',serial),errors=stat('UPLOAD_ERROR',serial),
        boots=stat('LAB_BOOT',serial),serial_reopens=stat('OPEN COM',serial),
        watchdog_events=sum(bool(re.search(r'watchdog|panic|Guru Meditation',x,re.I)) for x in serial),
        disconnects=stat('WIFI_DISCONNECTED',serial),reconnects=stat('WIFI_CONNECTED',serial),
        scan_rounds=(scan[-1]-scan[0] if scan else 0),valid_rounds=(valid[-1]-valid[0] if valid else 0),
        allocation_failures=max(values(r'alloc_failures=(\d+)'),default=-1))
    peaks={}
    for phase in ('before_tls_setup','during_tls_handshake','after_tls_handshake'):
        tagged=[x for x in serial if f'TLS_RESOURCE phase={phase} ' in x]
        samples=[match for line in tagged
                 if (match:=re.search(r'internal_free=(\d+) internal_low=(\d+) internal_largest=(\d+)\s*$',line))]
        peaks[phase] = dict(samples=len(samples),partial_lines=len(tagged)-len(samples))
        if samples:
            for i,name in enumerate(('internal_free_min','internal_low_min','internal_largest_min'),1):
                peaks[phase][name]=min(int(x[i]) for x in samples)
    result['tls_resources']=peaks
    for field in ('psram_free','psram_largest','ble_stack','rgb_stack','net_stack_low'):
        samples=values(rf'\b{field}=(\d+)')
        if samples: result[field+'_min']=min(samples)
    return result


def main():
    cli=argparse.ArgumentParser(); cli.add_argument('group',choices=('tls','clear','expiry','power','replay','stress','verify-stress','manual-a','manual-b','manual-offline','session-expired'))
    cli.add_argument('--rounds',type=int,default=1); cli.add_argument('--seconds',type=int,default=7200)
    cli.add_argument('--case',action='append',default=[],help='Run only selected clear or expiry cases')
    cli.add_argument('--extra-attempts',type=int,default=0,help='Extra CLEAR attempts for incomplete evidence')
    args=cli.parse_args(); results=[]
    if args.group=='tls': results.append(tls_suite())
    elif args.group=='clear':
        for case in ('normal','handshake','slow','offline','late'):
            if args.case and case not in args.case: continue
            passed=0
            for i in range(args.rounds+args.extra_attempts):
                passed+=int(run_case(f'CLEAR_{case}_{i+1}',lambda:clear_once(case)))
                if passed>=args.rounds: break
            note('results.log', f'CLEAR_ROUNDS scenario={case} measured={passed} attempted={i+1} required={args.rounds}')
            results.append(passed>=args.rounds)
    elif args.group=='expiry':
        for case in ('natural','missed','slow','offline'):
            if args.case and case not in args.case: continue
            for i in range(args.rounds): results.append(run_case(f'TTL_{case}_{i+1}',lambda:expiry_once(case)))
    elif args.group=='power':
        for after in (False,True):
            name='after' if after else 'before'
            if not args.case or name in args.case: results.append(run_case('RESET_'+name,lambda:boot_fault(after)))
        if not args.case or 'offline' in args.case: results.append(run_case('RESET_offline_clear',offline_reboot))
    elif args.group=='replay':
        results.extend((run_case('RETRY_loss',retries),run_case('REPLAY_old_observation_and_clear',replay)))
    elif args.group=='manual-a': results.append(run_case('POWER_PHYSICAL_A',manual_a))
    elif args.group=='manual-b': results.append(run_case('POWER_PHYSICAL_B',manual_b))
    elif args.group=='manual-offline': results.append(run_case('POWER_PHYSICAL_A_OFFLINE',manual_offline))
    elif args.group=='session-expired': results.append(run_case('SESSION_EXPIRED',session_expired))
    elif args.group=='verify-stress':
        result=verify_stress()
        note('results.log',f'CASE STRESS_VERIFIED PASS {result}')
        print(result)
        results.append(True)
    else: results.append(run_case('STRESS',lambda:stress(args.seconds)))
    raise SystemExit(0 if all(results) and results else 1)


if __name__=='__main__': main()
