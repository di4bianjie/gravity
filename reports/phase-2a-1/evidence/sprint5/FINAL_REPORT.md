# Gravity Sprint 5 双板验收

本复制件已脱敏。可提交的日志和原件哈希见[证据索引](../../../phase-2a-3-1/EVIDENCE.md)。

**NOT ACCEPTED：仍存在失败、未执行或无法验证的项目。**

**A 板 RGB 实体反馈专项 9/9 通过，目视功能缺陷关闭。** 观察者直接确认了红、绿、蓝、稳定绿闪、关灯以及真实匹配、TTL 和 CLEAR 时的光输出。GPIO48 对实板灯珠的功能控制、WS2812 兼容驱动和 GRB 色序已验证。准确器件料号及对应实板 PCB/BOM 仍未确认，供电电压未实测。原始硬件参数要求仍有未完成项，Sprint 5 总体状态保留为 **NOT ACCEPTED**。人工目视验收明细（原件：`RGB_HUMAN_VISUAL_ACCEPTANCE.md`） · 原始硬件分析（原件：`PHASE_01_DUAL_BOARD_HARDWARE_ANALYSIS.md`）

## 实测结果

| 项目 | 结果 |
| --- | --- |
| A 板 Radar Host | COM7，USB/eFuse MAC `[device-id]`，ESP32-S3 v0.2，16 MB Flash / 8 MB PSRAM。最终运行 `gravity_host` v2 |
| B 板 BLE Beacon | COM8，USB/eFuse MAC `[device-id]`，ESP32-S3 v0.2，16 MB Flash / 8 MB PSRAM。最终运行 `gravity_beacon` v2，BLE 独立观察地址 `[device-id]` |
| 广播、扫描、HTTP 与匹配 | Windows 被动观察和 A 实板均验证 B 的认证广播。后端实际收到代次及 RSSI，并返回配对匹配和 TTL |
| RGB 驱动与光输出 | A 独立测试完成 GPIO48 的 RMT 初始化、复初始化及红、绿、蓝和关闭帧。原实板运行采到 13 个适配器状态边沿，半周期中位数 0.547 秒。人工目视确认三色、绿闪及完全熄灭 |
| TTL | B 自然停播约 61.016 秒后，按末次被接受观测的 TTL，A 驱动报关闭，后端匹配归零 |
| CLEAR | 在线时 A 在 0.110 秒接收，0.250 秒同步后端并报告驱动关闭，B 在 6.016 秒结束撤销广播。离线 CLEAR 已本地生效并在复网后补传 |
| 异常 | HTTP 401、后端明确无匹配、后端不可达、Wi-Fi 断开及重连、A 自动重启和旧代拒绝均实测。恢复后新代可重新匹配 |
| 长跑 | 610.0 秒，301 轮扫描，280 轮有效，287 条唯一事件全部 HTTP 200 且配对成功，上传失败和异常重启均为零 |
| 原有回归 | 共享核心 49/49，BLE v1 45/45，BLE v2 21/21，GPIO 51/51，WS2812 59/59，后端 Python 118/118，JavaScript 客户端 20/20 |

A 串口（原件：`test-results/A-serial.log`） · B 串口（原件：`test-results/B-serial.log`） · BLE 空口（原件：`evidence/BLE/windows-observer.log`） · HTTP 与匹配（原件：`test-results/HTTP-test.log`） · [TTL](../../../phase-2a-3-1/evidence/sprint5-TTL-test.log) · [CLEAR](../../../phase-2a-3-1/evidence/sprint5-CLEAR-test.log) · [网络异常](../../../phase-2a-3-1/evidence/sprint5-network-test.log) · [610 秒](../../../phase-2a-3-1/evidence/sprint5-stability-test.log) · 完整回归（原件：`PHASE_07_REGRESSION_ACCEPTANCE.md`）

## 人工目视复验

| 范围 | 实验与确认 |
| --- | --- |
| R01–R06 | A 使用单状态临时诊断镜像，观察者确认关灯、低亮度红绿蓝、稳定绿闪、灭相全灭及再次关灯。R01 初报的光来自 B；核对观察对象后，A 自动重启复测确认完全熄灭 |
| B01 | 恢复正式 Host 后建立实际后端匹配，观察者确认 A 稳定绿闪 |
| B02 | B 第 10 代自然停播后 60.760 秒，A 报 TTL 到期与驱动关闭。后端随后确认零匹配，观察者确认灯珠持续熄灭 |
| B03 | 第 11 代重新匹配时，观察者确认先有绿闪。CLEAR 后 A 在 0.015 秒记录接收，0.156 秒记录同步，观察者确认灯珠完全熄灭且没有重亮 |

