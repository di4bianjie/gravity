# Gravity 双板实体反馈

## 审计与架构

本机 Git 工作副本为 `gravity-fork-pr`，分支 `feat/a-sprint-3-6-acceptance`，HEAD 为 `6cd32e5`。近次提交包括后端 PR #3 合并（`b349c0c`）及交付记录更新（`6cd32e5`）。任务开始时，Sprint 3.6 固件已在暂存区，初版反馈代码与验收资料在工作区。本轮在该工作区继续开发，保留原暂存区。2026-11-22 查看上游 [Pull Requests](https://github.com/di4bianjie/gravity/pulls?q=is%3Apr)，页面显示 #1–#3 已合并，开放 PR 为 0。历史 [summary.json](../acceptance/sprint-3.6/summary.json) 记录了 600 秒、266 次有效 BLE 扫描和 266 次单事件上传成功。停播后 70 秒和 82 秒的采样均为 0 匹配。

| 开发板 | PlatformIO 环境 | 入口与职责 |
| --- | --- | --- |
| A | `gravity_host` | `src/host_main.cpp` → `MainStateMachine`。BLE 两秒扫描、事件队列、Wi-Fi、HTTP、实体 LED。当前入口 `kHealthCheckOnly=false`。 |
| B | `gravity_beacon` | `beacon_main.cpp` 与 `BleBeacon`。SET 创建新代广播，CLEAR 切换为限时撤销广播，然后停播。 |

两个环境使用 `espressif32@6.13.0`、Arduino、`esp32-s3-devkitc-1` 目标、16 MB QIO Flash、8 MB OPI PSRAM，串口 115200。A 板历史探测确认 ESP32-S3 rev v0.2、16 MB Flash 和 8 MB PSRAM。PlatformIO 板型是构建目标，实物厂商与 PCB 版本仍待确认。桌面 `Hardware_Inventory.md` 只有历史清单和待核对项。

```mermaid
flowchart TD
    B["B 板广播"] --> S["A 板扫描与事件队列"]
    S --> H["HTTP 上报观察结果"]
    H --> P["后端返回匹配与剩余 TTL"]
    P --> C["Host 验证响应与更新租期"]
    C --> D["输出任务驱动 LED"]
    T["单调时钟"] --> D
```

`ApiClient` 通过 `X-Device-Token` 调用 `POST /api/v1/device/events`，流式读取 `backend/discovery.py::accept_batch` 所在路由的响应。`GravityCore::validateReply` 校验反馈数值和字段关系。`GET /api/v1/health` 独立用于健康诊断。

| 层 | 含义 |
| --- | --- |
| 后端快照 | `feedback.match_count`、`feedback.led`、顶层 `ttl_seconds`。`accepted` 表示新接受事件数。重复 `event_id` 不刷新后台观察窗口。 |
| 固件状态 | 解析并保存有效快照和单调时钟租期。启动、续期和清除由状态机处理。 |
| GPIO 输出 | 普通 LED 由高低电平控制，WS2812 由 RMT 发送颜色数据帧。日志记录驱动命令。现场用示波器或逻辑分析仪核对信号并观察实体灯。 |

审计发现暂存的 Sprint 3.6 Host 只记录 `SERIAL_ONLY`。它会在上传前、发出健康检查前、连接断开时及剩余 2.5 秒时清除确认状态。任务开始时，工作区已有普通 GPIO 适配器与初版 TTL 定时器。本轮扩展出 WS2812 适配器，并把单调时钟和输出都交给独立的 FreeRTOS 任务管理。该任务可在 Host 同步执行 HTTP 或 BLE 扫描期间按时关灯。有效反馈在请求发出和暂时断网时持续到原定截止。

B 的串口 `CLEAR` 会启动约 6 秒的认证 REVOKE 广播。配对 A 在 BLE 回调验证通过后清空对应租期并通知输出任务，再通过设备事件接口同步该 Host 的撤销记录。无线丢包可能延迟或者阻止接收，整段漏收时由原 TTL 截止。帧格式、重启和重试语义见 [BLE 撤销协议](BLE_REVOKE_PROTOCOL.md)。

当前后端在规则模式下会用 `matching_service.nearby` 更新同一路由的匹配快照，可能附带 `feedback.notifications`。Host 保持原过滤器，只读匹配数、LED 与 TTL。停止广播后，停播前已经入队的有效观察仍可能被上报并更新窗口，因此从最后一次有效观察上报计算自然到期。历史验收也等待了这一窗口。

## 状态与时间

