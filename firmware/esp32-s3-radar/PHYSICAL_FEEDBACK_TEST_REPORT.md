# Gravity 双板实体反馈验证报告

2026-11-22，上海时间。工作副本为 `gravity-fork-pr`，分支 `feat/a-sprint-3-6-acceptance`，基线提交 `6cd32e5`。

## Sprint 4.4 复核（2026-11-22）

当前 HEAD 为 `6cd32e5`，本表针对含 Sprint 4.3 未提交实现的工作树。文末保留早期实验数据。

| 复核项目 | 本轮结果 | 证据 |
| --- | --- | --- |
| BLE v2 帧、认证、排序与撤销 | 21/21 | `.pio/sprint44-run_ble_revocation.log` |
| 普通 GPIO / WS2812 | 51/51、51/51 | `.pio/sprint44-run_physical_feedback.log`，实际生产逻辑配模拟硬件 |
| 共享核心 / BLE v1 预检 | 49/49、45/45 | `.pio/sprint44-run_offline.log`、`.pio/sprint44-run_ble_preflight.log` |
| 后端撤销 / 匹配规则 | 6/6、16/16 | `.pio/sprint44-backend.log`、`.pio/sprint44-rules.log` |
| HTTP | 历史直接路由调用在 legacy 与 rules 两种模式通过 active、CLEAR、replay。本轮完整 HTTP 测试导入阶段缺少 Pillow | `.pio/sprint43-routes.log`、`.pio/sprint44-contract.log` |
| A / B 编译 | Work 环境两项 FAILED，分别耗时 16.640 s、11.776 s | `.pio/sprint44-work-build.log` |
| 固件产物 | 两个环境的本轮独立构建目录未生成 firmware.bin、firmware.elf。大小及 SHA256 均无 | `.pio/sprint44-work-build/{gravity_host,gravity_beacon}/` |
| 实物验证 | T1–T10 待测。GPIO48 与板载 RGB DIN 的连通性待确认 | [实板清单](PHYSICAL_FEEDBACK.md) |

### Windows 623 定位

原装编译器位于 `%USERPROFILE%\.platformio\packages\toolchain-xtensa-esp32s3\bin\xtensa-esp32s3-elf-g++.exe`。项目缓存副本位于 `.pio/core-feedback/packages/toolchain-xtensa-esp32s3/bin/`。二者 SHA256 同为 `563B3DDF3E21356B8B2D32AA4AE58F1A1E311DD1CBA9E2BC963D56BF73AA1C6D`，均无 Windows 文件版本或产品版本字段。包清单标注 8.4.0+2021r2-patch5。PE Machine 0x8664，COFF Characteristics 0x022F 含 RELOCS_STRIPPED，DllCharacteristics 0x0160，基址重定位目录 RVA 和 Size 均为零。

在 Work 的 pwsh 中分别直接执行两份编译器的 --version，创建进程均返回 Win32 623。在 Work 启动的 Windows PowerShell 子进程中，原装编译器同样返回 623。两个终端的运行时 ASLR 策略均为 ForceRelocateImages=ON、RequireInfo=ON。系统默认查询显示这两项 NOTSET；按编译器文件名查询未返回配置。当前进程还启用了 DEP、CFG、StrictHandle 和 SEHOP，未禁止创建子进程。错误发生于 Windows 装载阶段，尚未进入 C++ 编译。当前证据指向强制重定位并要求映像提供重定位信息与该工具链格式冲突。[Microsoft ASLR 说明](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-process_mitigation_aslr_policy)

11 月 11 日独立 PowerShell 对旧源码的 A/B 构建记录均为退出码 0。2026-11-22，用户在独立 Windows PowerShell 中直接运行同一路径的原装编译器，成功输出 crosstool-NG esp-2021r2-patch5 8.4.0。至此已确认装载差异与启动环境相关。普通终端后续已完成 A/B 源码编译与链接。镜像封装与产物核验见本节补记。当前未调整系统或程序缓解策略，未改动编译器和实体反馈模块。最小恢复路径是从正常登录会话的 PowerShell 验证同一工具链，然后运行 `tests/build_ab.ps1 -VerboseBuild`。其时间戳日志与 bin/elf SHA256 清单位于 `.pio/`。只有重新核验当前工作树的两组实际产物后才可标记构建通过。

