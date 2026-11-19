"""Disposable browser QA server. No production database, no persistent service."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import json
import socket
import tempfile
import threading
import time
import uvicorn
from app import create_app
from database import initialize, transaction
from security import register, digest

root=Path(__file__).resolve().parents[1]
folder=root/'.local'/'test-runs';folder.mkdir(parents=True,exist_ok=True)
with tempfile.TemporaryDirectory(dir=folder) as temp:
    path=Path(temp)/'ui.sqlite3';initialize(path);now=int(time.time())
    with transaction(path) as db:
        for name in ['ui_student','ui_partner']:
            uid=register(db,name,'synthetic-ui-password',now=now)
            db.execute("UPDATE users SET public=1,discover=1,tags='[\"微积分\"]' WHERE id=?",(uid,))
            p=dict(matching_enabled=True,allow_help_requests=True,open_to_projects=True,
                   interests=['python','stm32'],skills=[dict(tag_id='stm32',level=2,willing_to_help=True)],needs=[])
            db.execute('INSERT INTO matching_profiles VALUES(?,?,1,?)',(uid,json.dumps(p),now))
        h=db.execute("INSERT INTO devices(uid,kind,host_digest) VALUES(1,'host',?)",(digest('synthetic-ui-host'),)).lastrowid
        b=db.execute("INSERT INTO devices(uid,kind) VALUES(2,'beacon')").lastrowid
        db.execute('INSERT INTO sessions VALUES(?,?,?)',(b,digest('f'*32),now+1800))
        db.execute('INSERT INTO observed VALUES(?,?,?,?)',(h,b,now,-50))
    sock=socket.socket();sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
    (root/'.local'/'ui-check.json').write_text(json.dumps(dict(port=port)),encoding='utf-8')
    server=uvicorn.Server(uvicorn.Config(create_app(path,matching_version='rules'),log_level='error',access_log=False))
    def observe():
        while not server.should_exit:
            with transaction(path) as db:
                db.execute('UPDATE observed SET seen=?',(int(time.time()),))
            time.sleep(2)
    thread=threading.Thread(target=observe,daemon=True);thread.start()
    try:
        print(f'UI TEST SERVER http://127.0.0.1:{port}/account-demo/matching-demo.html',flush=True)
        server.run(sockets=[sock])
    finally:
        server.should_exit=True;thread.join(timeout=4);sock.close()
