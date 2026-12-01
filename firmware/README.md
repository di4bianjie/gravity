# firmware/ · 岗位 A（已并入）

> 归属：A ｜ 状态：**已并入主仓库**（2026-12-01 从 `di4bianjie/gravity@main` 同步）

## 实际内容

```
firmware/
├── esp32-s3-radar/          ← A 岗完整固件（PlatformIO 工程）
│   ├── platformio.ini       板卡 esp32-s3-devkitc-1，4 个构建环境
│   ├── include/             头文件与 secrets 模板
│   ├── src/                 ApiClient / BleBeacon / BleScanner / MainStateMachine …
│   ├── lib/GravityCore/     共享核心（token 编解码、事件队列、回包校验）
│   └── tests/               离线与 BLE 预检
├── acceptance/sprint-3.6/   Sprint 3.6 连续运行验收报告与原始日志
├── firmware-bridge.py       联调中继（见下）
└── 启动固件中继.bat          双击启动中继
```

构建：`pio run -e gravity_host -e gravity_beacon`（PlatformIO，esp32-s3-devkitc-1，ArduinoJson 6.21.5）

## 联调中继（重要）

固件当前只接受 **局域网 HTTP**，原因在 `src/ConfigStore.cpp`：

```cpp
if (!backendUrl.startsWith("http://")) return false;   // 拒绝 https
if (authority.indexOf('?') >= 0) return false;         // 拒绝带查询参数
```

而 `ApiClient` 用的是 `WiFiClient`（无 TLS），因此固件**连不上公网 HTTPS 后端**，也带不了 `sharecode`。
另外固件 `health` 里把 `service` 写死校验为 `gravity-device-api`，而 v0.5.0 后端返回 `gravity-account-api`。

`firmware-bridge.py` 在不动固件一行代码的前提下解决全部三点：

| 固件要求 | 中继如何处理 |
| --- | --- |
| 只接受 `http://` | 中继本身是局域网 HTTP 服务 |
| 不能带 `?sharecode=` | 中继转发时自动补上 |
| `service` 必须是 `gravity-device-api` | 中继改写 health 回包 |
| 需要 identity framing（非 chunked） | 中继固定发 `Content-Length` |

**用法**

1. 电脑与两块板子连同一 Wi-Fi
2. 双击 `启动固件中继.bat`（或 `python firmware-bridge.py`）
3. 记下窗口里打印的地址，填进固件 `include/secrets.h`：
   ```cpp
   #define GRAVITY_WIFI_SSID     "你的WiFi"
   #define GRAVITY_WIFI_PASSWORD "你的密码"
   #define GRAVITY_BACKEND_URL   "http://192.168.x.x:9000"
   #define GRAVITY_DEVICE_TOKEN  "<host 设备的 device_token>"
   ```
4. 烧录 `gravity_host` 与 `gravity_beacon`，串口应出现 `HEALTH healthy=true`
5. Beacon 侧用 `SET <32位token> <剩余秒数>` 开始广播
6. 网页用公网链接登录 → 学术雷达即可看到节点

**已验证**（本机实测，2026-12-01）：中继下 health 通过、events 回包满足固件全部校验（固件判定 SUCCESS）、网页雷达出现对应节点。

## 若要让固件直连公网（可选，需改固件）

不想用中继时，需改 4 处：

1. `src/ConfigStore.cpp`：`startsWith("http://")` → 同时接受 `https://`，并允许带 `?`
2. `src/ApiClient.cpp`：`WiFiClient` → `WiFiClientSecure` + `setInsecure()`（或内置 CA）
3. `src/ApiClient.cpp`：请求 URL 追加 `?sharecode=QZ3NFC2EWD`
4. `src/ApiClient.cpp`：health 的 `service` 校验改为 `gravity-account-api`（或放宽为不校验）

## 边界（这三条最容易越界）

- 不在固件里做兴趣匹配、不缓存节点资料。
- **不用 RSSI 决定亮灯**：灯只反映后端反馈。
- 屏幕只显示配对结果与基础状态，不显示未同意公开者的资料，也不显示密码与完整标识。

## 引脚下限（须实物验证，标「待验证」）

| 用途 | 引脚 |
| --- | --- |
| LED + 330Ω | GPIO25 |
| 实体按钮（对地） | GPIO27 |
| OLED I²C | SDA 21 / SCL 22 |
| 逻辑电平 | 3.3V |
