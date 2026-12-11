"""Private hotspot validation fixture. Device credentials never enter evidence logs."""
import argparse
import contextlib
import datetime as dt
import hashlib
import http.client
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import struct
import sys
import threading
import time
from uuid import uuid4

from https_lab import (Backend, Handler, HOSTNAME, ROOT, certificate, create_app,
                       ec, provision_test_pair, serialization, transaction, uvicorn)
from fastapi.testclient import TestClient
from security import register, sign_in
from device_v2 import revoke_pair

FIRMWARE = Path(__file__).resolve().parents[1]
PRIVATE = FIRMWARE / '.pio' / 'phase2a3'
EVIDENCE = ROOT / 'reports/phase-2a-3-1/evidence'
SPRINT = Path(os.environ.get('GRAVITY_SPRINT5_DIR', ROOT.parent / 'gravity-fork-pr/firmware/esp32-s3-radar'))
DB = PRIVATE / 'isolated.sqlite3'
STATE = PRIVATE / 'state.json'
SESSION = PRIVATE / 'fixture.json'
ADDR = '192.168.137.1'
PORT = 8443
IDENTITIES = {role: os.environ.get(f'GRAVITY_LAB_{role}_USB_SERIAL', '').strip().upper()
              for role in ('A', 'B')}
MODES = ('normal','ca','name','expired','future','handshake','403','401','redirect',
         'slow','chunked','truncated','large','late','drop_once','mute','hold')
SECRET_HEX = re.compile(r'(?i)(?<![0-9a-z-])[0-9a-f]{32,}(?![0-9a-z-])')


def stamp():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec='milliseconds')


def note(file, message):
    with (EVIDENCE/file).open('a', encoding='utf-8') as out:
        print(stamp(), SECRET_HEX.sub('[redacted]', message), file=out)


def save(path, data):
    temporary = path.with_suffix('.pending')
    temporary.write_text(json.dumps(data), encoding='utf-8')
    temporary.replace(path)


