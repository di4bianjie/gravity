#!/usr/bin/env python3
"""软件闭环运行器（阶段 4）。

用合成观察走真实 HTTP：注册 → 登录 → 资料 → 同意发现 → 建设备 → 签会话
→ 主机上传 → 后端验权入库 → 读雷达 → 核对排序与理由。

约定（与教材一致）：**只接课堂替身 /lab/***，不碰正式 /api/v1 的待确认语义。
后端未起时直接给出可执行的下一步，不做「假装通过」。

用法：
    python integration/run.py                 # 跑 API 闭环
    python integration/run.py --base http://127.0.0.1:8000
    python integration/run.py --serve         # 顺带起静态服务，供手工点书架
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import threading
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

ROOT = Path(__file__).resolve().parent.parent
PASSWORD = "gravity-fixture-only"   # 仅合成账号，不是真实凭据
DEFAULT_BASE = "http://127.0.0.1:8000"

log_lines: list[str] = []


def log(msg: str) -> None:
    stamp = dt.datetime.now().strftime("%H:%M:%S")
    line = f"[{stamp}] {msg}"
    print(line)
    log_lines.append(line)


class Lab:
    """课堂替身的最小客户端。所有身份都是合成的。"""

    def __init__(self, origin: str):
        self.origin = origin.rstrip("/")
        self.opener = build_opener(ProxyHandler({}))  # 绕开系统代理，本机直连

    def call(self, method: str, path: str, data=None, headers=None, status: int = 200):
        headers = dict(headers or {})
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        req = Request(self.origin + path, method=method, headers=headers, data=body)
        try:
            resp = self.opener.open(req, timeout=6)
        except HTTPError as err:
            resp = err
        except URLError as err:
            raise SystemExit(
                f"连不上 {self.origin}：{err.reason}\n"
                f"先起后端：.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
            ) from err
        with resp:
            if resp.status != status:
                raise AssertionError(f"{method} {path} 期望 {status}，实得 {resp.status}")
            raw = resp.read().decode("utf-8", "replace")
            return json.loads(raw) if raw.strip() else None

    def account(self, login: str, nickname: str, tags: list[str], kind: str):
        cred = {"login": login, "password": PASSWORD}
        self.call("POST", "/lab/register", cred, status=201)
        token = self.call("POST", "/lab/login", cred)["lab_user_key"]
        user = {"X-Lab-User": token}
        self.call("PUT", "/lab/me", {"nickname": nickname, "tags": tags, "public": True}, user)
        assert self.call("GET", "/lab/me", headers=user)["discover"] is False, \
            "同意前不应处于可发现状态"
        self.call("PUT", "/lab/consent", {"enabled": True}, user)
        device = self.call("POST", "/lab/devices", {"kind": kind}, user, status=201)
        return user, device

    def event(self, account, rssi: int = -62) -> dict:
        user, device = account
        token = self.call("POST", f"/lab/devices/{device['did']}/session",
                          headers=user)["token"]
        assert len(bytes.fromhex(token)) == 16, "会话标识应为 16 字节"
        return {"event_id": uuid4().hex, "token": token, "rssi": rssi}

    def upload(self, host_key: str, events: list[dict], status: int = 200):
        return self.call("POST", "/lab/events", {"events": events},
                         {"X-Lab-Host": host_key}, status)

    def radar(self, user):
        return self.call("GET", "/lab/radar", headers=user)["nodes"]


def create_fixture(lab: Lab, prefix: str):
    jia = lab.account(prefix + "-jia", "甲", ["python", "机器学习"], "host")
    yi = lab.account(prefix + "-yi", "乙", ["python", "机器人"], "beacon")
    bing = lab.account(prefix + "-bing", "丙", ["Python", "ML"], "beacon")
    events = [lab.event(yi), lab.event(bing)]
    return jia[0], yi[0], bing[0], jia[1]["lab_host_key"], events


def check_two(response: dict) -> None:
    assert response["accepted"] == 2, f"应接受 2 条，实得 {response['accepted']}"
    assert response["ttl_seconds"] == 60, "显示窗口应为 60 秒"
    nodes = response["nodes"]
    pairs = [(n["nickname"], n["score"]) for n in nodes]
    assert pairs == [("丙", 1.0), ("乙", 1 / 3)], f"排序不符：{pairs}"
    assert all(n["method"] == "jaccard-v1" for n in nodes), "method 标识不符"
    assert all("python" in n["reason"].lower() for n in nodes), "理由应含共同标签"


def run(lab: Lab) -> int:
    ok, skipped = 0, 0

    log("== API-01 非法主机凭据被拒绝")
    jia, yi, _, host, events = create_fixture(lab, "api")
    lab.upload("invalid-synthetic-credential", events, status=403)
    log("PASS API-01 非法凭据返回 403"); ok += 1

    log("== API-02 两条观察入库、排序并到达雷达")
    result = lab.upload(host, events)
    check_two(result)
    assert lab.radar(jia) == result["nodes"], "雷达结果应与响应一致"
    log("PASS API-02 丙 1.0 在乙 0.3333 之前，理由含共同标签"); ok += 1

    log("== API-03 重复 event_id 不新增回执")
    again = lab.upload(host, events)
    assert again["accepted"] == 0, "重传不应再被接受"
    log("PASS API-03 重传 accepted=0"); ok += 1

    log("== API-04 撤回后清理并拒绝迟到输入")
    lab.call("PUT", "/lab/consent", {"enabled": False}, yi)
    names = [n["nickname"] for n in lab.radar(jia)]
    assert names == ["丙"], f"撤回乙后应只剩丙，实得 {names}"
    replay = {**events[0], "event_id": uuid4().hex}
    assert lab.upload(host, [replay])["accepted"] == 0, "撤回后旧标识的新事件应被拒绝"
    log("PASS API-04 乙已移除，迟到观察被拒"); ok += 1

    for tag, why in (
        ("API-05 观察窗口过期（60 s）", "需要可控时钟或真实等待 60 s，本脚本不伪造"),
        ("API-06 会话过期（1800 s）", "需要可控时钟或真实等待 30 min，本脚本不伪造"),
    ):
        log(f"SKIP {tag}：{why}")
        skipped += 1

    log(f"== 结论：PASS {ok} 项，SKIP {skipped} 项（时间相关项须由 B 的可控时钟覆盖）")
    return 0


def start_static(port: int = 5199) -> None:
    dist = ROOT / "web" / "dist"
    if not (dist / "index.html").exists():
        log(f"未找到 {dist}/index.html，先在 web/ 执行 npm run build")
        return
    sys.path.insert(0, str(ROOT / "tools"))
    from serve_web import serve  # noqa: PLC0415
    threading.Thread(target=serve, args=(dist, port), daemon=True).start()
    log(f"静态服务已起：http://127.0.0.1:{port}（手工点书架用，mock 数据）")


def main() -> int:
    ap = argparse.ArgumentParser(description="Gravity 软件闭环")
    ap.add_argument("--base", default=DEFAULT_BASE)
    ap.add_argument("--api-only", action="store_true", help="只跑 API（默认行为）")
    ap.add_argument("--serve", action="store_true", help="同时起静态服务供手工检查")
    args = ap.parse_args()

    log(f"目标：{args.base}")
    lab = Lab(args.base)
    try:
        health = lab.call("GET", "/api/v1/health")
        log(f"健康检查通过：{health}")
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        log(f"健康检查失败：{exc}")
        log("后端未起或端口不对（应为 8000）。当前演示走 mock，不阻塞前端。")
        return 2

    code = 1
    try:
        code = run(lab)
    except AssertionError as exc:
        log(f"FAIL 断言未通过：{exc}")
        code = 1
    except Exception as exc:  # noqa: BLE001
        log(f"ERROR {type(exc).__name__}: {exc}")
        code = 1
    finally:
        out = ROOT / "evidence" / "integration"
        out.mkdir(parents=True, exist_ok=True)
        path = out / f"run-{dt.datetime.now():%Y%m%d-%H%M%S}.log"
        path.write_text("\n".join(log_lines) + "\n", encoding="utf-8")
        log(f"日志：{path.relative_to(ROOT)}")

    if args.serve:
        start_static()
        try:
            input("按回车结束（静态服务随进程退出）…")
        except EOFError:
            pass
    return code


if __name__ == "__main__":
    sys.exit(main())
