# 前端接后端 · 操作手册（岗位 C）

> 目标：把页面从「浏览器内 mock」切到「真的读写后端」，并让用户在正式版本里看到真实数据。
> 结论先说：**前端不用改代码**，只差后端能跑起来 + 一个 `.env.local`。

## 代码库地址（全队共享）

- 主仓库主页：<https://github.com/di4bianjie/gravity>
- 主仓库 Clone 地址（HTTPS）：`https://github.com/di4bianjie/gravity.git`

```bash
# 队员 clone 自己的 Fork
git clone https://github.com/<你的用户名>/gravity.git
```

> 私有库需授权账号；无 GitHub 权限时，用交付包中的 `第四边界_代码库.bundle` 离线还原完整 Git 历史。

---

## 0. 先确认后端在哪（这一步现在卡着）

我本地这份 `main`（`34f20d4`，11-15）里，`backend/` 只有一个 README，写着：

> 状态：**待并入**（集成提交包尚未收到）

也就是说 B 的代码要么在别的分支/PR，要么在我拉不到的新提交里。**先花 30 秒确认**：

打开 <https://github.com/di4bianjie/gravity/tree/main/backend>，看有没有这些东西：

| 看到什么 | 说明 | 下一步 |
| --- | --- | --- |
| 只有 `README.md` | B 的包还没合并进 main | 走「情况 A」 |
| 有 `app/`、`requirements.txt`、`test_service.py` | 已经合并了 | 走「情况 B」 |
| 有 PR 但没合并 | 在 B 的分支上 | 让他先合，或把包发你 |

**情况 A（包还没进 main）**：直接找 B 要三样——`源码压缩包`、`requirements-lock.txt`、`.env.example`。
拿到后解压到本机任意目录（比如 `D:\git\backend`），走第 1 步。

**情况 B（已经在 main）**：`git pull` 后 `backend/` 就是完整代码，走第 1 步。

---

## 1. 把后端跑起来（本机 8000 端口）

```bash
cd backend

# 建虚拟环境（第一次）
python -m venv .venv
.venv\Scripts\activate          # Git Bash 里是 source .venv/Scripts/activate
pip install -r requirements.txt   # 有 lock 文件就用 lock

# 按 B 的启动命令起服务（端口写死 8000）
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

**验收（必须过）**：

```bash
curl http://127.0.0.1:8000/api/v1/health
# 期望：{"status":"ok"} 之类，HTTP 200
```

起不来就看：是不是 `app.main:app` 路径不对（问 B 要入口名）、端口被占（`netstat -ano | findstr 8000`）。

---

## 2. 给前端配地址（只改一个文件）

在 `web/` 下新建 `.env.local`（**不进版本库**，`.gitignore` 已忽略）：

```ini
# 本机后端
VITE_API_BASE=http://127.0.0.1:8000

# 如果后端在别人电脑（校园网），换成那台机器的 IP
# VITE_API_BASE=http://10.198.119.17:8000

