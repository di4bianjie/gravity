# 文件变更 · Gravity Phase 2A-2

主仓库源 SHA `41d3d39c1662286a1a9da6a892c1fb86d122cc19`。本地分支 `feat/gravity-phase-2a-2-https` 的实际开发基线为 `c8659f146cb53dea76236e5f9dd7f9ab08fc90be`。该提交保存 Phase 2A-1 原有未提交成果和 Sprint 5 固件工作区的可提交源码。导入时逐文件记录源工作区与 SHA-256，排除了设备配置和凭证。 [导入清单](evidence/imported-files.json)

| 文件 | 改动 |
| --- | --- |
| `platformio.ini` | 固定 Arduino 包和 Xtensa 工具链，兼容旧的健康检查构建目标。 |
| `src/ApiClient.cpp`、`include/ApiClient.h` | 实现受验证 TLS、独立阶段时限、loopback 测试契约对应的 HTTP 处理，并始终关闭连接。 |
| `src/HostHttp.cpp`、`include/HostHttp.h` | HTTPS 根 URL、请求认证头约束、有边界的响应头和正文读取、`Content-Length`、chunked 和重定向拒绝。 |
| `src/TlsDates.cpp`、`include/TlsDates.h` | Mbed TLS 验证回调补充证书链日期 flags。 |
| `src/HostProtocol.cpp`、`include/HostProtocol.h` | v2 匹配与撤销回执约束、错误区分、观察新鲜度和点灯准入。 |
| `src/HostNetwork.cpp`、`include/HostNetwork.h`、`src/MainStateMachine.cpp` 及对应头文件 | 独立网络任务、一个在途请求、CLEAR 优先、请求修订号和回执隔离。 |
| `src/BleScanner.cpp`、`include/BleScanner.h`、`include/PairCheckpoint.h` | 从 BLE 接收时间计算上传年龄。先失效灯态，再持久提交状态。A 的检查点绑定 Session 和 Pair Key。 |
| `src/PhysicalFeedback.cpp`、`lib/GravityCore/src/GravityCore.h` | 配对 TTL 到期时取消仍在途的反馈请求。共享头文件新增方法只由 Host 调用。 |
| `src/ConfigStore.cpp`、`include/ConfigStore.h`、`src/WiFiManager.cpp` 及对应头文件、`include/secrets.example.h`、`src/main.cpp` | HTTPS、信任根、SNTP 和健康配置。 |
| `tests/host_https.cpp`、`tests/physical_feedback.cpp`、`tests/run_host_https.ps1` | HTTP、配对操作、失败注入和软件输出回归。 |
| `tests/https_lab.py`、`tests/tls_native.cpp`、`tests/run_https_lab.ps1` | 隔离真实 HTTPS、短期配发、故障夹具与同版 Mbed TLS 原生握手对照。 |
| `reports/phase-2a-2/` | 七份报告与构建、测试和哈希证据。 |

从实际基线对比，保护路径包括 `backend/`、`web/`、`src/BleBeacon.cpp`、`src/beacon_main.cpp`、`include/BleBeacon.h`、`lib/GravityCore/src/BleRevocation.*`、`src/FeedbackLed.cpp`、分区设置以及原 A/B 验收镜像。A 的共享头文件增加一个 Host 专用失效操作。B 业务实现未修改。
