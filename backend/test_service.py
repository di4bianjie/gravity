"""API-01..06 from the integration handbook, adapted to /api/v1.

Runs real validation, authorization and SQLite through TestClient, without TCP
or hardware. Both the default rules mode and the legacy baseline are checked.
Credentials are generated in temporary databases and never printed.
"""
import argparse
import json
import math
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from fastapi.testclient import TestClient
from app import create_app


def require(condition, label):
    if not condition:
        raise AssertionError(label)


def run_mode(mode):
    now = [1800000000]
    records = []
    with tempfile.TemporaryDirectory(prefix="gravity-api-acceptance-") as folder:
        database = Path(folder) / "synthetic.sqlite3"
        with TestClient(create_app(database, clock=lambda: now[0], matching_version=mode,
                                   radar_demo=False, match_threshold=0.20)) as client:
            def call(method, route, body=None, headers=None, expected=200):
                response = client.request(method, "/api/v1" + route, json=body, headers=headers)
                require(response.status_code == expected,
                        f"{method} {route}: expected {expected}, got {response.status_code}")
                return response.json()

            def rows(sql):
                with closing(sqlite3.connect(database)) as db:
                    return db.execute(sql).fetchall()

            def record(code, detail):
                records.append(dict(code=code, status="passed", detail=detail))
                print(f"{mode} {code} PASS {detail}", flush=True)

            def participant(login, tags):
                account = dict(login=login, password="synthetic-acceptance-password")
                call("POST", "/auth/register", account, expected=201)
                session = call("POST", "/auth/login", account)
                headers = {"Authorization": "Bearer " + session["access_token"]}
                call("PUT", "/me", dict(nickname=login, tags=tags, public=True), headers)
                call("PUT", "/consent", dict(enabled=True), headers)
                return headers

            jia = participant("jia", ["微积分", "深度学习"])
            yi = participant("yi", ["微积分", "嵌入式系统"])
            bing = participant("bing", ["微积分", "深度学习"])
            host = call("POST", "/devices", dict(kind="host"), jia, expected=201)
            radio = {"X-Device-Token": host["device_token"]}
            beacons = [call("POST", "/devices", dict(kind="beacon"), h, expected=201)["did"]
                       for h in (yi, bing)]
            tokens = [call("POST", f"/devices/{did}/session", headers=h)["token"]
                      for did, h in zip(beacons, (yi, bing))]
            events = [dict(event_id=f"initial-{i}", token=token, rssi=-60)
                      for i, token in enumerate(tokens)]

            def upload(batch, headers=radio, expected=200):
                return call("POST", "/device/events", dict(events=batch), headers, expected)

            def nodes():
                return call("GET", "/radar", headers=jia)["nodes"]

            # The formal API uses 401 for an invalid device token; the /lab
            # teaching adapter in the handbook used 403. Record that difference.
            rejected = upload(events, {"X-Device-Token": "invalid-synthetic-credential"}, 401)
            require(rejected["error"]["code"] == "DEVICE_UNAUTHORIZED", "API-01 error code")
            require(rows("SELECT count(*) FROM receipts") == [(0,)], "API-01 no receipts")
            record("API-01", "invalid host: HTTP 401, DEVICE_UNAUTHORIZED, no receipt committed")

            result = upload(events)
            require(result["accepted"] == 2, "API-02 accepted two")
            require([n["nickname"] for n in result["nodes"]] == ["bing", "yi"], "API-02 ranking")
            require(math.isclose(result["nodes"][0]["score"], 1.0), "API-02 score 1")
            require(math.isclose(result["nodes"][1]["score"], 1 / 3), "API-02 score 1/3")
            require(nodes() == result["nodes"], "API-02 radar consistency")
            require(rows("SELECT count(*) FROM observed") == [(2,)], "API-02 observations")
            record("API-02", "two events persist, scores 1 and 1/3 rank, upload/radar nodes agree")

            before = rows("SELECT seen,rssi FROM observed ORDER BY beacon")
            now[0] += 5
            require(upload(events)["accepted"] == 0, "API-03 duplicate accepted zero")
            require(rows("SELECT count(*) FROM receipts") == [(2,)], "API-03 receipt count")
            require(rows("SELECT seen,rssi FROM observed ORDER BY beacon") == before,
                    "API-03 observation timestamp and RSSI unchanged")
            record("API-03", "retry adds no receipt and does not refresh observation timestamp/RSSI")

            call("PUT", "/consent", dict(enabled=False), yi)
            require([n["nickname"] for n in nodes()] == ["bing"], "API-04 withdrawal read")
            require(upload([{**events[0], "event_id": "withdrawn-late"}])["accepted"] == 0,
                    "API-04 late input")
            require(rows("SELECT count(*) FROM observed") == [(1,)], "API-04 withdrawal clears row")
            record("API-04", "withdrawal clears existing observation and late old identifier is ignored")

            now[0] += 57
            require(nodes() == [], "API-05 observation window")
            refreshed = {**events[1], "event_id": "fresh-after-window"}
            require(upload([refreshed])["accepted"] == 1, "API-05 still valid session")
            require(len(nodes()) == 1, "API-05 refreshed visible")
            record("API-05", "after 62 seconds nodes expire; still-valid session accepts a new event")

            now[0] += 1801
            require(upload([{**refreshed, "event_id": "after-session-expiry"}])["accepted"] == 0,
                    "API-06 expired session")
            require(nodes() == [], "API-06 empty radar")
            record("API-06", "expired beacon session accepts zero events and yields no radar nodes")

            def yi_session():
                call("PUT", "/consent", dict(enabled=True), yi)
                return call("POST", f"/devices/{beacons[0]}/session", headers=yi)["token"]

            scanned = yi_session()
            call("PUT", "/consent", dict(enabled=False), yi)
            require(upload([dict(event_id="before-upload", token=scanned, rssi=-55)])["accepted"] == 0,
                    "withdrawal before upload")
            record("CONSENT-01", "scanned identifier is rejected after withdrawal before upload")

            persisted = yi_session()
            require(upload([dict(event_id="before-revoke", token=persisted, rssi=-55)])["accepted"] == 1,
                    "withdrawal fixture persist")
            call("PUT", "/consent", dict(enabled=False), yi)
            require(nodes() == [], "withdrawal after persist clears node")
            require(upload([dict(event_id="late-revoke", token=persisted, rssi=-55)])["accepted"] == 0,
                    "withdrawal after persist rejects old token")
            record("CONSENT-02", "withdrawal after persistence removes node and rejects old identifier")

            old = yi_session()
            new = call("POST", f"/devices/{beacons[0]}/session", headers=yi)["token"]
            require(upload([dict(event_id="replaced-old", token=old, rssi=-55)])["accepted"] == 0,
                    "replacement invalidates old session")
            require(upload([dict(event_id="replacement-new", token=new, rssi=-55)])["accepted"] == 1,
                    "replacement accepts new session")
            record("CONSENT-03", "new session replaces old; only the new identifier is accepted")
    return dict(mode=mode, cases=records, temporary_database_removed=not database.exists(),
                transport="TestClient / ASGI; no TCP or BLE")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["all", "rules", "legacy"], default="all")
    args = parser.parse_args()
    modes = ("rules", "legacy") if args.mode == "all" else (args.mode,)
    results = [run_mode(mode) for mode in modes]
    print(json.dumps(dict(status="passed", results=results), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
