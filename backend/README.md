# Gravity B 岗后端 v0.5.0

本目录交付账号、个人学习空间、公开资料与交流、设备接口及兴趣／技能互补／学术问题／项目组队四类匹配。本分支加入 Phase 2A 设备观察与 CLEAR，数据库版本为 9，规则版本为 nearby-rules-v1。配对接口和隔离 HTTPS 验证见 [Phase 2A 协议](../reports/phase-2a-1/PROTOCOL_V1_V2_CONTRACT.md)。实物结论及未通过项目见 [证据索引](../reports/phase-2a-3-1/EVIDENCE.md)。

旧版开发和验证记录见文末。这里的安装步骤使用本地依赖及 SQLite，公网部署版本由部署方单独确认。

## 新电脑安装与启动

需要 Windows、PowerShell 7、Python 3.12。以下命令均在仓库的 `backend` 目录执行。

```powershell
.\setup.ps1
.\start.ps1
```

服务入口为本目录 `app.py` 中的 `app`。需要前台运行时，在 backend 目录执行 `.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000`；不使用仓库原占位示例中的 `app.main:app`。

如果找不到 Python，向 `setup.ps1 -PythonPath` 传入本机 Python 3.12 解释器的完整路径；安装过程需要下载 `requirements-lock.txt` 中的依赖。已有兼容 wheel 缓存时，可用 `-Wheelhouse` 指定缓存目录，不要复制别人的 `.venv`。

启动脚本固定使用 8000 端口；若占用，先核实进程归属，再由相应服务维护者处理，不改为 8001。脚本以隐藏窗口方式启动，正常启动后可打开：

