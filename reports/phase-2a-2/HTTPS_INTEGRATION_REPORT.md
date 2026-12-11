# 隔离 HTTPS 对接 · Gravity Phase 2A-2

`firmware/esp32-s3-radar/tests/https_lab.py` 在 `127.0.0.1` 的临时端口启动真实 Phase 2A-1 FastAPI、隔离 SQLite 以及 HTTPS 反向代理。通过实际注册、登录、资料和发现授权路由创建两个独立用户，绑定 A/Host 与 B/Beacon，运行短期人工配发。每次测试生成独立测试 CA 和叶证书。私钥、短期凭证和数据库只存在于该次临时环境内，压测工件和报告不包含凭证。退出时停止进程并回收临时目录。

| 项目 | 工作站证据 | 固件软件行为 |
| --- | --- | --- |
| 可信证书、真实健康 API | TLS 1.2 返回 FastAPI 健康 JSON | 配置 CA，验证链、域名和日期，检查健康服务名 |
| 错误 CA、错误域名、过期、尚未生效 | OpenSSL 分别以 `20`、`62`、`10`、`9` 拒绝 | 使用同一日期验证函数的本地 Mbed TLS 握手及目标 ELF 检查，见 TLS SDK 报告 |
| 时间未同步 | 原生回调测试使用无效时间源 | `WiFiManager` 在 SNTP 同步完成之前不交给 HTTPS 任务进行连接 |
| 真实 401、v2 观察、CLEAR | 伪造设备凭证返回应用 `401`，正确凭证可用。CLEAR 7 返回 `applied`，重复返回 `already_revoked`，雷达清空 | 仅经验证的应用 JSON 认证错误触发认证关灯。撤销须匹配提交代次和允许 outcome |
| 首次入库后丢响应 | 代理在上游已提交后关闭下游连接。2 秒后原样重试返回 `accepted:0`、`paired_match:true`、TTL 58。SQLite 仍一条收据且 `seen` 不变 | 原样重试不延长租期。v2 正向重复回执不写入本地反馈 |
| 403 HTML、429、502、重定向 | HTTPS 夹具实际交付响应 | HTML 区分于应用错误。临时失败退避。重定向停止，无第二次请求和凭证转发 |
| chunked、截断、超长、慢响应 | 实际发送分块，客户端检测截断和超时，并验证超长夹具字节数 | C++ 解析器验证边界和完整帧，拒绝截断、超量、冲突帧格式和不支持的内容编码 |

生产 HTTPS 只接受根 URL，允许显式端口，拒绝 query、fragment 和 user-info。HTTP 仅可在专用实验编译时显式定义 `GRAVITY_ALLOW_LAB_HTTP`，连接目标解析后须为 RFC 1918 IPv4。HTTPS 失败后保持 HTTPS 配置。请求头保留 `X-Device-Token`，设备不使用浏览器分享参数。成功响应必须为 JSON，正文上限为健康 1 KiB、v2 8 KiB、v1 16 KiB。固件解析也限制行、头部和分块开销。

网络任务设置 DNS 4 s、TCP 3 s、TLS 握手 5 s、I/O 空闲 3 s，总预算 14 s，各阶段受总预算约束。观察从 BLE 收到起最多 10 s，网络预算取其剩余时间。连接或网关临时失败按约 1、2、4 s 退避，连续失败进入 30 s 冷却。健康请求、观察和 CLEAR 使用单个网络任务；本地 CLEAR 与 TTL 独立。TCP/TLS 这些阶段的实际 ESP32 时延仍须实板测量。

证据见 [隔离 HTTPS 与原生握手日志](evidence/native-and-https-lab.log)、[固件软件回归日志](evidence/firmware-regression.log)。公网没有参与测试。
