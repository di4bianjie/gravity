# Gravity ESP32-S3 学术雷达固件

A、B 均为 ESP32-S3-N16R8。B 广播 BLE Session 和代次。A 扫描并采集 RSSI，通过 Wi-Fi 上报，由 Gravity 后端确认匹配。A 按回执和本地 TTL 驱动 RGB。

## 配置和编译

| PlatformIO 环境 | 用途 |
| --- | --- |
| `gravity_host` | A 板 Radar Host。正式 Host 配置。 |
| `gravity_beacon` | B 板 BLE Beacon。 |
| `gravity_host_phase3` | 隔离验收用 A 板构建，启用台架命令和网络诊断。 |
| `esp32-s3-devkitc-1` | 通用主机兼容环境。 |
| `gravity_wifi_only` | A 板 Wi-Fi 初始化与联网诊断。 |

在本目录执行下面的命令。示例头文件为空凭据，允许构建。实际部署所需的参数由联调方配发。

```powershell
pio run -e gravity_host -e gravity_beacon
```

- A 板使用 `include/secrets.example.h` 配置本地的 `include/secrets.h`，填 Wi-Fi、HTTPS 根地址、Device Token 和信任的 CA，按需设置 SNTP。
- A、B 使用 `include/ble_pairing.example.h` 配置各自本地的 `include/ble_pairing.local.h`。两块板使用同一个配对密钥，A 还加载获准的 Session Token。B 使用经配发的同会话资料。
- 保留当前已验收的设备配置，正式端点待部署方回填。联调根地址、路由、设备身份和本地隔离测试见[接口交接](../../reports/phase-2a-1/PROTOCOL_V1_V2_CONTRACT.md)。

## 联调和离线验证

Beacon 通过 `SET <token> <剩余秒数>` 开始广播，`STATUS` 查询租期，`CLEAR` 触发认证撤销广播。A 收到有效 CLEAR 后关灯并撤销本地代次，必要时复网补传。自然到期按 TTL 清除。

构建 `gravity_host` 后，使用本机 `g++` 运行 `tests/run_offline.ps1`、`tests/run_ble_preflight.ps1`、`tests/run_ble_revocation.ps1`、`tests/run_physical_feedback.ps1` 和 `tests/run_host_https.ps1`。回环 HTTPS 夹具用 `tests/run_https_lab.ps1 -Python <锁定依赖的 Python>` 执行，需要 CMake、Ninja 和 Git。`tests/physical_*` 中的 Python 脚本供专门批准的实物验收使用。

- [BLE 撤销协议](BLE_REVOKE_PROTOCOL.md)和[实体反馈](PHYSICAL_FEEDBACK.md)
- [Sprint 3.6 连续运行验收](../acceptance/sprint-3.6/Sprint_3.6_连续运行验收报告.md)
- [Sprint 5 与 Phase 2A-3.1 实物证据](../../reports/phase-2a-3-1/EVIDENCE.md)

台架串口采集器从本机环境变量 `GRAVITY_LAB_A_USB_SERIAL` 和 `GRAVITY_LAB_B_USB_SERIAL` 读取各板 USB 标识，证据只记录角色。执行实物验收前由操作者在本地确认这两个值。
