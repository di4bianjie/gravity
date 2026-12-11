# Gravity Phase 2A-2 · 实施与验收

| 验收项 | 结论 |
| --- | --- |
| A 板 HTTPS 软件实现 | **ACCEPTED** |
| TLS SDK 软件级验证 | **ACCEPTED** |
| 固件协议回归 | **ACCEPTED** |
| A/B 固件构建 | **ACCEPTED** |
| 实板测试准备 | **READY**，待批准烧录和配发当次隔离证书及凭证 |
| 实板 HTTPS 安全验收 | **NOT TESTED** |
| 公网正式接入 | **BLOCKED** |

开发在独立 worktree `gravity-phase-2a-2-https` 及分支 `feat/gravity-phase-2a-2-https` 进行。主仓库基准 `41d3d39c1662286a1a9da6a892c1fb86d122cc19`。本地快照 `c8659f146cb53dea76236e5f9dd7f9ab08fc90be` 完整纳入 Phase 2A-1 的未提交开发成果和 Sprint 5 固件基线，同时保留原工作区和原 A/B 验收镜像。实际开发修改留待本地审核。

## 实施结果

- A 使用独立网络任务，支持 HTTPS、CA 与 DNS 主机名验证、证书日期校验、SNTP 门控、有界 HTTP 解析、分块响应和指数退避。网关 HTML 和应用认证错误分开处理，重定向停止。HTTPS 没有自动 HTTP 回退。
- Arduino-ESP32 2.0.17 的全局 SDK 保留。A 在 Mbed TLS 的认证验证过程中为证书链增加日期 flags。原生同版本软件真实握手确认可信证书成功，错误 CA、错误域名、过期、未来和未同步时间均被拒绝。目标 Xtensa ELF 提供链接证据，实体设备还未执行。
- A 兼容 Phase 2A-1 的观察、幂等与 CLEAR 回执。有效 CLEAR 立即失效旧灯态，单调 TTL 独立运行。A 先提交 NVS 检查点再开放新代上传和撤销补报。B 广播与 WS2812 驱动业务源码未改。Session 继续使用人工短期配发，生产 KMS 和自动轮换未实施。

## 测试结果与边界

- 本地真实 HTTPS 实验 5 项通过、0 失败、0 跳过，包含原生 Mbed TLS 七个证书检查子场景。响应丢失后原样重试保持一条 SQLite 收据且不刷新 `seen`。v2 CLEAR 后雷达清空。
- 固件软件回归 227 个既有或扩展断言通过，新增 Host HTTPS 5 组通过。GPIO/RMT 测量使用软件替身。`gravity_host`、`gravity_beacon`、`esp32-s3-devkitc-1`、`gravity_wifi_only` 均完成构建，并额外覆盖启用配对的 A 构建。
- Phase 2A-1 后端重跑 143 项，137 通过、6 失败、0 跳过。失败的六项与原基线一致，分别涉及既有账号会话和 Windows JavaScript MIME。关键 rules/legacy 业务验收另有 18 项通过。
- 实体 A 的 TLS、Wi-Fi/BLE 共存、物理灯态及掉电、内部堆、最大连续块、任务水位、复位与 610 秒/2 小时/100 次握手均待下一阶段。公网域名、平台认证及正式 Session 仍未验收。外置测试网络须提供 DNS、可信时间、测试 CA 和短期人工配发。

操作限于本地。未使用 COM，未烧录或修改 B 业务固件，未修改 eFuse、Secure Boot 或 Flash Encryption。未接触生产数据库、WorkBuddy 或公网网关，未推送、合并或创建 PR。阶段完成后等待实板批准。

- [TLS SDK 软件验证](TLS_SDK_VALIDATION.md)
- [隔离 HTTPS 对接](HTTPS_INTEGRATION_REPORT.md)
- [固件软件回归](FIRMWARE_REGRESSION_RESULTS.md)
- [构建和内存](BUILD_AND_MEMORY_REPORT.md)
- [文件变更](FILE_CHANGE_SUMMARY.md)
- [双板实物计划](DUAL_BOARD_ACCEPTANCE_PLAN.md)
