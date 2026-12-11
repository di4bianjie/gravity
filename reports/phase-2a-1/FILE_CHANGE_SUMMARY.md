# Gravity 文件变更清单 · Phase 2A-1

本地分支 `feat/gravity-phase-2a-1`，开发基准 `41d3d39c1662286a1a9da6a892c1fb86d122cc19`。以下文件留在独立 worktree 供审核。

| 变更 | 文件 | 内容 |
| --- | --- | --- |
| 修改 | `backend/app.py`、`backend/schemas.py` | 保留设备路由和认证头，分发三个严格请求模型，添加配对及 CLEAR 回执。解绑和发现撤回触发受管撤权。 |
| 新增 | `backend/device_v2.py` | 精确授权、持久代次、事件收据、原始 TTL、历史 CLEAR 和离线短期配发逻辑。 |
| 修改 | `backend/discovery.py`、`backend/matching_service.py`、`backend/matching_api.py`、`backend/security.py` | 复用评分并增加精确设备作用域，限制 v1 写入受管会话，保留 v1 与 ACK 流程，检查测试主机凭证期限。 |
| 修改 | `backend/database.py` | 校验迁移编号和实际结构，协调 Sprint 5 `008` 并在同一事务中迁移与校验。 |
| 新增 | `backend/migrations/009_device_pair_sessions.sql` | 新增配对、会话历史、v2 收据元数据和测试凭证期限四张表及相应索引。 |
| 新增 | `backend/operator_pair.py` | 限定在隔离目录内人工发放和撤销短期凭证。 |
| 修改 | `backend/Dockerfile` | 在现有镜像构建清单中加入应用所需的新模块。 |
| 修改 | `backend/tests/test_matching_http.py` | 对齐迁移终点版本。保留旧库升级、故障回滚、外键与完整性断言。 |
| 新增 | `backend/tests/test_phase2a_device.py`、`backend/tests/test_phase2a_migration.py` | SQLite 实事务、HTTP/TCP、幂等与并发、兼容回归和隔离副本迁移。 |
| 新增 | `reports/phase-2a-1/` | 六份审查文档、测试日志、基准 SHA 及 Sprint 5 报告与哈希清单。 |

`backend/migrations/008_messages.sql`、原工作区的 `008_device_revocation.sql`、`web/`、`backend/frontend/` 和 `firmware/` 未修改。虚拟环境、临时数据库、备份与凭证文件不属于交付补丁。
