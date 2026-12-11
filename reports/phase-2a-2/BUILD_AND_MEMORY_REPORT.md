# 构建和内存 · Gravity Phase 2A-2

实际基线 `c8659f146cb53dea76236e5f9dd7f9ab08fc90be`。使用 PlatformIO Core 6.2.0、Espressif32 6.13.0、Arduino-ESP32 `3.20017.241212+sha.dcc1105b`、Xtensa `8.4.0+2021r2-patch5`、ArduinoJson 6.21.5，使用原 `qio_opi`、QIO 16 MB、OPI PSRAM 和 `default_16MB.csv`。PlatformIO 的板卡描述仍显示通用 N8 名称，实际构建参数来自上述项目覆盖值。

```powershell
& "$env:USERPROFILE/.platformio/penv/Scripts/pio.exe" run -d firmware/esp32-s3-radar -e gravity_host -e gravity_beacon -e esp32-s3-devkitc-1 -e gravity_wifi_only
```

| 环境 | Flash 占用（B） | 静态 RAM（B） | 回归结论 |
| --- | ---: | ---: | --- |
| `gravity_host`，默认配置 | 1,602,381 | 71,644 | 通过 |
| `gravity_beacon`，默认配置 | 1,104,109 | 49,116 | 通过 |
| `esp32-s3-devkitc-1`，健康检查 | 818,833 | 45,764 | 通过 |
| `gravity_wifi_only`，Wi-Fi 配网 | 699,673 | 44,816 | 通过 |
| `gravity_host`，启用临时测试配对 | 1,604,789 | 71,684 | 通过，检查到配对 NVS 路径 |

相对 Sprint 5 历史配置构建日志，默认 A 的链接统计增量为 Flash 59,796 B、静态 RAM 944 B。默认 B 分别为 −492 B 和 +8 B，新镜像采用不同的本地配置输入。这些读数来自链接统计。实际 `.bin` 长度及完整 SHA-256 见 [镜像清单](evidence/build-inventory.json)。 [最终四环境日志](evidence/final-build.log)

| 默认镜像 | `.bin` 长度（B） | SHA-256 |
| --- | ---: | --- |
| A Host | 1,602,752 | `888b304eae57d843141ba01271be3437cf1504f664d65beaa30f02098f6cfcd4` |
| B Beacon | 1,104,480 | `b2cae2727f779206d95f9a12f564fab25abe14087f35e0f733483c5af9d1a7ab` |
| 旧健康检查 | 819,200 | `ea7b4592b06b7ca4637344cf397e190965255528c28c00231bb348488d109eb7` |
| Wi-Fi 配网 | 700,032 | `14da774113ffa98ac50c30fe42485e153aff335f8e8c6b9ac1285044a7e201c1` |

配对构建使用隔离生成的临时 Pair Key 和 Session，验证镜像中有对应 NVS 路径标记。临时配置在构建结束后移除，默认 A 镜像已检查无该测试配置标记。最终四环境及配对编译日志的目标编译警告均为 0。 [配对编译日志](evidence/paired-build.log)

Sprint 5 原验收 A 和 B 镜像已再次核对 SHA-256，分别为 `d8759876e3c834ee8129fe95dbb37f21964c0d9a4e6be249a19c3ae793d7b15b` 和 `0edcc3c116d3e61d5cc2cf973b4f98379160a2bc41bcda5bb82d4c16274030b0`。原验收镜像保留在原工作区，历史 manifest 随 Phase 2A-1 一并保留。B 的 BLE、Beacon、RMT 业务源文件没有改动。B 的新构建使用样例配置，具有独立镜像和哈希，实物联调仍使用已验收 B 镜像。

## 内存预算与运行限制

- Mbed TLS 收发片段上限各 16 KiB，约 32 KiB 是 TLS 缓冲预算，证书链、连接、TCP 和动态状态另计。一次仅允许一个在途 TLS 请求。
- 网络任务预分配 12 KiB 内部栈，用于 TLS 路径、HTTP 和 JSON 解析。BLE 扫描任务 4 KiB、RGB 输出任务 3 KiB，保留原优先级 2。网络任务优先级 1，所有网络等待具有阶段预算。
- 内部静态 RAM 的链接统计不代表运行期间最大连续堆或任务栈高水位。响应缓冲优先使用 PSRAM，失败时尝试内部 RAM，分配失败作为临时错误处理。实际资源水位、连续块与看门狗结果等待实板采集。
- 初期基线 B 的一次增量构建遇到两个并行调用共用 PlatformIO 输出目录，缺少 `.o` 依赖文件。后续按同一项目一次一个构建进行。原生 Mbed TLS 对照库的 GCC 16 历史警告与目标固件编译分开记录。

[下一阶段实板门槛](DUAL_BOARD_ACCEPTANCE_PLAN.md) · [最初构建证据](evidence/baseline-build.log)
