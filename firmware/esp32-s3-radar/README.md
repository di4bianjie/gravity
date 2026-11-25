# Gravity ESP32-S3 学术雷达固件

本工程面向 ESP32-S3-N16R8，使用 PlatformIO 和 Arduino。A 板运行 `gravity_host`，扫描 B 板 `gravity_beacon` 的 BLE 广播，将观察结果交给 Gravity 后端。Host 按后端响应更新匹配、TTL 和 LED 状态。

## 配置和编译

1. 在 PlatformIO 中打开本目录。
2. 在本地将 `include/secrets.example.h` 复制为 `include/secrets.h`。填写 Host 的 Wi-Fi 信息、可访问的后端根地址和设备凭证。根地址使用后端在局域网中的地址和端口 8000，路径由固件添加。
3. 使用 `pio run -e gravity_host -e gravity_beacon` 编译两个环境。与开发板交互时使用各自的串口，监视波特率为 115200。

Host 访问 `GET /api/v1/health`，通过 `POST /api/v1/device/events` 上报观察结果。设备凭证通过 `X-Device-Token` 请求头传送。本地配置及编译产物不提交。

## 联调和验证

Beacon 通过 `SET <token> <剩余秒数>` 开始广播，`STATUS` 查询租期，`CLEAR` 停播。Host 的 `STATUS` 查询连接和队列状态，`SCAN` 切回 BLE 扫描。Beacon 停播后，已观察到的匹配在后端 TTL 到期时清除。

安装固定的 ArduinoJson 依赖后，可以从 PowerShell 运行 `tests/run_offline.ps1` 和 `tests/run_ble_preflight.ps1`，使用本地 `g++` 验证共享核心和 BLE 逻辑。实板结果见 [Sprint 3.6 连续运行验收报告](../acceptance/sprint-3.6/Sprint_3.6_连续运行验收报告.md)。
