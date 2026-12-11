# 本轮归集软件验证

2026-12-11（北京时间）。在独立工作树验证，使用 Python 3.11.7 与 `backend/requirements-lock.txt`、PlatformIO Core 6.2.0，以及本地 Node.js。硬件验收的日期和证据见 [历史验收索引](EVIDENCE.md)。

| 检查 | 本轮结果 |
| --- | --- |
| PlatformIO 设备构建 | `gravity_host`、`gravity_beacon`、`gravity_host_phase3` 三个设备环境通过。兼容环境 `esp32-s3-devkitc-1` 与 `gravity_wifi_only` 也通过。 |
| 固件离线 | 核心 49、BLE v1 45、BLE v2 撤销 21、GPIO 52、WS2812 60 条断言通过。Host HTTPS 的解析、持久化和回执断言通过。 |
| Phase 2A 后端专项 | 32/32（设备 23，迁移 9）。包含两份 Sprint 5 SQLite 副本、正式 008、故障回滚及写锁重试。 |
| 回环 HTTPS | 5/5。使用新建隔离 CA、FastAPI 和 SQLite，验证连接、证书拒绝、入库后断连、原样重试与 CLEAR。 |
| 接口示例 | 观察 200、事件内容冲突 409、CLEAR 200 完整 JSON 均与隔离后端实际响应相符。 |
| 兼容、前端与交付检查 | ASGI 18/18、JavaScript 客户端 20/20。最新主线合入功能分支后，Vite live 构建与 Git 五分支演练通过。Git diff 空白、文档链接、AST 和 JSON 解析通过。 |
| 全量 Python | NOT ACCEPTED。归集分支 137/143，主分支基线 103/111。分支现存失败全部在基线复现。 |

## 全量 Python 对照

主分支基线为 `cbe7afd9b9625f82b0b71e99c0f845ac36cd15a8`。相同锁定依赖复跑。归集分支仍有以下失败或错误，涉及账号会话及 Windows 静态 JavaScript MIME。

- `test_accounts.AccountTests.test_demo_assets_and_health.test_demo_assets_and_health`
- `test_accounts.AccountTests.test_expiry_at_exact_boundary.test_expiry_at_exact_boundary`
- `test_accounts.AccountTests.test_logout_revokes_only_current_session.test_logout_revokes_only_current_session`
- `test_accounts.AccountTests.test_register_login_and_profile_contract.test_register_login_and_profile_contract`
- `test_accounts.AccountTests.test_restart_preserves_account_and_hashes_not_plaintext.test_restart_preserves_account_and_hashes_not_plaintext`
- `test_backend.BackendTests.test_logout_and_login_expiry_are_independent_of_discovery.test_logout_and_login_expiry_are_independent_of_discovery`

基线另外两个失败在归集分支通过。

- `test_matching_http.MatchingHTTPTests.test_migration_idempotent_and_foreign_keys.test_migration_idempotent_and_foreign_keys`
- `test_matching_http.MatchingHTTPTests.test_upgrade_v6_preserves_data_and_failed_v7_rolls_back.test_upgrade_v6_preserves_data_and_failed_v7_rolls_back`

## 公网只读核验

已有候选入口的健康 JSON 返回 `0.5.0`，且 OpenAPI 对设备事件只声明 `Batch`。旧入口健康检查返回 502。魔搭的设备访问与 Phase 2A 部署 SHA 保留 BLOCKED。已验收隔离配置、固件私有配置和线上认证保持原样。