def load(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def header(filename, values):
    with (FIRMWARE/'include'/filename).open('x', encoding='ascii') as out:
        out.write('#pragma once\n')
        for macro, value in values.items():
            out.write(f'#define {macro} {json.dumps(value) if isinstance(value,str) else value or ""}\n')


def prepare():
    if DB.exists() or SESSION.exists() or any((FIRMWARE/'include'/x).exists() for x in
            ('secrets.h','ble_pairing.local.h','feedback_led.local.h')):
        raise RuntimeError('Existing private fixture or headers preserved')
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    PRIVATE.mkdir(parents=True, exist_ok=True)
    wifi = load(SPRINT/'.pio/sprint5-hotspot.json')
    old_pair = (SPRINT/'include/ble_pairing.local.h').read_text(encoding='utf-8-sig')
    key = re.search(r'^\s*#define\s+GRAVITY_BLE_PAIR_KEY_HEX\s+"([0-9a-fA-F]{32})"', old_pair, re.M).group(1)
    now = dt.datetime.now(dt.timezone.utc)
    day = dt.timedelta(days=1)
    keys = {}
    for role, cn in (('good','Gravity Phase 2A-3 test CA'), ('bad','Untrusted test CA')):
        key_ca = ec.generate_private_key(ec.SECP256R1())
        keys[role] = (cn, key_ca)
        crt = certificate(cn, cn, key_ca, key_ca, now-20*day, now+20*day, ca=True)
        (PRIVATE/f'{role}-root.pem').write_bytes(crt.public_bytes(serialization.Encoding.PEM))
    for mode, host, ca, before, after in (
        ('normal', HOSTNAME, 'good', -1, 1), ('ca', HOSTNAME, 'bad', -1, 1),
        ('name', 'different.test', 'good', -1, 1), ('expired', HOSTNAME, 'good', -5, -1),
        ('future', HOSTNAME, 'good', 1, 5),
    ):
        cn, key_ca = keys[ca]
        leaf_key = ec.generate_private_key(ec.SECP256R1())
        leaf = certificate(host, cn, leaf_key, key_ca, now+before*day, now+after*day)
        leaf_file = PRIVATE/f'{mode}.pem'
        leaf_file.write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
        (PRIVATE/f'{mode}.key').write_bytes(leaf_key.private_bytes(serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        note('certificates.log', f'{mode} SAN={host} issuer={cn} dates={leaf.not_valid_before_utc}..{leaf.not_valid_after_utc}')

    unix = int(time.time())
    with TestClient(create_app(DB, matching_version='rules', radar_demo=False)) as client:
        def account(role):
            login, password = 'phase3-'+role, secrets.token_urlsafe(24)
            with transaction(DB) as db:
                uid = register(db, login, password, now=unix)
                credential = sign_in(db, login, password, unix)['access_token']
                db.execute("UPDATE users SET discover=1,public=1,tags=? WHERE id=?",
                           (json.dumps(['微积分','嵌入式系统']),uid))
            return {'Authorization':'Bearer '+credential}
        a,b = account('host'), account('beacon')
        h = client.post('/api/v1/devices', headers=a,json={'kind':'host'})
        beacon = client.post('/api/v1/devices', headers=b,json={'kind':'beacon'})
        if h.status_code != 201 or beacon.status_code != 201:
            raise RuntimeError('Test device registration failed')
        with transaction(DB) as db:
            pair = provision_test_pair(db,h.json()['did'],beacon.json()['did'],unix,1800)
            deadline = unix + 1800
        pair.update(deadline=deadline)
    save(SESSION,pair)
    save(STATE,dict(mode='normal',time_enabled=False,epoch=time.time()))
    header('secrets.h',dict(GRAVITY_WIFI_SSID=wifi['ssid'],GRAVITY_WIFI_PASSWORD=wifi['passphrase'],
                           GRAVITY_BACKEND_URL=f'https://{HOSTNAME}:{PORT}',GRAVITY_DEVICE_TOKEN=pair['device_token'],
                           GRAVITY_TLS_CA_PEM=(PRIVATE/'good-root.pem').read_text(encoding='ascii'),
                           GRAVITY_SNTP_SERVER=ADDR,GRAVITY_LAB_ROUTE_IPV4=ADDR))
    header('ble_pairing.local.h',dict(GRAVITY_BLE_PAIR_KEY_HEX=key,GRAVITY_BLE_SESSION_TOKEN_HEX=pair['session_token']))
    header('feedback_led.local.h',dict(GRAVITY_FEEDBACK_LED_GPIO=48,GRAVITY_FEEDBACK_LED_WS2812=None))
    note('bench.log', f'Prepared restricted lab host={pair["host"]} beacon={pair["beacon"]} deadline_unix={deadline}')


class Proxy(Handler):
    def hold_response(self, code, payload, sequence):
        release = PRIVATE / f'release-{sequence}'
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Transfer-Encoding','chunked')
        self.send_header('Connection','close')
        self.end_headers()
        note('proxy.log', f'HELD ready seq={sequence}')
        deadline = time.monotonic()+7.0
        while not release.is_file() and time.monotonic()<deadline:
            self.wfile.write(b'1\r\n \r\n')
            time.sleep(.18)
        if not release.is_file():
            note('proxy.log', f'HELD deadline seq={sequence}')
        else:
            self.wfile.write(f'{len(payload):x}\r\n'.encode()+payload+b'\r\n0\r\n\r\n')
            note('proxy.log', f'HELD delivered seq={sequence}')
        self.close_connection = True

    def route(self):
        mode, epoch = self.server.local.case['mode'],self.server.local.case['epoch']
        size = int(self.headers.get('Content-Length', '0'))
        if not 0 <= size <= 8192:
            self.send_error(413); return
        body = self.rfile.read(size) if size else None
        if (self.command,self.path) not in (('GET','/api/v1/health'),('POST','/api/v1/device/events')):
            note('proxy.log', f'APP rejected_route mode={mode} redirect_target={self.path=="/unexpected"} device_head={"X-Device-Token" in self.headers}')
            self.send_error(404); return
        digest = hashlib.sha256(body or b'').hexdigest()[:20]
        try:
            packet=json.loads(body) if body else {}
            event=(packet.get('events') or [{}])[0]
            generation=(packet.get('revocation') or event).get('generation',0)
        except (ValueError, TypeError):
            packet={}; event={}; generation=0
        event_post=self.command=='POST'; revoking=bool(packet.get('revocation'))
        with self.server.lock:
            self.server.sequence += 1
            sequence = self.server.sequence
            hold = mode=='hold' and event_post and not revoking and self.server.held_epoch != epoch
            if hold: self.server.held_epoch = epoch
        if event_post:
            token = (packet.get('revocation') or event).get('token','')
            session = hashlib.sha256(token.lower().encode()).hexdigest()[:16] if isinstance(token,str) else 'invalid'
            event_id = event.get('event_id','-')
            if not isinstance(event_id,str) or not re.fullmatch(r'[A-Za-z0-9._:-]{1,80}',event_id):
                event_id = 'invalid'
            note('request-trace.log',f'REQUEST seq={sequence} mode={mode} event_id={event_id} session_sha256_16={session} generation={generation} clear={int(revoking)}')
        note('proxy.log', f'APP recv mode={mode} op={self.command} path={self.path} device_head={"X-Device-Token" in self.headers} gen={generation} clear={int(revoking)} body_fingerprint={digest}')
        if event_post and not revoking:
            if mode=='mute' or (mode=='hold' and not hold):
                self.send_fixture(502,b'{"error":{"code":"LAB_MUTE"}}')
                note('request-trace.log',f'RESPONSE seq={sequence} status=502 fixture=muted'); return
            if mode=='403': self.send_fixture(403,b'<html>lab gateway</html>','text/html'); return
            if mode=='redirect': self.send_fixture(302,b'',location=f'https://{HOSTNAME}:{PORT}/unexpected'); return
            if mode=='truncated': self.send_fixture(200,b'{',length=32); return
            if mode=='large': self.send_fixture(200,b' ',length=9001); return
            if mode=='slow':
                note('proxy.log','FAULT slow_start'); time.sleep(4.2)
                self.send_fixture(504,b'{"error":{"code":"LAB_DELAY"}}'); return
        headers={k:self.headers[k] for k in ('Content-Type','X-Device-Token') if k in self.headers}
        if event_post and mode=='401': headers['X-Device-Token']='lab-invalid-credential'
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1',self.server.backend_port,timeout=5)) as up:
            up.request(self.command,self.path,body=body,headers=headers)
            response=up.getresponse(); payload=response.read(); code=response.status
        data=json.loads(payload)
        if event_post:
            note('request-trace.log',f'RESPONSE seq={sequence} status={code} accepted={data.get("accepted")} paired_match={data.get("paired_match")} ttl_seconds={data.get("ttl_seconds")} revocation_generation={data.get("revocation_generation")} revocation_outcome={data.get("revocation_outcome")} held={int(hold)}')
            if mode=='drop_once' and not revoking and code==200:
                with transaction(DB,writing=False) as db:
                    seen=db.execute('SELECT seen FROM observed').fetchone()
                    receipt=db.execute('SELECT matched_until FROM v2_event_receipts WHERE event_id=?',(event_id,)).fetchone()
                if seen and receipt:
                    note('request-trace.log',f'RECEIPT seq={sequence} body_fingerprint={digest} seen={seen[0]} matched_until={receipt[0]}')
        note('proxy.log', f'UPSTREAM code={code} mode={mode} gen={generation} clear={int(revoking)} accepted={data.get("accepted")} paired={data.get("paired_match")} ttl={data.get("ttl_seconds")} outcome={data.get("revocation_outcome")} error={(data.get("error") or {}).get("code")} body_fingerprint={digest}')
        if revoking and code==200:
            (PRIVATE/'last-clear.bin').write_bytes(body)
        if event_post and code==200 and not revoking:
            # Keep a private exact observation to exercise the server's old-generation gate.
            with self.server.lock:
                (PRIVATE/'last-observation.bin').write_bytes(body)
                drop=(mode=='drop_once' and self.server.dropped_epoch!=epoch)
                if drop: self.server.dropped_epoch=epoch
            if drop:
                note('proxy.log',f'FAULT dropped committed response body_fingerprint={digest}'); self.close_connection=True; return
            if mode=='late':
                note('proxy.log',f'FAULT late_start body_fingerprint={digest}'); time.sleep(2.4)
                note('proxy.log',f'FAULT late_delivered body_fingerprint={digest}')
            if hold and data.get('paired_match'):
                self.hold_response(code,payload,sequence); return
        if mode=='chunked' and code==200:
            self.send_response(200); self.send_header('Content-Type','application/json')
            self.send_header('Transfer-Encoding','chunked'); self.send_header('Connection','close'); self.end_headers()
            for at in range(0,len(payload),17):
                part=payload[at:at+17]; self.wfile.write(f'{len(part):x}\r\n'.encode()+part+b'\r\n')
            self.wfile.write(b'0\r\n\r\n'); self.close_connection=True; return
        self.send_fixture(code,payload,response.getheader('Content-Type'))

    do_GET = do_POST = route


class Listener(ThreadingHTTPServer):
    def finish_request(self, request, address):
        self.local.case = case=load(STATE)
        mode=case['mode']
        request.settimeout(7)
        if mode=='handshake':
            note('proxy.log', 'FAULT handshake_start'); time.sleep(6); return
        try:
            with self.contexts.get(mode,self.contexts['normal']).wrap_socket(request,server_side=True) as tls:
                note('proxy.log',f'TLS established mode={mode} client={address[0]} protocol={tls.version()}')
                super().finish_request(tls,address)
        except (ssl.SSLError,OSError) as error:
            note('proxy.log',f'TLS/socket end mode={mode} client={address[0]} type={type(error).__name__} reason={getattr(error,"reason",None)}')


def ntp(service, stop):
    service.settimeout(0.3)
    while not stop.is_set():
        try: request,client=service.recvfrom(128)
        except TimeoutError: continue
        if len(request)<48 or not load(STATE)['time_enabled']: continue
        value=time.time()+2208988800
        timestamp=struct.pack('!II',int(value),int(value%1*2**32))
        packet=bytearray(48); packet[0]=0x24; packet[1]=1; packet[2]=request[2]; packet[12:16]=b'LOCL'
        packet[16:24]=timestamp; packet[24:32]=request[40:48]; packet[32:40]=timestamp; packet[40:48]=timestamp
        service.sendto(packet,client)
        note('bench.log',f'NTP reply client={client[0]}')


def serve():
    with contextlib.ExitStack() as stack:
        upstream=stack.enter_context(socket.socket()); upstream.bind(('127.0.0.1',0))
        api=Backend(uvicorn.Config(create_app(DB,matching_version='rules',radar_demo=False),log_level='error',access_log=False,ws='none'))
        api.ready=threading.Event(); thread=threading.Thread(target=api.run,kwargs={'sockets':[upstream]},daemon=True); thread.start()
        if not api.ready.wait(8) or not api.started: raise RuntimeError('Lab API unavailable')
        proxy=stack.enter_context(Listener((ADDR,PORT),Proxy)); proxy.backend_port=upstream.getsockname()[1]
        proxy.local=threading.local(); proxy.lock=threading.Lock(); proxy.dropped_epoch=None; proxy.contexts={}
        proxy.sequence=0; proxy.held_epoch=None
        for mode in ('normal','ca','name','expired','future'):
            tls=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); tls.minimum_version=tls.maximum_version=ssl.TLSVersion.TLSv1_2
            tls.load_cert_chain(PRIVATE/f'{mode}.pem',PRIVATE/f'{mode}.key'); proxy.contexts[mode]=tls
        udp=stack.enter_context(socket.socket(socket.AF_INET,socket.SOCK_DGRAM)); udp.bind((ADDR,123))
        stop=threading.Event(); clock=threading.Thread(target=ntp,args=(udp,stop),daemon=True); clock.start()
        worker=threading.Thread(target=proxy.serve_forever,daemon=True); worker.start()
        note('bench.log',f'Isolation services ready HTTPS={ADDR}:{PORT} UDP NTP=123')
        try:
            while not (PRIVATE/'serve.stop').exists(): time.sleep(0.25)
        finally:
            proxy.shutdown(); worker.join(8); stop.set(); clock.join(5); api.should_exit=True; thread.join(8)
            note('bench.log','Isolation services stopped')


def serial_module():
    sys.path.append(str(Path.home()/'.platformio/penv/Lib/site-packages'))
    import serial
    from serial.tools.list_ports import comports
    return serial,comports


def board_serial(role):
    if not IDENTITIES[role] or IDENTITIES[role] == IDENTITIES["B" if role == "A" else "A"]:
        raise ValueError(f"Set a distinct GRAVITY_LAB_{role}_USB_SERIAL for the approved board")
    serial, comports=serial_module()
    q=PRIVATE/f'{role}-commands'; q.mkdir(exist_ok=True)
    while not (PRIVATE/f'{role}.stop').exists():
        ports=[p.device for p in comports() if (p.vid,p.pid,(p.serial_number or '').upper())==(0x303a,0x1001,IDENTITIES[role])]
        if len(ports)!=1: time.sleep(0.3); continue
        try:
            with serial.Serial(port=None,baudrate=115200,timeout=0.12,write_timeout=1) as link:
                link.dtr=link.rts=False; link.port=ports[0]; link.open()
                note(f'{role}-serial.log',f'OPEN {ports[0]} role={role}')
                while not (PRIVATE/f'{role}.stop').exists():
                    for f in sorted(q.glob('*.json')):
                        cmd=load(f)['command']; f.unlink()
                        if cmd.startswith('SET '):
                            if role!='B': raise ValueError('SET is B-only')
                            seconds=int(cmd[4:]); cmd=f"SET {load(SESSION)['session_token']} {seconds}"
                        elif role=='B' and cmd not in ('CLEAR','STATUS'):
                            raise ValueError('Only existing B commands are supported')
                        link.write((cmd+'\n').encode()); note(f'{role}-serial.log','TX '+('SET [session redacted]' if cmd.startswith('SET ') else cmd))
                    line=link.readline().decode(errors='replace').strip()
                    if line: note(f'{role}-serial.log',line)
        except (OSError,serial.SerialException) as error:
            note(f'{role}-serial.log',f'LINK unavailable {type(error).__name__}'); time.sleep(0.3)


def send(role,command):
    p=PRIVATE/f'{role}-commands'; p.mkdir(exist_ok=True)
    save(p/f'{time.perf_counter_ns():020d}-{uuid4().hex}.json',{'command':command})


def db_state(label):
    with transaction(DB,writing=False) as db:
        counts=db.execute('SELECT count(*) FROM v2_event_receipts').fetchone()[0]
        observations=[dict(row) for row in db.execute('SELECT host,beacon,seen,rssi FROM observed')]
        order=[dict(row) for row in db.execute('SELECT host,beacon,generation,revoked,state FROM managed_device_sessions')]
        msg=json.dumps(dict(label=label,receipts=counts,observations=observations,order=order))
        note('database.log',msg); print(msg)


def expire_session():
    pair=load(SESSION); now=int(time.time())-1
    with transaction(DB) as conn:
        conn.execute('UPDATE sessions SET until_s=? WHERE did=?',(now,pair['beacon']))
        conn.execute('UPDATE managed_device_sessions SET until_s=? WHERE host=?',(now,pair['host']))
    note('bench.log','Session expiry forced for isolated end-of-test case')


def main():
    parser=argparse.ArgumentParser(); sub=parser.add_subparsers(dest='action',required=True)
    for action in ('prepare','serve','revoke','expire'): sub.add_parser(action)
    mode=sub.add_parser('mode'); mode.add_argument('mode',choices=MODES)
    nt=sub.add_parser('clock'); nt.add_argument('switch',choices=('on','off'))
    rx=sub.add_parser('serial'); rx.add_argument('role',choices=IDENTITIES)
    tx=sub.add_parser('send'); tx.add_argument('role',choices=IDENTITIES); tx.add_argument('command')
    db=sub.add_parser('status'); db.add_argument('label')
    x=parser.parse_args()
    if x.action=='prepare': prepare()
    elif x.action=='serve': serve()
    elif x.action=='serial': board_serial(x.role)
    elif x.action=='send': send(x.role,x.command)
    elif x.action=='status': db_state(x.label)
    elif x.action in ('clock','mode'):
        state=load(STATE); state['epoch']=time.time()
        if x.action=='mode': state['mode']=x.mode
        else: state['time_enabled']=x.switch=='on'
        save(STATE,state); note('bench.log',f'case mode={state["mode"]} time_enabled={state["time_enabled"]}')
    elif x.action=='expire':
        expire_session()
    elif x.action=='revoke':
        pair=load(SESSION)
        with transaction(DB) as conn:
            revoke_pair(conn,pair['host'],pair['beacon']); conn.execute('UPDATE devices SET host_digest=NULL WHERE id=?',(pair['host'],))
        note('bench.log','Isolated credential and pairing revoked')


if __name__=='__main__': main()
