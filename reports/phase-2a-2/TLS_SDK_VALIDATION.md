# TLS SDK 软件验证 · Gravity Phase 2A-2

目标为 ESP32-S3-N16R8，使用 PlatformIO Core 6.2.0、`espressif32@6.13.0`、Arduino-ESP32 `3.20017.241212+sha.dcc1105b`（2.0.17）、Xtensa `8.4.0+2021r2-patch5`、ESP-IDF 4.4.7 和 SDK 内 Mbed TLS 2.28.7。目标仍为 `qio_opi`、16 MB Flash、OPI PSRAM 和原分区表。

## 日期校验实施决定

评估了重建原 Arduino SDK 并启用 `CONFIG_MBEDTLS_HAVE_TIME_DATE` 的方案。它可覆盖 SDK 的所有 TLS 消费方，但需要重建整套预编译库和回归 BLE、Wi-Fi、NVS 及 B 的 SDK 配置。升级 Arduino/ESP-IDF 也会扩大调度、BLE 和 RMT 驱动的变更面。

选用兼容路径。A 板直接用现有 Mbed TLS 库建立 HTTPS 连接，启用 TLS 1.2、`MBEDTLS_SSL_VERIFY_REQUIRED`、配置的信任根、SNI 与 DNS 主机名验证。在 `mbedtls_ssl_conf_verify` 上安装 `verifyCertificateDates`。它在证书链的每一层按 UTC 比较 `notBefore` 和 `notAfter`，将 `FUTURE`、`EXPIRED` 或时间无效的 `OTHER` 加入库原有 flags。证书链、主机名和签名验证继续由 Mbed TLS 执行，既有 flags 保留。TLS 完成后还检查验证结果和时间状态。整个过程保持系统级 SDK 安装不变，B 连接路径无变化。

Wi-Fi 首次连接和复网时启动 SNTP。A 等到本次连接的同步回调和合理的 UTC 值都存在才进行 HTTPS。初始时间依赖批准的 SNTP 时间源。当前 SNTP 没有认证，隔离验收应使用可靠的本地时间源。TLS 主机名使用能解析到隔离服务器的 DNS 名称，正式模式没有明文回退路径。

[ESP-IDF 4.4.7 配置](https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32/api-reference/kconfig.html) · [Mbed TLS 验证回调 API](https://mbed-tls.readthedocs.io/projects/api/en/v2.28.8/api/file/ssl_8h/)

## 可复现验证

目标验证检查固件 ELF 包含日期回调及 TLS 握手调用，并与库存 `libmbedx509.a` 的反汇编对照。原生验证使用同版本上游 Mbed TLS 2.28.7，固定源码 `555f84735aecdbd76a566cf087ec8425dfb0c8ab`，在忽略的 `.pio` 目录构建对照库。该对照库采用与库存 ESP SDK 一样的内建日期关闭设置，并链接实际 A 板的 `TlsDates.cpp`。同一 HTTPS 服务对真实证书握手提供可信、错误 CA、错误域名、过期、未来和时间未同步路径。

```powershell
$py = (Resolve-Path ../gravity-phase-2a-1/backend/.venv/Scripts/python.exe).Path
& firmware/esp32-s3-radar/tests/run_https_lab.ps1 -Python $py
```

原生握手和 Xtensa ELF 一并提供软件级证据。Windows 原生库是同版本对照，ESP32 仍须实测网络栈、设备时钟及目标 SDK 运行时表现。没有执行实板证书验证。

| 原生 TLS 路径 | 握手结果 | 验证 flags |
| --- | --- | --- |
| 正确信任根与域名，日期有效 | 成功 | `0x00000000` |
| 错误 CA | 拒绝 | `0x00000008` |
| 错误域名 | 拒绝 | `0x00000004` |
| 过期，启用 A 板回调 | 拒绝 | `0x00000001` |
| 尚未生效，启用 A 板回调 | 拒绝 | `0x00000200` |
| 有效证书但时间未同步 | 拒绝 | `0x00000100` |
| 过期，库存日期策略对照 | 握手成功 | `0x00000000` |

最终隔离实验 5 项通过、0 失败、0 跳过，原生握手项包含上述七个独立子场景。库存 ESP 库反汇编确认 `mbedtls_x509_time_is_past` 和 `mbedtls_x509_time_is_future` 均直接返回 0。最终 A ELF 另外链接并调用自身的日期验证路径。原生对照库首次构建遇到 CMake 版本参数解析和 GCC 16 将旧版 `timing.c` 告警视为错误，复跑固定了 CMake 参数并在原生对照库关闭将告警升级为错误的选项。目标固件编译选项未用这项调整。 [实际握手日志](evidence/native-and-https-lab.log) · [库存归档与目标 ELF 证据](evidence/tls-link.log)