- [健康检查](http://127.0.0.1:8000/api/v1/health)
- [Swagger 接口文档](http://127.0.0.1:8000/docs)
- [账号联调示例](http://127.0.0.1:8000/account-demo/)
- [四场景匹配示例](http://127.0.0.1:8000/account-demo/matching-demo.html)

在账号示例自行注册虚拟测试账号，不提供预置密码。无真实附近观测时，新匹配模式不显示虚拟雷达节点。`tests/ui_check_server.py` 仅供合成数据 QA，不能作为设备发现或硬件送达证据。

停止本目录服务并保留数据：

```powershell
.\stop.ps1
```

首次启动会建立 `.local/gravity.sqlite3`，连续执行迁移至版本 9。旧库升级、备份和回滚约束见 [009 迁移报告](../reports/phase-2a-1/DATABASE_MIGRATION_REPORT.md)。附件、运行日志和进程信息也保存在 `.local/`，均不应提交。

## 配置与前端接入

| 配置 | 默认值与作用 |
| --- | --- |
| `GRAVITY_DB` | 本目录 `.local/gravity.sqlite3`；启动脚本拒绝目录外的数据库，首次试用前检查遗留环境变量 |
| `GRAVITY_ALLOWED_ORIGINS` | 默认允许 localhost／127.0.0.1 的 5173 和 5180；额外来源使用逗号分隔的完整协议、主机和端口，不带路径或末尾斜杠，不支持 `*` |
| `GRAVITY_MATCHING_VERSION` | `rules`；切换为 `legacy` 后重启可统一使用旧 Jaccard 算法，保留新增档案 |
| `GRAVITY_MATCH_THRESHOLD` | `0.20`，兴趣通道严格大于此阈值 |
| `GRAVITY_RADAR_DEMO` | 默认 `0`；只在 legacy 模式显式开启时提供旧虚拟雷达演示 |

`.env.example` 只列出公开配置示例，不包含真实凭据；本项目不会自动读取 `.env` 文件。可在当前 PowerShell 窗口用 `$env:GRAVITY_MATCHING_VERSION = 'legacy'` 等方式设置对应变量，再启动服务。

同机示例使用同源地址。队友跨电脑访问时，使用后端电脑实际可达的 IPv4 地址与 8000 端口；另一台电脑不能把 `127.0.0.1` 当成后端地址。前端独立运行时，将其真实来源加入 CORS 配置后重启。脚本不会更改防火墙，也不提供公网部署。

`frontend/` 内的 `auth-api.js`、`study-api.js` 和 `matching-api.js` 是调用参考，HTML 页面用于联调。用户接口使用 Bearer，设备接口使用 X-Device-Token。接口字段、权限和错误码见 [OpenAPI 快照](docs/openapi.json)、[接口一页说明](docs/接口一页说明.md)与 [实施与接口说明](docs/实施与接口说明.md)。没有修改团队 `web/`；独立的一键连接模块未纳入本次交付。

团队接口契约第 3.1～3.9 项的 B 岗答复见 [接口契约答复](docs/B接口契约答复.md)。当前实现与前端草案存在路径、时间单位、用户 ID 类型和默认算法差异，须由 A/C/E 联合确认后接入；本次提交不代表团队已签收接口。

## 数据保护与兼容边界

新安装不会导入旧电脑的账号或学习数据。本次不执行旧数据库迁移。如日后确需迁移，应先停写，使用 `backup_data.py create` 为数据库和附件建立一致快照，再用 `restore` 恢复到不存在的新目标，核对后才启用。

v0.4.0 程序不能直接读取版本 7 数据库；算法回退使用本版的 `legacy` 开关，不要让旧程序打开升级后的数据库。快照、真实附件和凭据不交到 GitHub。

## 验证

完成安装后执行：

```powershell
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -v
.\.venv\Scripts\python.exe -B test_service.py
node --test tests/auth-client.test.mjs tests/study-client.test.mjs tests/matching-client.test.mjs
.\.venv\Scripts\python.exe -B matching_http_check.py
.\.venv\Scripts\python.exe -B study_http_check.py
.\.venv\Scripts\python.exe -B smoke_test.py
.\.venv\Scripts\python.exe -B -m pip check
```

Node.js 只用于 JavaScript 测试，页面和后端运行不需要 Node 构建。HTTP 检查使用系统分配的临时端口和临时合成数据库，结束后自动清理，不替换 8000 服务。自动化通过不代表正式前端、跨电脑或真实硬件通过。

新增 `test_service.py` 按团队教材的 API-01～06 检查非法主机、两条观察、重复上报、撤回、观察窗口和会话过期，另检查三种授权撤回顺序；分别运行 rules、legacy 两种模式。它通过 TestClient 调用真实接口与临时 SQLite，不经过 TCP 或真实硬件；本次实际结果单独记录，不能由历史测试结果代替。

上传版将 matching_http_check.py 新生成的 OpenAPI 和性能结果写入忽略的 `.local/check-results/`，避免运行检查时覆盖 `docs/` 的历史证据；业务源码未改变。

- [2026-11-14 历史开发与验证记录](docs/开发与验证记录.md)：保留原始结果和引用证据，日志属于测试证据，并非真实用户服务运行日志。
- [2026-11-15 本轮交付验证](docs/本轮交付验证.md)：以本次实际检查为准，不把历史结果写成重测结果。
- [2026-11-16 仓库交付验证](docs/仓库交付验证.md)：本地合入后的 API 验收、撤回顺序、HTTP 与 JavaScript 结果及本轮文件检查。
- [2026-11-19 交付复核](docs/交付复核_2026-11-19.md)：18 项 API/撤回检查、8000 健康检查与锁定依赖复核通过；PR、接口签收、队友复核及 E 合并待完成。

## 文件分工

根目录 Python 文件负责 HTTP 服务、权限、存储、匹配与协议参考；`migrations/` 保存连续迁移；`frontend/` 保存调用示例；`tests/` 保存合成数据测试；`docs/` 保存接口和验证证据。`ble_protocol.py` 只是 BLE 应用载荷编解码参考，不是 ESP32 固件。
