# Gravity 自动化回归结果 · Phase 2A-1

基准 `41d3d39c1662286a1a9da6a892c1fb86d122cc19`。Windows，Python 3.11.7，SQLite 3.43.1，FastAPI 0.115.6，Node.js 24.22.3。后端依赖按仓库锁文件安装，`pip check` 通过。基线和实现用同一虚拟环境运行。

| 运行组 | 通过 | 失败 | 未执行 | 证据 |
| --- | ---: | ---: | ---: | --- |
| 原样主分支 Python unittest 基线 | 103 | 8 | 0 | [基线日志](evidence/baseline-unittest.log) |
| Phase 2A-1 全量 Python unittest | 137 | 6 | 0 | [全量日志](evidence/final-unittest.log) |
| 其中新增设备 23 项和迁移 9 项 | 32 | 0 | 0 | [全量日志](evidence/final-unittest.log) · [迁移专项日志](evidence/migration.log) |
| `test_service.py` 的 rules / legacy 两套真实事务验收 | 18 | 0 | 0 | [兼容性验收](evidence/api-acceptance.log) |
| 三份既有 JavaScript 客户端测试 | 20 | 0 | 0 | [JavaScript 日志](evidence/javascript.log) |
| Windows MIME 隔离诊断复跑 | 1 | 0 | 0 | [进程内 MIME 对照](evidence/mime-diagnostic.log) |

专项子集和 MIME 复跑不重复计入全量通过数。另有 5 组环境验收未执行：ESP32 HTTPS 与证书、A/B 实物 BLE/RGB、生产 Session/KMS、公网设备入口、生产数据库切换与回滚。现有 JavaScript 套件已执行，未做浏览器页面改版或硬件联动验收。

## 专项断言

| 用例 | 实际断言 |
| --- | --- |
| v1 普通路径 | API 注册登录、资料读写、设备绑定、观察写入、雷达计算、消息发收及设置已读、提醒和 ACK 均通过。迁移测试在五种成功路径上执行应用业务，`test_service.py` 另测旧接口授权和 TTL。 |
| v2 观察和配对隔离 | `200`、`accepted:1`、`paired_match:true`，节点、RSSI 和 SQLite 观察只来自当前配对。兄弟 Host 或同用户的另一 Beacon 可在账号雷达有数据，无法影响该配对回执。 |
| CLEAR、重复 CLEAR、旧观察、新观察 | 同代依次确认 `applied`、`already_revoked`。旧观察包括换 Event ID 的旧代都被拒绝。新代生效后收到旧 CLEAR，返回 `superseded` 并保留新代观察及原 `seen`。 |
| 真 TCP 丢响应 | Uvicorn 绑定回环端口。服务端事务提交后暂缓发出 HTTP 响应，客户端主动关闭连接。此时数据库已存在一条收据。2 秒后重试返回 `200`、`accepted:0`、正向配对、TTL 58，收据仍仅一条且 `seen` 未变。另有 ASGI 丢响应独立用例。 |
| 10 秒、精确到期和更新观察 | 10 秒重试 TTL 50，时间和 RSSI 不变。原 TTL 边界及之后返回空匹配。50 秒时同代写入新观察，旧事件立即重试仅得 TTL 10，61 秒重试仍是空结果，新的雷达观察仍有效。 |
| CLEAR 后重复、ID 冲突、并发 | CLEAR 后无新收据或观察，冲突返回 `409`。五组线程并发通过真实 SQLite 事务验证 CLEAR 与新代最终落到高代且保留恰好一条观察，另用顺序测试覆盖两个提交顺序。 |
| Session 过期、凭证失效、发现撤回 | 到期不建立匹配，旧凭证和随机凭证返回 `401`，任一方撤回均清除作用域内观察和 Session。未知或越权 CLEAR 返回 `403`，不含确认。测试的通知 ACK 在 CLEAR 后判定过期。 |
| 严格结构及降级 | 拒绝多条 v2 观察、数字字符串、空/越界/布尔代次、CLEAR 混发、未知字段。受管 v2 Token 的 v1 观察无法写入。 |

设备专项按回执与 SQLite 状态判断灯态输入。没有把服务端回执当作实体 RGB 测量。

## 主分支既有失败

| 类别 | 基线与本轮证据 | 影响与后续建议 |
| --- | --- | --- |
| 账号同秒重复登录，3 项错误 | `test_logout_revokes_only_current_session`、`test_register_login_and_profile_contract`、`test_restart_preserves_account_and_hashes_not_plaintext` 在两轮均因 `logins.digest` 唯一约束失败 | 复现条件下无法创建第二个登录会话。另行修复唯一会话标识与重复登录行为。单次正常注册、登录和资料往返已另行验收。 |
| 账号注销和过期，2 项失败 | `test_expiry_at_exact_boundary`、`test_logout_and_login_expiry_are_independent_of_discovery` 在两轮均看到本应拒绝的请求返回 `200` | 签名令牌与登录记录的失效语义需要统一。现有账号签名密钥也在源代码中固定，正式发布前应替换为受控密钥。账号认证整改须单独审查。 |
| Windows 静态 JS MIME，1 项失败 | `test_demo_assets_and_health` 在两轮均收到系统给出的 `text/plain`。仅在隔离诊断进程中注册 `.js` 为 `text/javascript` 后，该用例通过 | 会影响依赖脚本 MIME 的浏览器加载。后续在批准的运行时或代理明确静态 JS MIME。未改动系统注册表或应用。 |
| 迁移测试断言落后，基线 2 项失败 | 基线测试写死版本 7，主分支实际到 8。本轮对齐到 9，原有 DDL 失败回滚和数据保留断言均通过 | 对齐测试预期，没有改写历史迁移或直接改旧库版本。 |

复跑命令在 `backend` 目录执行。历史副本仅由测试读取并复制，测试操作副本。

```powershell
$env:PYTHONUTF8 = '1'
$env:GRAVITY_SPRINT5_FIXTURES = (Resolve-Path '../../gravity-fork-pr/firmware/esp32-s3-radar/.pio').Path
& ./.venv/Scripts/python.exe -B -m unittest discover -s tests -v
& ./.venv/Scripts/python.exe -B test_service.py
node --test 'tests/*.test.mjs'
```