### 普通终端构建及固件验收补记

普通 Windows PowerShell 已完成 A/B 编译与链接。完整日志为 `.pio/sprint44-normal-terminal.log`。两个环境在最后的 verbose 动作打印阶段均由 SCons 4.11.1 抛出 `TypeError: unsupported operand type(s) for +: '_Null' and 'str'`。PlatformIO 汇总仍为 FAILED。下表为随后用同一工具包完成封装的最终交付物。

按已安装平台的 flash mode / frequency 函数和原构建参数，分别在两个环境目录内运行包内 esptool.py 4.11.0 的离线命令 `--chip esp32s3 elf2image --flash_mode dio --flash_freq 80m --flash_size 16MB --elf-sha256-offset 0xb0 -o firmware.bin firmware.elf`。该配置将 qio 映射为 DIO 镜像头。两个镜像均通过 image_info 的 checksum 和 validation hash 验证。分别核对了嵌入的 ELF SHA256、ELF 符号表的主程序文件名以及实际 partitions.bin，两个镜像均小于应用分区上限 6,553,600 字节。

| 应用镜像（相对固件工程） | 字节 | SHA256 |
| --- | ---: | --- |
| `.pio/build/gravity_host/firmware.bin` | 1,538,016 | `e0594ab88824132aeeb7ad3e024d1b7d859a28edb46ee3a72b10f6c91ab1b078` |
| `.pio/build/gravity_beacon/firmware.bin` | 1,104,320 | `316a22e3a69a77b79f589b6aae5df11aa737f359c7d515f5a5847db3a2edd932` |

机器核验记录为 `.pio/sprint44-verified-artifacts.json`。本轮交付安全默认配置，两份本地配对/LED 配置头均缺省，A 实体输出禁用，B 缺少配对密钥时拒绝 SET。带实际配对信息且启用已确认 LED 的实板验收固件需另行构建。上述产物均未烧录。

### 源码审查与实板边界

- A/B 编译宏分别为 GRAVITY_HOST 和 GRAVITY_BEACON，后者只纳入 Beacon 主程序、广播、配对及串口命令。构建命令显式选定两个环境。配置中另有通用与 Wi-Fi 调试环境，本轮跳过，未发现第三块板专用构建目标。
- 核对了 Arduino BLEScan 实现。关闭自动解析时会传递原始载荷，开启重复回调使同一广播地址切换为 REVOKE 后仍可被处理。B 为不可连接广播，A 为被动扫描。射频丢包及最坏调度延迟待实测。
- A 在 BLE 回调验证标签与代次并清空租期后通知独立输出任务。网络线程另行同步。输出任务按照单调时钟执行写脚或发送黑色帧。NVS 写失败会停用配对处理，跨重启的持久性需要有效的 NVS 写入。无线确认、物理电平变化与后端确认应分别取证。
- 检查时未找到本地 LED 或 BLE 配对头文件，平台配置没有指定 LED 引脚。默认 A 实体输出禁用；配对参数和已核实的 LED 配置须在验收固件中单独确认。B 缺少密钥会拒绝 SET。GPIO48 的同版图纸、焊桥、DIN 连线、LED 型号及供电/输入门限待核实。
- 下一轮按 T1–T10 保留 A/B 串口、后端记录与 LED 波形。特别覆盖 HTTP 阻塞中收到撤销、断网本地关断后补报、整段撤销丢失时 TTL 独立到期、A 重启后 B 重新 SET。完整帧及同代 ACTIVE 重放限制见 [协议说明](BLE_REVOKE_PROTOCOL.md)。

## 以下为 Sprint 4.0 历史记录


## 实现与验证状态

