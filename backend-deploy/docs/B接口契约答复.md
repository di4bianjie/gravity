# B 对团队接口契约的书面答复

日期：2026-11-16。答复人：B 刘昊昱。对应团队 `docs/04_接口契约.md` 第 3.1～3.9 项，依据本次 v0.5.0 实际代码与测试，不代表 A/C/E 已签收。

| 项目 | B 当前实现与答复 | 接入需要确认的事项 |
| --- | --- | --- |
| 3.1 雷达路径 | `GET /api/v1/radar`；另有 `/api/v1/nearby-matches`，没有 `/api/v1/radar/nodes` | C 当前路径不能直接接入；建议 C 改调 `/radar`，若要兼容别名须另提变更并联测 |
| 3.2 认证头 | 用户为 `Authorization: Bearer <用户令牌>`；主机为 `X-Device-Token: <设备令牌>`，两者不可互换 | A 使用实际设备头名；C 只持用户登录令牌。不要使用草案示例名 X-Device-Credential |
| 3.3 时间编码 | `last_seen` 为 UTC Unix **秒整数**；`expires_at` 同为秒，`ttl_seconds` 是剩余秒数 | 与 C 的毫秒假设不符。建议 C 的显示层把秒乘 1000；若团队改为毫秒，需 B 同步所有端点和测试后再冻结 |
| 3.4 响应包装 | 无统一 `data` 外层；`GET /radar` 返回含 `nodes`、`ttl_seconds` 的对象，设备列表是裸数组。不同端点按 OpenAPI 登记 | C 应读取 `radar.nodes`，保留 TTL；不能把雷达顶层当裸数组 |
| 3.5 错误结构 | `{"error":{"code":"…","message":"…"}}`，并使用相应 HTTP 状态码；无效主机凭据为 401 / DEVICE_UNAUTHORIZED，权限拒绝可为 403，冲突 409，校验失败 422 | 教材 `/lab` 非法主机样例的 403 与本版 401 有差异；本版固定检查 401。失效、撤回或未知信标事件在有效主机批次中忽略，可返回 HTTP 200、accepted=0；不要解释成匹配成功 |
| 3.6 score | `score` 是 0～1 的数字；`match_score` 是新规则额外的 0～100 数字，不能混用或改成百分比字符串 | C 使用 score；展示百分比可由 score × 100 得到 |
| 3.7 撤回 | 用户调用 `PUT /api/v1/consent`，JSON 为 `{"enabled":false}`。开启用 true；公开资料另由 `PUT /api/v1/me` 的 public 管理 | 撤回会作废本人信标会话并清理本人主机观测；候选读取也检查发现授权。重新开启后须重新签发信标会话，不能复用旧 token |
| 3.8 阈值取等 | 兴趣 Jaccard 严格 `> 0.20`，等于 0.20 不入选；legacy 使用同一兴趣阈值。新规则技能 ≥0.50、问题和项目 ≥0.60，任一有效通道达标可入选 | 不能把多通道总体 score 一律按兴趣阈值解释。等值边界已有规则测试；需要冻结团队本期算法模式 |
| 3.9 AI 检索 | 本期没有 `POST /api/v1/ai/search` | C 标注“未开放”，不要把该端点接入成功写进验收 |

## 额外字段与算法差异

- `user_id` 现为**整数**，团队草案写的是 string。C 应按稳定 ID 关联，不按昵称；具体转换需 C/E 签收，本轮未改 `web/`。
- 默认 `GRAVITY_MATCHING_VERSION=rules`，`method=nearby-rules-v1`，支持兴趣、技能、问题和项目四通道；设为 `legacy` 并重启后，雷达和设备上报统一采用 `jaccard-v1`。该开关不是旧程序或旧数据库回退。
- `signal="observed"` 仅表示已观察，`rssi` 为整数 dBm，不表示方向、距离或已经完成硬件校准。
- 设备响应包含 `accepted`、`nodes`、`ttl_seconds` 和 `feedback`。feedback 保留 `match_count`、`led`（on/off）；rules 另有 `notifications` 列表，协议与确认边界见[实施说明](实施与接口说明.md)。软件 ACK 不能证明实板收到。
- 观察显示窗口 60 秒、信标会话最长 1800 秒，互不替代。无匹配可正常返回空 nodes；不存在后端推送，撤回通过后续读取和 TTL 清理反映。

## 待 A/C/E 签收

本次只提交 B 的实现答复，不改 E 维护的公共契约，也不替其他岗位签字。需联合确认雷达路径、时间单位、ID 类型、默认算法和认证头；按团队流程同步公共契约、脱敏样例及调用端，联测后由 E 冻结。当前正式前端、跨电脑和真实 ESP32/BLE 均未通过联调。

接口文件：[OpenAPI](openapi.json)；验收证据：[2026-11-16 记录](仓库交付验证.md)。
