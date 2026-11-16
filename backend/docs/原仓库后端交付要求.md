# backend/ · 岗位 B

> 归属：B ｜ 状态：**待并入**（集成提交包尚未收到）

## 并入口径

把集成提交包解到本目录，保持包内结构与本目录一致（不要出现 `新建文件夹/`）。并入手检：

- [ ] 源码可启动：`.venv/Scripts/python -m uvicorn <入口>:app --host 127.0.0.1 --port 8000`
- [ ] `GET /api/v1/health` 返回 200
- [ ] 有 `requirements-lock.txt`（不是只有 `requirements.txt`）
- [ ] 有 `.env.example`，**没有** `.env`
- [ ] 有 `test_service.py`，能跑出 API-01…API-06
- [ ] 未提交 `*.sqlite`

## 端口

**8000**（2026-11-15 会议决定）。启动命令里写死，不要依赖默认值：

```bash
.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## 必须答复的事项

`docs/04_接口契约.md` 第 3 节 9 项待确认。其中 **3.1（`/radar` 还是 `/radar/nodes`）** 会直接导致雷达空白，优先定。

## 边界

- 权限判定只在后端执行：设备归属、会话期限、公开范围、撤回。
- `score` 必须是 0–1 的**数字**，不得返回 `"33%"`。
- 不把「上传被接受」当成「一定有人匹配」。
