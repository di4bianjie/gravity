# 固件软件回归 · Gravity Phase 2A-2

Windows 原生编译运行与固件共用的核心逻辑，GPIO/RMT 和任务通知使用已有测试替身。测试执行了驱动适配器的代码路径，时钟与实体灯珠由软件模拟。ESP32、空口、COM 和实体 RGB 没有参与。

| 套件 | 通过 | 失败 | 范围 |
| --- | ---: | ---: | --- |
| 共享离线核心 | 49 | 0 | 事件序列化、原样重试、HTTP 分类、TTL、钟回绕、Beacon 租期 |
| BLE 基础回归 | 45 | 0 | BLE 帧、RSSI 去重、Session 字节、队列、不同 Beacon 隔离 |
| BLE v2 撤销 | 21 | 0 | HMAC 独立向量、正确和错误 Session、代次、CLEAR、重启和撤销协议 |
| 物理反馈软件替身 GPIO | 52 | 0 | RGB 安全状态、期限、重复与迟到回执、断网、驱动失败重试 |
| 物理反馈软件替身 WS2812 | 60 | 0 | 同上，加 RMT 色帧和绿闪相位、认证失效、TTL 优先 |
| 新增 Host HTTPS 协议 | 5 组 | 0 | URL、HTTP 状态和类型、正文边界、framing、精确回执、重复和过期观察、持久化故障注入 |

[实际固件软件测试日志](evidence/firmware-regression.log)

## 原有行为的回归证据

- **阻塞中的本地安全状态。** 网络请求由 `gravity_net` 执行，BLE 扫描和 RGB 输出使用独立任务。BLE 收到有效 CLEAR 先失效反馈与回执，再写 NVS。TTL 仍使用 `esp_timer_get_time()`。配对 TTL 到期时也取消仍在途的成功回执，即使它属于同一代。测试验证 CLEAR 或 TTL 已经熄灯后，延迟的回执无法复亮。
- **回执与积压。** 成功观察须包含一致的 `paired_match`、`accepted`、TTL 和灯态字段。只有当前 BLE 代次、未过 10 秒新鲜度窗口且实际新接受的正向观察能点灯。设备在同一个待发项目内保留 ID、RSSI、Token 和请求体。旧 CLEAR 只能确认对应代次，当前代的灯态不由 CLEAR HTTP 回执驱动。
- **持久化与重启。** 每个 A 的检查点按 Pair Key 和 Session 绑定保存，以单一 u64 同时记录最高代和撤销代。先提交 NVS，再发布可上报观察或待补报 CLEAR。NVS 不在扫描共享锁内执行，提交仍在 BLE 回调中同步完成。写失败保持安全状态，重启时拒绝直接恢复已保存的旧 ACTIVE。已保存 CLEAR 会在新开机后按原代重试。真实 NVS 掉电窗口、提交延时和 BLE 调度在下一阶段测量。
- **后端关键原有业务。** 已重跑 143 项 Python 测试，137 通过、6 失败、0 跳过。比较失败用例集合，与 Phase 2A-1 的六项基线完全一致，涉及账号会话和 Windows 静态 JS MIME。Phase 2A-1 的 23 项设备与 9 项迁移测试通过。本轮未改后端源码。rules/legacy 关键业务专项另有 18 项通过。 [后端全量日志](evidence/backend-unittest.log) · [关键业务专项](evidence/backend-key-business.log)
