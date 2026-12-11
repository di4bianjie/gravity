# Gravity 前后端与 A 板对接条件 · Phase 2A-1

浏览器继续读取既有雷达、附近匹配、消息和认证接口。设备使用独立认证头 `X-Device-Token` 和 [v1/v2 设备协议](PROTOCOL_V1_V2_CONTRACT.md)。两端联调必须访问同一套 FastAPI 和同一数据集。浏览器接口适配器的现有 20 项 JavaScript 回归已通过，前端业务代码未修改。

## 隔离联调启动

在 `backend` 目录使用已安装的独立虚拟环境。示例下的数据库和凭证文件须放在 Git 忽略的 `backend/.local/phase2a-1`，并由执行账号限制该目录的读权限。Windows 凭证文件继承目录 ACL。

```powershell
New-Item -ItemType Directory -Force .local/phase2a-1 | Out-Null
$env:GRAVITY_DB = (Join-Path (Get-Location) '.local/phase2a-1/bench.sqlite3')
& ./.venv/Scripts/python.exe -B -m uvicorn app:app --host 127.0.0.1 --port 8000 --no-access-log
```

使用真实 HTTP 路由创建两个独立测试账号，分别绑定 Host 与 Beacon，开启双方发现，并配置能产生匹配的公开资料。经操作员核对两个设备编号后，在另一个终端使用 `operator_pair.py` 配发。以下 `101` 和 `102` 只是设备编号示例，需替换为绑定结果。

```powershell
& ./.venv/Scripts/python.exe -B operator_pair.py --db .local/phase2a-1/bench.sqlite3 --host 101 --beacon 102 provision --ttl 600 --output .local/phase2a-1/bench-delivery.json
& ./.venv/Scripts/python.exe -B operator_pair.py --db .local/phase2a-1/bench.sqlite3 --host 101 --beacon 102 revoke
```

第一条命令签发逐板 Host 凭证与 Beacon Session，第二条命令用于实验结束时撤销。主机凭证最长 30 分钟，Session 为 1–1800 秒。文件独占创建，标准输出不含凭证。经受控渠道将 `device_token` 交给 A，并将同一个 `session_token` 配给 A/B。向 B 执行 `SET` 时使用当时的剩余租期。实验结束后撤销并清理交接文件。生产动态 Session、KMS 和远程自动配发留待后续阶段。

## 后续验收

- **前端。** 在批准的 live 构建环境确认 `VITE_API_BASE`。类别映射使用 `primary_channel`，`interest → same`、`skill → complement`、`question → question`、`project → team`，有效旧字段继续适配。以最后一次成功响应的原始 TTL 为界处理断网、后台恢复和空结果，同步清除过期节点、选中详情、列表及附近弹卡。继续保留登录、消息和通知 ACK 回归。上述 UI 修改不在本阶段。
- **A 板 HTTPS。** 在隔离 HTTPS 环境先验证 CA、域名、有效期、时钟和限长响应。库存 Arduino-ESP32 2.0.17 的 ESP32-S3 SDK 缺证书有效期校验，须使用经过同链同域名、仅日期无效的证书实测的重建 SDK 或替代 SDK。随后验证分块、超时、重连、丢回执和 BLE/TLS 并发，确保本地 CLEAR 和 TTL 不等待网络。固件不得持久化浏览器分享参数，涉及 eFuse 的配置须另行批准。
- **公网。** 当前仍缺少无需分享参数或 Cookie 的设备 HTTPS 入口、入口后的服务及数据卷证明，以及正式密钥和生产数据迁移批准。此阶段的 TCP 证据来自 `127.0.0.1` 明文 HTTP。设备若接入实体局域网，还需单独配置可达地址并批准实板测试。
