# Gravity Phase 2A-1 · 隔离环境实施报告

| 验收项 | 判断 | 依据 |
| --- | --- | --- |
| 本地后端协议 | **ACCEPTED** | 严格 v1/v2 路由、隔离配对、CLEAR、拒绝越权、原截止时间与丢响应重试经真实 SQLite 和本地 HTTP 验证。 |
| 隔离数据库迁移 | **ACCEPTED** | 空库、官方旧库和 008、两份 Sprint 5 副本均通过，未知结构拒绝，注入失败能完整回滚。 |
| A 板后续适配准备 | **READY** | 本地契约、短期配发和隔离环境已就绪。可开始隔离 HTTPS 适配，证书时间校验 SDK 和实板验收仍待后续批准。 |
| 公网正式接入 | **BLOCKED** | 现有 WorkBuddy 入口的机器访问和同数据卷路由尚未确认。生产密钥、切换及恢复前置条件仍未满足。 |

## 实际开发基准与 Sprint 5 核验

已从 `https://github.com/di4bianjie/gravity.git` 获取 `refs/heads/main`。远端实际 SHA 为 `41d3d39c1662286a1a9da6a892c1fb86d122cc19`，与 Phase 2A-0.1 审计基准相同。工作在独立 worktree `gravity-phase-2a-1`，分支 `feat/gravity-phase-2a-1`。代码和文档保留为本地待审核变更。

原验收工作区 HEAD 为 `fba3424f190f949d3154746f47fa94b4745b10a1`，原主仓库固件合并点为 `408a1f87773eff03c2388f27ce439d157b63278a`。Sprint 5 后续变更和报告在原工作区中包含未提交内容，故该 HEAD 不代表完整 Sprint 5 验收成果。原工作区已保留。两个已验收固件文件的实测 SHA-256 与历史 manifest 一致：

| 镜像 | SHA-256 |
| --- | --- |
| A Host | `d8759876e3c834ee8129fe95dbb37f21964c0d9a4e6be249a19c3ae793d7b15b` |
| B Beacon | `0edcc3c116d3e61d5cc2cf973b4f98379160a2bc41bcda5bb82d4c16274030b0` |

[原验收报告副本](evidence/sprint5/FINAL_REPORT.md) · [A 镜像清单](evidence/sprint5/A-host-manifest.json) · [B 镜像清单](evidence/sprint5/B-beacon-manifest.json) · [原工作区状态](evidence/sprint5/original-worktree-status.log)

## 实际交付

- 维持同一个 `/api/v1/device/events` 和既有设备认证头，对 v1、v2 观察和 v2 CLEAR 分别验证。v2 匹配限定到当前 Host/Beacon。重复事件只复核现有授权和原期限，CLEAR 与代次在同一写事务更新。
- 实现 `009` 增量迁移、两种 `008` 的结构识别、Sprint 5 撤销历史归档及失败回滚。主分支 `008_messages.sql` 和原 Sprint 5 `008_device_revocation.sql` 均保留。
- 实现限定隔离数据库的离线操作员配发。A/B 是两个不同且同意发现的用户所绑定的设备。测试凭证短期、可吊销，数据库仅保存摘要。该流程用于短期人工配发，动态 Session 与正式 KMS 尚未实施。

全量 Python **137 通过、6 失败、0 未执行**。6 项失败全部在原样主分支复现，涉及同秒重复登录、注销或到期失效与 Windows 静态 MIME。新增 32 项均通过。另有 18 项旧接口事务验收和 20 项 JavaScript 客户端回归全部通过。真实回环 TCP 测试证明服务端提交后断连、重试仍只写一条收据。后端协议与隔离迁移的验收结论仅覆盖本地范围。

## 上线前剩余条件

- A 板后续使用经过证书有效期校验的 SDK，在隔离 HTTPS 上验证 CA、域名、有效期和响应限长，然后实测 BLE/TLS 并发、异步回执及本地 CLEAR/TTL。现有库存 SDK 的证书日期问题仍待固件阶段处理。
- 部署方须提供无需浏览器分享参数或 Cookie 的设备 HTTPS 入口，并用配置证据和隔离联调证明其与网页共用同一 FastAPI 服务和数据集。生产还需确认 KMS 或批准的密钥服务、生产快照恢复、兼容回滚和账号会话整改。
- 前端类别映射和 TTL 清理留待后续批准。已有浏览器 API 保持兼容，设备接口与前端会话分离。

本阶段没有修改线上数据库、WorkBuddy、网关、PR、主分支、前端业务代码或 A/B 固件。没有 Push、合并，也未操作 COM、开发板和 eFuse。报告提交后等待审核。

- [协议契约](PROTOCOL_V1_V2_CONTRACT.md)
- [数据库迁移报告](DATABASE_MIGRATION_REPORT.md)
- [回归测试结果](REGRESSION_TEST_RESULTS.md)
- [文件变更清单](FILE_CHANGE_SUMMARY.md)
- [前后端与 A 板对接条件](FRONTEND_BACKEND_INTEGRATION_REQUIREMENTS.md)