| 状态 | 进入条件 | LED 请求 |
| --- | --- | --- |
| `idle` | 上电，尚未收到有效响应 | 关闭 |
| `active` | 收到有效的正匹配快照，且响应仍在 TTL 内 | 开启 |
| `expired` | 当前有效期已到 | 关闭 |
| `cleared` | 收到后端明确关闭回执，或配对会话发生撤销 | 清空租期，通知输出任务关闭 |

`FeedbackController` 在桌面测试中使用注入时间。固件由 `PhysicalFeedback` 把它绑定到 `esp_timer_get_time()`。TTL 用请求发出时刻加上服务端返回的剩余秒数计算，保守扣除往返时间。时间差用无符号 32 位毫秒计算，可跨约 49.7 天的回绕。每次请求生成单调序号，只接受最新请求一次。重试保留原事件 ID 和请求体。重复批次返回 `accepted=0` 时，可以缩短现有有效期或执行明确清除。它不能延长现有有效期或重新点亮过期反馈。

断网、健康检查和无效响应期间，输出继续遵守原截止时间。输出任务在收到状态更新或到期时唤醒，和 Host 用互斥锁协调。在驱动返回错误时记录 `gpio=fault`，短暂等待后重试，包括到期后的关灯操作。启动时普通 GPIO 先锁存关闭电平，再使能输出，RGB 则先发送黑色帧。任务创建失败时输出保持启动关闭状态。实际关灯延迟和复位前段的信号都需要实测。

配对模式下，A 的扫描与 LED 输出分别运行在独立任务中。验收准备时先核对两块板的配对参数和测试会话。A 重启后需在 B 重新 SET。只有收到当前代的有效匹配响应才会重新点亮。

## GPIO 分配与 LED

下表是引脚审计与分配状态。GPIO 属于具体 PCB，本项目的板型字符串和模块容量无法确定板载 LED 的位置或类型。

| 功能 | GPIO | 依据与决策 |
| --- | --- | --- |
| A 板载 RGB | GPIO48 是候选 | 照片上的双 Type-C、三个并排状态灯及 `RGB`、`IN-OUT`、`USB-OTG` 丝印与 YD-ESP32-S3 类板一致。同类图纸标注 WS2812 / GPIO48。此板的具体 PCB 版本和 RGB 焊桥仍待确认。 |
| A 外接普通 LED | GPIO4 是备选 | 照片正面左排的 `4` 已引出。工程中无显式 GPIO4 占用，仍需核对这块 PCB 的实际网络。 |
| A/B 原生 USB CDC | 19、20 | USB D−、D+，当前构建启用 USB CDC，保留。 |
| A/B UART0 | 43、44 | Arduino ESP32-S3 变体 TX0 / RX0，保留给可能的外部串口桥。 |
| A/B 启动绑带 | 0、3、45、46 | 保留。 |
| A/B Flash / 八线 PSRAM | 26–37 | 当前目标使用 16 MB QIO Flash 和 OPI PSRAM，保留整段。 |
| A/B 传统 JTAG | 39–42 | 第一版保留。 |
| A 的 RGB RMT | 通道 0 | 仅在启用 WS2812 时使用，现有扫描和通信代码没有分配 RMT 通道。 |
| A 蜂鸣器 | 待选器件和引脚 | 方案见下节。 |
| B 实体输出 | 无 | B 运行 Beacon 固件。 |

