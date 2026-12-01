# 后端接入报告（岗位 C · 2026-11-29）

## 结果：接上了，是真的后端

B 的代码包已下载并用你本机跑起来。前端 `live` 模式已实测通过，**没有改一处后端代码**。

### 1. 后端跑起来的事实

| 项 | 值 |
| --- | --- |
| 代码位置 | `D:\git\gravity-main\backend` |
| 版本 | `GET /api/v1/health` → `{"status":"ok","service":"gravity-account-api","version":"0.5.0","matching_version":"rules"}`，HTTP 200 |
| 数据库 | 首次启动自动建 `.local/gravity.sqlite3`（335 KB，已迁移到 v7） |
| 环境 | Python 3.13.12 建 venv + 按 B 的 `requirements-lock.txt` 装依赖；B 写的 `setup.ps1` 硬要 3.12，我绕开了（代码本身兼容） |
| 端口 | 8000（B 写死，没改成 8001） |

### 2. 五项体检：5/5 通过

```
✓ 服务在线，version=0.5.0
✓ CORS 放行 http://127.0.0.1:5180   ← B 的默认配置本来就含 5180，不用改
✓ 未带令牌访问 /me 返回 401
✓ 查重接口返回 {username: boolean}
✓ 未带令牌访问 /radar 返回 401
```

体检脚本提示「版本不是 0.3.0」——我另外逐条比对了 v0.5.0 的 `openapi.json` 和前端调用：

| 前端调用 | v0.5.0 是否存在 |
| --- | --- |
| `POST /api/v1/auth/register` | ✓ |
| `POST /api/v1/auth/login` / `logout` | ✓ |
| `GET /api/v1/users/check` | ✓ |
| `GET,PUT /api/v1/me` | ✓ |
| `GET /api/v1/radar` | ✓ |
| `PUT /api/v1/consent` | ✓ |

字段也对得上：`user_id` 整数、`score` 0–1 数字、`last_seen` 秒、`rssi` 整数、`signal="observed"`、`ttl_seconds` 0–60。前端那个严格的校验器不会报错。

### 3. 真实操作验证

1. **注册**：用页面注册了 `c_live_1129`，后端回「账号已创建」——真的写进了 SQLite
2. **登录**：右上角出现 `c_live_1129` 胶囊
3. **刷新 F5**：还认得人（登录态靠 `/me` 恢复）
4. **雷达页**：角标显示「**正式接口 · /api/v1**」，文案变成「相似度由服务端算，页面只按它排序」——**不再有「模拟数据」**

截图在 `_tmp/livecheck/`（03c-after-login.png、05-radar.png）。

### 4. 雷达为什么是空的

这是 B 的设计，不是 bug：`GRAVITY_RADAR_DEMO=0`（默认），没有设备上报时不显示虚拟节点。
页面上也写明白了：「真实节点需要在设备旁观测到对方广播，没有硬件时，请暂时靠 GRAVITY_RADAR_DEMO 打开演示。」

**想让雷达亮起来，得等 A 的 ESP32 通过 `POST /api/v1/device/events` 上报。**

### 5. 已经关掉的模拟数据

提交 `0094ffa feat(web): 正式构建强制走真实后端，禁止退化成 mock`：

- `npm run build` → 改为 `vite build --mode live`，正式包永远连后端
- `main.jsx` 加守卫：生产构建强制 live，即使有人把 `.env.local` 写成 mock 也不出假数据
- `npm run build:dev` 保留离线演示能力（中期演示用）
- 已推送到 Fork，PR #1 现在 **7 次提交**

### 6. 以后怎么自己跑

```bash
# 终端 1：后端（当前已经开着，别关）
cd D:\git\gravity-main\backend
.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000

# 终端 2：前端
cd D:\git\fix\web
npm run dev:live
```

浏览器打开 <http://127.0.0.1:5180>。`.env.local` 已配好 `VITE_API_BASE=http://127.0.0.1:8000`（不进版本库）。

### 7. 还没做的

- 硬件上报没接 → 雷达暂时空（等 A）
- B 的服务只在本机，跨电脑访问要用他的 IPv4，并让他改防火墙 / CORS
- PR #1 还没合并（等 E 用 Create a merge commit）
