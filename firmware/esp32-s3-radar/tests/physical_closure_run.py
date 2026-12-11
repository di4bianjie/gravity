"""Targeted Phase 2A-3.1 tests using the physical A/B bench."""
import argparse
from datetime import datetime, timedelta
import re
import time

from physical_acceptance_run import (
    A, B, P, PRIVATE, command, fresh_match, lines, mark, mode, observed_at,
    persisted_revocation, retries, run_case, set_wifi, until,
)
from physical_https_lab import DB, db_state, note, transaction


TRACE = 'request-trace.log'
OFF = r'FEEDBACK confirmed=false match_count=0 led=off'


def status(pattern, seconds=6):
    a=mark(A)
    command('A','STATUS')
    return until(A,pattern,a,seconds)


def hold(generation):
    p,t=mark(P),mark(TRACE)
    mode('hold')
    command('A','RESUME')
    request=until(TRACE,rf'REQUEST seq=(\d+) mode=hold .*generation={generation}\b',t,14)
    seq=request[1]
    until(TRACE,rf'RESPONSE seq={seq} status=200 accepted=1 paired_match=True .*held=1',t,10)
    ready=until(P,rf'HELD ready seq={seq}\b',p,6)
    return seq,ready


def late(scenario):
    generation=fresh_match(240)
    if scenario=='ttl':
        mode('mute')
        time.sleep(4)
        live=status(r'FEEDBACK confirmed=true match_count=1 led=on .*ttl_ms=(\d+)')
        remaining=int(live[1])/1000-(datetime.now(observed_at(live).tzinfo)-observed_at(live)).total_seconds()
        if remaining>5.5:
            time.sleep(remaining-5.5)

    sequence,ready=hold(generation)
    a,b,p=mark(A),mark(B),mark(P)
    if scenario=='clear':
        command('B','CLEAR')
        local=until(A,rf'LAB_DRIVER_OFF clear={generation} lag_ms=(\d+)',a,5)
    elif scenario=='ttl':
        local=until(A,r'LAB_DRIVER_OFF ttl=1 lag_ms=(\d+)',a,6)
    else:
        command('B','SET 240')
        until(B,'BEACON_SET remaining_s=',b,4)
        local=None
        for _ in range(8):
            ao=mark(A)
            command('A','STATUS')
            try:
                local=until(A,rf'BLE_PAIR_STATS rounds=\d+ valid_rounds=\d+ generation={generation+1}\b',ao,.48)
            except AssertionError:
                continue
            break
        assert local is not None, 'A did not activate the new generation before response release'
    assert observed_at(ready)<=observed_at(local)
    mode('mute')
    (PRIVATE/f'release-{sequence}').touch(exist_ok=False)
    delivered=until(P,rf'HELD delivered seq={sequence}\b',p,5)
    assert observed_at(local)<observed_at(delivered)
    until(A,'NET_RESOURCE',a,5,not_before=observed_at(delivered))
    result=status(OFF)
    assert not any('FEEDBACK confirmed=true match_count=1 led=on' in line
                   and datetime.fromisoformat(line.split(' ',1)[0])>=observed_at(delivered)
                   for line in lines(A,a))
    if scenario=='clear':
        until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,14)
        db_state('late-clear')
    elif scenario=='generation':
        ao,po=mark(A),mark(P)
        mode('normal')
        command('A','RESUME')
        accepted=until(P,rf'UPSTREAM code=200 mode=normal gen={generation+1} clear=0 accepted=1 paired=True',po,15)
        until(A,'FEEDBACK confirmed=true match_count=1 led=on',ao,15,not_before=observed_at(accepted))
    note('request-trace.log', f'FINAL seq={sequence} scenario={scenario} old_generation={generation} stale_response_led=off at={observed_at(result).isoformat()}')
    return f'seq={sequence} generation={generation} state_change_before_release={(observed_at(delivered)-observed_at(local)).total_seconds():.3f}s stale_response_led=off'


def duplicate():
    a,t=mark(A),mark(TRACE)
    result=retries()
    fingerprint=re.search(r'same_body_fingerprint=(\w+)',result)[1]
    receipts=[row for line in lines(TRACE,t) if (row:=re.search(
        rf'RECEIPT seq=(\d+) body_fingerprint={fingerprint} seen=(\d+) matched_until=(\d+)',line))]
    assert len(receipts)>=2 and receipts[0].groups()[1:]==receipts[1].groups()[1:]
    feedback=r'FEEDBACK confirmed=true match_count=1 led=on .*ttl_ms=(\d+)'
    acknowledgement=until(A,'UPLOAD_OK accepted=0 paired_match=1',a,8)
    before=[m for line in lines(A,a) if (m:=re.search(feedback,line))
            and observed_at(m)<observed_at(acknowledgement)]
    assert before, 'No prior active deadline in A feedback log'
    after=until(A,feedback,a,8,not_before=observed_at(acknowledgement))
    first_deadline=observed_at(before[-1])+timedelta(milliseconds=int(before[-1][1]))
    last_deadline=observed_at(after)+timedelta(milliseconds=int(after[1]))
    delta=(last_deadline-first_deadline).total_seconds()*1000
    note('request-trace.log',f'DUPLICATE seq={receipts[0][1]},{receipts[1][1]} seen={receipts[0][2]} matched_until={receipts[0][3]} unchanged')
    note('request-trace.log',f'FINAL duplicate seq={receipts[1][1]} led=on existing_lease serial_deadline_delta_ms={delta:.1f}')
    return result+f' unchanged_seen_and_deadline led=on serial_deadline_delta_ms={delta:.1f}'