引脚和板型来源见 [ESP32-S3 GPIO 指南](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/peripherals/gpio.html)、[Espressif DevKitC-1 版本差异](https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html)、[YD-ESP32-S3 板型资料](https://github.com/profharris/YD-ESP32-S3_ESP32-S3-WROOM-1_Dev)、[同类双 Type-C 板接线图](https://ae01.alicdn.com/kf/S3f5f3331c0cf46059962239bd3be5cdcd.pdf)和 [RMT 驱动文档](https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32s3/api-reference/peripherals/rmt.html)。

**LED 方案优先顺序**

1. 优先核实 A 板板载 RGB。根据订单型号或同版原理图确认 LED 类型、DIN 引脚及 RGB 焊桥。有万用表时可断电测量 RGB 焊桥和候选数据脚的连通性。确认板载线路接通后即可使用板载灯，无需外接器件或跨接焊盘。
2. 外接使用普通低电流红色 LED 和 470 Ω、1/8 W 或以上的限流电阻。核对引脚并断电后接线，按 `已确认的 A 板 GPIO → 470 Ω → LED 阳极 → LED 阴极 → A 板 GND` 串联。LED 长脚一般是阳极，剪过脚时查封装或用万用表二极管档确认。以红 LED 正向压降约 1.8–2.2 V 估算，3.3 V 输出下约 2.3–3.2 mA，可直接由 GPIO 驱动，无需三极管。LED 电路用 A 板共地，GPIO 只使用 3.3 V 电平。
3. 确认 GPIO 后创建本机配置 `include/feedback_led.local.h`，用 `GRAVITY_FEEDBACK_LED_GPIO` 指定已核实的编号。板载 WS2812 定义 `GRAVITY_FEEDBACK_LED_WS2812`。普通 LED 定义 `GRAVITY_FEEDBACK_LED_ACTIVE_HIGH` 为 `1`（上述接法）或 `0`（已确认的低有效电路）。默认构建显示 `gpio=disabled`。指定已核实的配置并编译后，再申请烧录授权。

## 后续蜂鸣器

第一版蜂鸣器优先选额定 3.3 V 的有源压电蜂鸣器，按器件规格核对峰值电流、供电和声音要求。由 A 板 GPIO 控制 3.3 V 栅极驱动有明确导通规格的逻辑级 N 沟道 MOSFET，蜂鸣器由对应电源供电。连接方式为蜂鸣器正极到额定电源，负极到漏极，源极到 GND，GPIO 经约 100 Ω 电阻接栅极，栅源间加约 100 kΩ 下拉，GPIO 与电源共地。若最终选用磁性蜂鸣器，核对模块有没有续流保护，裸感性负载并联续流二极管，阴极朝电源正极，阳极朝漏极。若选无源蜂鸣器，则由 PWM/LEDC 提供频率并使用合适驱动，频率按器件数据表选择。蜂鸣器实现和 GPIO 分配留待器件确认。

## 实物验收清单

开始条件为确认 A 板 LED 类型、引脚与极性，并单独取得接线和烧录授权。使用隔离的测试后端、临时设备和测试会话。照片背面标有 `USB` 和 `COM`。这套构建启用了原生 USB CDC，应用的 `Serial` 日志优先从 `USB` 口采集。通过单板插拔识别 Windows 端口号，两路串口监视设置为 115200，同步时间。证据文件记录构建标识和 A/B 角色，串口以及截图隐去设备令牌、Beacon 原始 Token 和 Wi-Fi 凭证。T5–T10 同时记录实体照片或信号波形，T6–T8 优先用带时间戳的逻辑分析仪或视频。

| 编号 | 操作 | 判定与取证 |
| --- | --- | --- |
| T1 | B 设测试会话并读 `STATUS` | `BEACON_SET`，剩余秒数下降，确认可见广播。记录 B 串口。 |
| T2 | A 以配对配置启动，B 执行 SET | 记录 `BLE_PAIR_SCAN_STARTED`、B 的广播包与随后该代的设备观察。 |
| T3 | A 正常上传 | `UPLOAD_OK accepted=1`。核对后端时间与脱敏事件记录。 |
| T4 | 后端返回匹配 | 保存脱敏快照，核对 `match_count=1`、`led=on`、正 TTL。 |
| T5 | 观察 A 灯与 GPIO | `state=active`，普通灯输出有效电平，或 RGB 发送亮灯帧。持续扫描和上传 10 分钟，记录信号和视频检查是否闪断。RGB 数据线空闲低电平时，灯可以继续亮。 |
| T6 | 确认最后一次有效上传后停止新观察 | 从该请求起点与返回 TTL 算截止时间，对比 GPIO 关断时间及 `state=expired` 或及时到达的后端 off 快照；需要隔离后端 off 影响时先断开网络。 |
| T7 | 点亮后在 B 执行 CLEAR | 对齐 `BEACON_REVOKE_BURST_START`、`BLE_REVOKE_ACCEPTED`、实测熄灯、`BLE_REVOKE_SYNCED` 和 `BEACON_REVOKE_BURST_END` 的时间。复核同一 Host 的观察已清除。再在 HTTP 延迟期间重复。 |
| T8 | 活跃时断网，分别测试能收到撤销和完全漏收两种情况 | 收到撤销即本地关断，恢复网络后补报。整段漏收时按最后一个有效租期到期关断。保存串口、波形与后端记录。 |
| T9 | 活跃时重启 A，保持 B 在同一代 | 检查启动默认关闭，旧代持续广播也不能恢复租期，保存启动波形。 |
| T10 | 恢复网络，在 B 重新 SET | 记录新代、`UPLOAD_OK`、`paired_match=1`、新 TTL 与实测亮灯。检查迟到的旧代撤销无法关掉新代。 |

上述 T1–T10 为本轮实物待测项。此前 Sprint 3.6 的日志用于对照 BLE 和 HTTP 行为。
