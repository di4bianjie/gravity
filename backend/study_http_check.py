"""Real TCP checks and a bounded synthetic workspace benchmark; no live user data is modified."""
import json
import statistics
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from database import transaction
from security import digest
from smoke_test import running


def main():
    results = []
    def check(label, condition):
        if not condition:
            raise AssertionError(label)
        results.append(label)
    root = Path(__file__).resolve().parent
    temp_root = root / ".local" / "test-runs"
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=temp_root) as folder:
        database = Path(folder) / "http.sqlite3"
        with running(database) as client, client:
            check("health v0.5.0", client.get("/api/v1/health").json()["version"] == "0.5.0")
            api = client.get("/openapi.json").json()
            operations = sum(method in {"get","post","put","delete"} for item in api["paths"].values() for method in item)
            check("all 95 business HTTP operations documented", operations == 95)
            protected = [(p,m) for p,ops in api["paths"].items() for m,op in ops.items()
                         if m in {"get","post","put","delete"} and p not in
                         ("/api/v1/health","/api/v1/auth/register","/api/v1/auth/login","/api/v1/users/check","/api/v1/interest-tags","/api/v1/matching-tags")]
            check("protected operations declare correct credential purpose", all(
                api["paths"][p][m].get("security") == [{"DeviceToken" if p.startswith('/api/v1/device/') else "UserBearer": []}]
                for p,m in protected))
            account = {"username":"tcp_study","password":"test-password"}
            check("register",client.post("/api/v1/auth/register",json=account).status_code==201)
            token = client.post("/api/v1/auth/login",json={"account":"tcp_study","password":"test-password"}).json()["access_token"]
            h={"Authorization":"Bearer "+token}
            check("CORS upload preflight",client.options("/api/v1/attachments",headers={
                "Origin":"http://localhost:5180","Access-Control-Request-Method":"POST",
                "Access-Control-Request-Headers":"authorization"}).headers.get("access-control-allow-origin")=="http://localhost:5180")
            g=client.post("/api/v1/study-groups",json={"name":"TCP 联调"},headers=h).json()
            task=client.post(f"/api/v1/study-groups/{g['id']}/tasks",json={"title":"练习"},headers=h).json()
            with ThreadPoolExecutor(max_workers=5) as pool:
                statuses=list(pool.map(lambda _:client.put(f"/api/v1/tasks/{task['id']}",
                    json={"done":True,"revision":1},headers=h).status_code,range(5)))
            check("concurrent edit has one winner and four revision conflicts",sorted(statuses)==[200,409,409,409,409])
            a=client.post("/api/v1/attachments",files={"file":("note.txt",b"real TCP file","text/plain")},headers=h)
            check("multipart upload",a.status_code==201)
            aid=a.json()["id"]
            note=client.post(f"/api/v1/study-groups/{g['id']}/notes",
                             json={"title":"HTTP 笔记","body":"正文","attachment_ids":[aid]},headers=h)
            check("create note with file",note.status_code==201)
            check("authenticated download",client.get(f"/api/v1/attachments/{aid}/content",headers=h).content==b"real TCP file")
            check("unauthenticated download rejected",client.get(f"/api/v1/attachments/{aid}/content").status_code==401)
            deleted=client.request("DELETE",f"/api/v1/study-groups/{g['id']}",json={"revision":1},headers=h)
            check("group delete",deleted.status_code==200)
            check("group deletion hides file",client.get(f"/api/v1/attachments/{aid}/content",headers=h).status_code==404)
            check("group restore",client.post(f"/api/v1/study-groups/{g['id']}/restore",json={"revision":2},headers=h).status_code==200)
            check("old account demo and JS remain served",client.get("/account-demo/").status_code==200 and client.get("/account-demo/study-api.js").status_code==200)
            now=int(time.time())
            with transaction(database) as db:
                for number in range(30):
                    uid=db.execute("INSERT INTO users(login,salt,verifier,nickname) VALUES(?,?,?,?)",
                                   (f"bench-{number}",bytes(16),bytes(32),f"bench-{number}")).lastrowid
                    db.execute("INSERT INTO logins VALUES(?,?,?)",(digest(f"benchmark-token-{number}"),uid,now+3600))
                    gid=db.execute("INSERT INTO study_groups(uid,name,created_at,updated_at) VALUES(?,?,?,?)",
                                   (uid,"benchmark",now,now)).lastrowid
                    for table in ("study_tasks","study_topics","study_notes","study_resources","study_mistakes"):
                        extras = {"study_resources":(",url",",?",("https://example.org",)),
                                  "study_mistakes":(",body",",?",("synthetic",))}.get(table,("","",()))
                        db.executemany(f"INSERT INTO {table}(uid,group_id,title,created_at,updated_at{extras[0]}) VALUES(?,?,?,?,?{extras[1]})",
                                       [(uid,gid,f"record-{i}",now,now,*extras[2]) for i in range(200)])
            def worker(number):
                latencies=[]
                for index in range(20):
                    start=time.perf_counter()
                    route="/api/v1/me/study-summary" if index%2==0 else "/api/v1/study-groups?limit=50"
                    r=client.get(route,headers={"Authorization":f"Bearer benchmark-token-{number}"})
                    if r.status_code!=200:raise AssertionError((r.status_code,r.text))
                    if index%2==0 and r.json()["tasks_pending"]!=200:raise AssertionError("benchmark isolation")
                    latencies.append((time.perf_counter()-start)*1000)
                return latencies
            started=time.perf_counter()
            with ThreadPoolExecutor(max_workers=5) as pool:
                timings=[v for group_times in pool.map(worker,range(5)) for v in group_times]
            benchmark={"synthetic_users":30,"records_per_user":1000,"total_study_records":30000,
                       "concurrent_clients":5,"http_requests":len(timings),"errors":0,
                       "median_ms":round(statistics.median(timings),2),
                       "p95_ms":round(sorted(timings)[int(len(timings)*.95)-1],2),
                       "elapsed_seconds":round(time.perf_counter()-started,3)}
            check("bounded benchmark completed with isolated counts",len(timings)==100)
        with running(database) as client,client:
            check("data and file survive HTTP service restart",
                  client.get(f"/api/v1/attachments/{aid}/content",headers=h).content==b"real TCP file"
                  and client.get(f"/api/v1/notes/{note.json()['id']}",headers=h).status_code==200)
    print(json.dumps({"status":"passed","transport":"real TCP HTTP / Uvicorn","checks":results,
                      "http_operations":operations,"benchmark":benchmark,
                      "temporary_database_and_files_removed":True,"servers_stopped":True},ensure_ascii=False,indent=2))


if __name__=="__main__":
    main()