def actual_power_loss(offline):
    generation=fresh_match(360)
    a,b,p=mark(A),mark(B),mark(P)
    if offline:
        handshake=until(A,'TLS_RESOURCE phase=during_tls_handshake',a,8)
        set_wifi(False)
        note('results.log',f'WIFI_LOSS_DURING_TLS generation={generation} handshake_started={observed_at(handshake).isoformat()}')
        command('B','CLEAR')
        until(A,rf'LAB_DRIVER_OFF clear={generation}\b',a,7)
        persisted_revocation(generation,a)
        until(B,'BEACON_REVOKE_BURST_END',b,13)
        status(r'HOST_STATUS wifi=off\b')
        assert not any('LAB_BOOT' in line or 'Guru Meditation' in line for line in lines(A,a)), 'A reset before physical unplug'
        assert not any(f'gen={generation} clear=1' in line for line in lines(P,p))
        db_state('before-offline-physical-power-loss')

    a=mark(A)
    note('results.log',f'MANUAL_READY power={"offline" if offline else "active"} generation={generation}')
    disconnect=until(A,'LINK unavailable',a,175)
    if offline:
        assert not any(f'gen={generation} clear=1' in line and
                       datetime.fromisoformat(line.split(' ',1)[0])<observed_at(disconnect)
                       for line in lines(P,p)), 'CLEAR already reached the server before the physical unplug'
    opened=until(A,r'OPEN COM\d+ role=A\b',a,50,not_before=observed_at(disconnect))
    if offline:
        command('A','STATUS')
    boot=until(A,r'LAB_BOOT reset_reason=1\b',a,22,not_before=observed_at(opened))
    if offline:
        restored=until(A,rf'BLE_PAIR_STATS rounds=\d+ valid_rounds=\d+ generation=0 revoked={generation}\b',a,12,not_before=observed_at(boot))
    until(A,r'HEALTH http=200 healthy=true',a,42,not_before=observed_at(boot))
    status(OFF)
    if offline:
        rev=until(P,rf'UPSTREAM code=200 .*gen={generation} clear=1 .*outcome=applied',p,20,not_before=observed_at(boot))
        assert observed_at(restored)<observed_at(rev)
        until(A,rf'BLE_REVOKE_SYNCED generation={generation}\b',a,12,not_before=observed_at(rev))
        db_state('offline-physical-power-loss-recovered')
    else:
        until(B,r'BEACON_STATUS remaining_s=[1-9]\d*\b',b,6)
        time.sleep(4)
        assert not any(f'gen={generation} clear=0' in line
                       and datetime.fromisoformat(line.split(' ',1)[0])>=observed_at(boot)
                       for line in lines(P,p))
    assert not any('FEEDBACK confirmed=true match_count=1 led=on' in line
                   and datetime.fromisoformat(line.split(' ',1)[0])>=observed_at(boot)
                   for line in lines(A,a)), 'Feedback relit after the power-on boot'
    return f'generation={generation} USB_reenumerated power_on_boot=1 no_old_light offline={offline}'


def expired_recheck():
    with transaction(DB,writing=False) as db:
        generation,expires=db.execute("SELECT generation,until_s FROM managed_device_sessions WHERE state='current'").fetchone()
    assert expires<=int(time.time())
    p=mark(P)
    until(P,rf'UPSTREAM code=200 mode=normal gen={generation} clear=0 accepted=0 paired=False ttl=0',p,12)
    status(r'FEEDBACK confirmed=(?:true|false) match_count=0 led=off')
    a=mark(A)
    command('A','LAB RESTART')
    boot=until(A,r'LAB_BOOT reset_reason=3\b',a,20)
    until(A,r'HEALTH http=200 healthy=true',a,35,not_before=observed_at(boot))
    p=mark(P)
    command('B','SET 120')
    until(P,rf'UPSTREAM code=200 mode=normal gen={generation+1} clear=0 accepted=0 paired=False ttl=0',p,15)
    status(r'FEEDBACK confirmed=(?:true|false) match_count=0 led=off')
    assert not any('led=on' in line and datetime.fromisoformat(line.split(' ',1)[0])>=observed_at(boot)
                   for line in lines(A,a) if 'FEEDBACK' in line)
    with transaction(DB,writing=False) as db:
        assert db.execute("SELECT generation FROM managed_device_sessions WHERE state='current'").fetchone()[0]==generation
    db_state('expired-session-after-restart')
    return f'old={generation} new={generation+1} expired Session did not match across software restart'


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('case',choices=('clear','ttl','generation','duplicate','power-active','power-offline','match','expired-recheck'))
    case=parser.parse_args().case
    if case=='match':
        call=lambda: f'current_authorized_generation={fresh_match(300)}'
    elif case=='duplicate':
        call=duplicate
    elif case=='expired-recheck':
        call=expired_recheck
    elif case.startswith('power-'):
        call=lambda: actual_power_loss(case=='power-offline')
    else:
        call=lambda: late(case)
    raise SystemExit(0 if run_case('P231_'+case,call) else 1)


if __name__=='__main__':
    main()