临时诊断只装在 A。复验结束时 A 运行恢复后的原正式镜像，B 继续运行原 Beacon。三项专项业务实验的 BLE、Wi-Fi、设备 API 和规则匹配都走原正式路径。沿用此前的功能回归和 610 秒持续性证据。目视确认及命令（原件：`RGB_HUMAN_VISUAL_ACCEPTANCE.md`） · 本轮业务证据（原件：`test-results/RGB-human-business.log`） · 本轮设备 HTTP（原件：`test-results/RGB-human-HTTP.log`） · A 正式固件恢复（原件：`test-results/RGB-human-A-restore.log`）

## 固件与烧录

| 应用 | BIN 大小 | 实际写入 SHA-256 |
| --- | ---: | --- |
| A Host | 1,543,136 字节 | `d8759876e3c834ee8129fe95dbb37f21964c0d9a4e6be249a19c3ae793d7b15b` |
| B Beacon | 1,104,960 字节 | `0edcc3c116d3e61d5cc2cf973b4f98379160a2bc41bcda5bb82d4c16274030b0` |

两份镜像实际构建成功，未检测到新增编译器警告，esptool 镜像校验通过。每次按 USB 序列号和芯片 MAC 确认目标，应用写入偏移为 `0x10000`。A 先使用最小诊断镜像，再安装正式 Host。B 的初始 v1 缺少本轮的认证撤销，升级 v2 一次。两块板的分区表在测试前后逐字节一致。实际 BIN 和 ELF 留在 Git 忽略的固件构建目录，交付中包含两份镜像清单。独立验收后端及临时热点已结束，最终镜像绑定本次隔离测试配置。

构建及清单（原件：`PHASE_04_DUAL_BOARD_BUILD.md`） · 烧录及串口（原件：`PHASE_05_FLASH_AND_SERIAL_ACCEPTANCE.md`） · 最终分区回读（原件：`evidence/integration/partition-after-verification.txt`） · 网络收尾（原件：`evidence/integration/network-cleanup.log`）

## 修改和故障复测

- Host 的 `PhysicalFeedback`、`FeedbackLed` 和 `MainStateMachine` 加入低亮度 RGB 闪烁、认证拒绝关断及运行统计。 `BleScanner` 增加配对扫描计数。`ApiClient` 兼容当前和旧后端的 Health 服务名。用新增断言复测相位、TTL 优先与认证处理。B 沿用已有 v2 源码。文件清单和协议链路（原件：`PHASE_03_DUAL_BOARD_FIRMWARE_INTEGRATION.md`）
- 修正独立 RGB 探针的 SDK 聚合类型推断后，完成 A 的诊断烧录。首条 B SET 回执超时后，先从真实空口验证广播，再用 STATUS 改进采集。Wi-Fi Direct 关联失败后，改用临时 2.4 GHz 会话。USB watchdog 复位报串口错误后，使用标准 USB 硬复位重测。断网撤销串口标记截断及重启热点绑定失败后，改用代次状态快照与等待地址可绑定的流程，取得真实后端确认。诊断测试（原件：`PHASE_02_RGB_MINIMAL_TEST.md`） · 双板实测（原件：`PHASE_06_REAL_DUAL_BOARD_TEST.md`）
- Windows 初次后端回归有 1 项 JavaScript MIME 错误。在 `backend/app.py` 注册正确的静态 JavaScript MIME 后，用原命令完整复跑，118 项全部通过。回归与失败记录（原件：`PHASE_07_REGRESSION_ACCEPTANCE.md`）

最终分支为 `feat/a-sprint-3-6-acceptance`，HEAD 为 `fba3424f190f949d3154746f47fa94b4745b10a1`。保留初始工作区的未提交内容，Sprint 5 修改和交付报告也留在本地工作区。初始 Git 状态（原件：`evidence/integration/initial-git.txt`） · 最终 Git 状态（原件：`evidence/integration/final-git.txt`） · 远端只读查询（原件：`evidence/integration/remote-heads.txt`）