# 如果留空：开发态走同源 /api/v1，由 vite 代理转到 GRAVITY_API_TARGET（默认 127.0.0.1:8000）
```

要点：

- **只填 origin**，不要带 `/api/v1`、不要带结尾斜杠；
- 换成别人电脑的 IP 时，还要让 B 把前端地址加进后端的 `GRAVITY_ALLOWED_ORIGINS`，否则浏览器跨域会被拦。

---

## 3. 先体检，再开页面（别跳过）

```bash
cd web
npm run check:api -- --base http://127.0.0.1:8000
```

它会检查五项：服务可达、版本号、CORS、401 行为、`/radar` 形状。**五项全过再往下**，全过才算「接上了」。

---

## 4. 用 live 模式跑

```bash
npm run dev:live      # 读 .env.live 里的 VITE_DATA_MODE=live，端口还是 5180
```

然后按这个顺序点一遍（哪一步不对就停在哪）：

| 步 | 动作 | live 下应该看到 |
| --- | --- | --- |
| 1 | 打开 `/login`，注册一个新账号 | 真的写进后端；换浏览器还能登 |
| 2 | 登出、再登录 | 令牌 1 小时有效；刷新页面不掉登录 |
| 3 | 填兴趣标签 + 「我在找 / 我能帮」 | 保存后刷新还在（说明落库了） |
| 4 | 进雷达 | 节点来自后端；右栏 `method`/`signal` 是后端给的，不是前端算的 |
| 5 | 页面底部「演示开关」 | **live 下不该有这排开关**；如果有，见第 5 节 |

判断依据：右上角角标。`live` 且后端返回真实节点时**不显示**「模拟数据」；后端给的是演示节点时会显示「后端演示节点」。

---

## 5. 删掉 mock（分三档，建议第 2 档）

代码里只有一个分叉点，在 `web/src/App.jsx:109`：

```js
if (mode !== 'live') return createMockApi();
```

mode 来自 `VITE_DATA_MODE`。所以「删 mock」有三档：

### 第 1 档 · 只改默认（最轻，今天就能做）

`package.json` 里 `build` 改成走 live，正式产物永远连后端：

```json
"build": "vite build --mode live"
"build:dev": "vite build"
```

好处：一行改动，`npm run dev` 仍可离线演示，正式包不会出现假数据。
**中期演示、评审离线看的时候还能跑**——这点很重要。

### 第 2 档 · 生产环境强制真实（推荐）

在第 1 档基础上，再加两道保险：

1. `App.jsx` 里改成：生产构建且没配地址时**直接报错**，不静默退化成 mock；
2. 把「演示开关」（`.demo-bar`）与相关分支用 `import.meta.env.DEV` 包起来，生产包里不渲染；
3. 删掉右栏那句「后端判定 ≥ 0.20」的 mock 口径文案，改成真实阈值。

改动约 30 行，`npm run build` 能过就说明干净。

### 第 3 档 · 彻底删掉 mock（你原话）

删 `src/api/mockApi.js`、`src/interest/matchTypes.js` 里的本地分类器、演示开关组件、
以及 README 里所有 mock 说明。

**我不建议现在做**：真后端一旦连不上（换网络、B 重启机器），你连演示都跑不了，
游园会现场也没有兜底。等 live 稳定跑过一周、或者比赛结束后再删。

---

## 6. 报错对照

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 页面全空、控制台 `缺少 VITE_API_BASE` | `.env.local` 没建或没重启 | 建文件 → 停掉 `npm run dev:live` 重开（Vite 只在启动时读 env） |
| `Failed to fetch` / CORS | 后端没放行前端 origin | 让 B 加 `GRAVITY_ALLOWED_ORIGINS=http://127.0.0.1:5180` |
| 401 一直弹回登录 | 令牌过期或 sessionStorage 被清 | 重新登录；查后端令牌有效期是不是 1 小时 |
| 雷达一直「没有可见节点」 | 后端没数据 / 阈值太高 / 字段名不对 | 先 `curl .../api/v1/radar` 看原始返回，再对 `web/docs/BC接口核对.md` |
| 保存标签没报错但刷新就没了 | 后端写接口 200 但没落库 | 这是最坑的一种：查后端是不是「假成功」，前端不做本地兜底是故意的 |
| 构建时报 `缺少 VITE_API_BASE` | 生产包没有代理，必须显式地址 | 在 `.env.live` 里写死后端地址，或构建时注入 |

---

## 7. 现在这台机器上能做什么

后端包一到手，我就能在这台机器上把整条链路跑通并留证：

1. 起后端（8000）→ `curl /health`；
2. `npm run check:api` 五项；
3. `npm run dev:live` 起前端，用真实账号注册/登录/填标签/看雷达，截图；
4. 按第 2 档改代码，`npm run build` 过一遍；
5. 出一版 PR（`feat(web): 接入真实后端并下线 mock`）。

前提只有一个：**后端源码能在这台机器上跑起来**（Python + 依赖能装）。
包给我、或者告诉我解压到哪，我就开始。