| 项目 | 结果 | 验证范围 |
| --- | --- | --- |
| 反馈状态机与独立输出任务 | 已实现 | 有效 TTL、请求期间保持输出、明确清除、过期关闭、乱序响应、重试去重、时钟回绕与重启默认关闭。 |
| 普通 GPIO 与板载 WS2812 | 驱动已实现，实板配置待确认 | 普通 GPIO 支持两种有效电平。WS2812 使用 RMT 发送亮灯或黑色帧。A 板尚无已确认的输出配置。 |
| 回归用例，改动前 | 实测失败 | 重试回执的 TTL 比本地租期剩余值大时，原逻辑会延长截止时间。见 `.pio/physical-feedback-red-current.log`。 |
| 新实体反馈用例，改动后 | GPIO 40/40，WS2812 40/40 | 使用生产状态机与输出适配器，模拟时钟、任务调度和硬件 API。包含同步请求期间到期、重复和乱序、清除、GPIO/RMT 关断失败后重试、20 次切换以及任务创建失败时输出关闭。 |
| 普通低电平有效与默认禁用模式 | 桌面语法检查通过 | 使用同一生产适配器和硬件 API 替身。 |
| 原固件共享核心和 BLE 预检 | 49/49、45/45 | 帧字段和解码、扫描轮去重、事件队列、HTTP 编解码和重试契约。 |
| 后端匹配和设备契约 | 16/16、6/6 | 原有匹配规则用例，加生产 `accept_batch` 和真实 SQLite 事务中的首包、重复、精确到期、新事件、冲突与撤销。 |
| 设备路由处理器 | 3/3 | 直接调用生产 `POST /api/v1/device/events` 处理器（传统匹配模式），验证首包、重复和撤销。测试进程临时替代缺少 `PIL` 的学习资料上传路由。 |
| 完整 FastAPI HTTP 测试 | 未验证 | 常规运行在应用导入阶段缺少 `PIL`。单独尝试 ASGI 传输时，Windows 的 Python 事件循环在创建本地套接字时超时。桌面固件用例覆盖了请求、响应和重试契约。 |
| `gravity_host` / `gravity_beacon` | 构建受阻 | 两个环境均进入编译，Windows 返回 623，Xtensa C++ 编译器未能启动。 |
| A/B 实板 T1–T10 | 未验证 | 有 Sprint 3.6 的历史 BLE/HTTP 日志。本轮未采集实板串口、灯照片或 GPIO/RMT 波形。 |

## A/B 编译

使用 PlatformIO Core 6.2.0、`espressif32@6.13.0`、Arduino ESP32 2.0.17 和 Xtensa GCC 8.4.0（`2021r2-patch5`）。

| 环境 | 本次结果 | 备注 |
| --- | --- | --- |
| `gravity_host` | FAILED | 编译器无法启动，最先报错的任务包括 `ApiClient.cpp.o` 与 `BleScanner.cpp.o`。 |
| `gravity_beacon` | FAILED | 同一错误，最先报错的任务包括 `BleBeacon.cpp.o`。 |

在受限 Windows 进程里，分别直接运行原装 Xtensa GCC 和项目已有的独立缓存副本的 `--version`，两者均返回 Win32 623（无效的系统 DLL 重定位）。2026-11-11 的对照记录显示，同一版工具链曾在普通 Windows PowerShell 中成功运行。当前代码仍需在可运行该工具链的环境中重新构建。

`tests/build_ab.ps1` 仅调用 A/B 的 PlatformIO 构建。构建日志为 `.pio/physical-feedback-ab-build.log`。实体反馈、共享核心和 BLE 预检日志分别为 `.pio/physical-feedback-tests-current.log`、`.pio/physical-existing-offline-current.log` 和 `.pio/physical-ble-preflight-current.log`。后端契约及路由处理器日志为 `.pio/physical-backend-contract-current.log` 和 `.pio/physical-device-handler-current.log`。

## 待完成

1. 根据购买型号、同版原理图或断电通断测试，确认 A 板 RGB 的 GPIO、信号类型和焊桥。默认构建保留 `gpio=disabled`。
2. 在可启动 Xtensa GCC 的 Windows 环境中编译 A/B，核对应用大小、内存占用和产物哈希。机型确认后再编译启用 A 板实际输出的配置。
3. 取得烧录授权后，按 [架构、接线与实物验收清单](PHYSICAL_FEEDBACK.md) 执行 T1–T10，记录波形、照片及串口。B 板 `CLEAR` 目前只停播，A 可在明确后端清除响应到达或原租期到期时关灯。B 按下 `CLEAR` 就关灯需要联动协议支持。
