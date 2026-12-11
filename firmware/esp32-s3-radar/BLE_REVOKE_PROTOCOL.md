# Gravity BLE 撤销协议 v2

适用于一台 Radar Host A 和一台 Beacon B。配对模式沿用 BLE Legacy Advertising 和现有 HTTP 设备接口。一次部署需给 A/B 配置同一把高熵随机 16 字节配对密钥，A 另配置 B 的 16 字节后端会话 Token，B 通过串口 SET 使用同一 Token。密钥、Token 必须非零且不同。示例宏见 `include/ble_pairing.example.h`。实际值放入被忽略的本地头文件。含密钥的固件、串口输入记录与详细本地配置应按凭证管理。

## 广播格式

完整 AdvData 为 31 字节。无扫描响应。Company ID 0xffff 用于测试。

| 字节偏移 | 长度 | 值或算法 |
| --- | ---: | --- |
| 0–2 | 3 | Flags AD，02 01 06 |
| 3–6 | 4 | 1B FF FF FF，长度、Manufacturer Specific Data 类型、Company ID |
| 7–9 | 3 | 47 52 02，即 GR 和版本 2 |
| 10 | 1 | 01 ACTIVE，02 REVOKE |
| 11–14 | 4 | 非零无符号 generation，大端序 |
| 15–30 | 16 | HMAC-SHA256 的前 16 字节。消息为字节 0–14 拼接会话 Token 原始 16 字节，密钥为配对密钥 |

A 对长度、头部、类型、代次和完整标签逐项校验，标签按固定长度比较。设备身份来自密钥和会话上下文。广播不携带明文 Token 或密钥。A 配置配对后只走 v2；无配对配置的 A 保留 v1 扫描。新版 B 缺少配对配置会拒绝 SET。默认无凭证构建只能用于验证安全启动，双板联调需要匹配的配置。

## CLEAR、乱序与重启

1. B 每次开始新 SET 时先将递增 generation 写入 NVS。计数耗尽或写入失败则拒绝启动。正常广播标称间隔 200 ms。CLEAR 停止 ACTIVE，切换为同代 REVOKE，标称间隔 100 ms，持续约 6 秒。实际发射和接收次数取决于控制器与射频条件。期间 SET 仅保留最后一次，待窗口结束再启动；再次 CLEAR 会取消排队的 SET。
2. A 配对扫描任务独立于同步 HTTP，以约 2 秒一轮被动扫描，接受重复广播并取原始载荷。有效撤销先清空本地租期并唤醒 LED 任务，再写 NVS。旧 HTTP 响应须通过请求序号和当前代次检查。测量关灯延迟时以首个被 A 接受的撤销帧为起点，另行记录 B 命令到 A 收包的无线延迟。
3. A 保存见过的最高代与最高撤销代。低代帧、已撤销代的 ACTIVE、重复撤销均无法重新开启输出。同代且尚未撤销的 ACTIVE 可以重复形成新观察；协议不能区分这类有效帧的录制重放与 B 的正常重复广播。A 重启后从关闭开始，拒绝沿用重启前活跃代的观察，需要在 B 重新 SET。B 重启后等待 SET。双方需保留各自的 NVS 计数状态。
4. A 通过现有 `POST /api/v1/device/events` 和 `X-Device-Token` 上报。观察带 generation，设备响应中的 paired_match 绑定本次会话。撤销请求为 `{"events":[],"revocation":{"token":"<会话 Token>","generation":7}}`。示例代次 7。后端迁移 008 保存 Host 和会话维度的代次，旧观察与重复撤销按序处理。相同代次的 revocation_generation 回执确认同步完成。断网时保留撤销记录，重连后重试；A 重启也可重发最近撤销。永久错误排除后使用 RESUME。
5. 整个撤销窗口都丢失时，A 无法判断停播原因。A 上的已有有效反馈由独立输出任务按原定单调时钟截止时间关闭。没有更新的有效回执，网络失败不会延长租期。实板需分别验收成功收包时的快速关断，以及完全漏收时的 TTL 关断。

实现入口为 `BleRevocation.cpp`、`BlePairing.cpp`、`BleBeacon.cpp`、`BleScanner.cpp`、`PhysicalFeedback.cpp` 与 `MainStateMachine.cpp`。测试与验收记录见 [测试报告](PHYSICAL_FEEDBACK_TEST_REPORT.md)。
