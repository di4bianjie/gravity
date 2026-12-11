# Gravity 设备协议 v1/v2 · Phase 2A-1

设备使用 `POST /api/v1/device/events`、`Content-Type: application/json` 和 `X-Device-Token`。同一条路由在 OpenAPI 中公开三个请求模型。它们的有效输入互斥。健康检查仍为 `GET /api/v1/health`。

| 请求 | 结构 | 验证 |
| --- | --- | --- |
| v1 批次 | `{events:[...]}`，每项仅有 `event_id`、`token`、`rssi` | 0–32 项。保留空批次、账号范围的匹配快照和原有规则模式提醒。 |
| v2 观察 | `{events:[{event_id,token,rssi,generation}]}` | 恰好 1 项。`generation` 为 `1..4294967295` 的整数。 |
| v2 CLEAR | `{events:[],revocation:{token,generation}}` | `events` 必须存在且为空。撤销对象仅接受两个列出的字段。 |

`event_id` 长度为 1–80 字符，按 Host 去重。`token` 是 32 个十六进制字符，查验时统一为小写。RSSI 为 `-127..0` 的整数。三个模型均拒绝未知字段、数字字符串、将布尔值用作整数、空代次和混合请求。无效请求返回 `422 INVALID_REQUEST`。

## 回执、代次与租期

| 情况 | HTTP 与关键字段 | 数据库行为 |
| --- | --- | --- |
| v1 成功 | `200`，沿用 `accepted`、`nodes`、`feedback`、`ttl_seconds`，规则模式仍可返回 `algorithm_version`、`tag_version` 和通知 | 沿用 v1 指纹、账号范围结果和通知重试。受管或归档的 Session Token 不接受无代次观察。 |
| v2 首次接受 | `200`，`accepted:1`，`paired_match` 为布尔值 | 同事务写收据、精确 `(Host, Beacon)` 观察、会话代次及首次匹配截止时间。 |
| v2 同 ID 同内容 | `200`，`accepted:0`。只在该事件首次匹配且当前仍有效时返回正向回执 | 只读复核。既有截止、`seen`、RSSI、收据、代次、通知状态均无更新。TTL 上限为原事件剩余时间和当前精确匹配的剩余时间中较小者。 |
| 同 Host、同 ID、内容变更 | `409 EVENT_ID_CONFLICT` | 回滚整个事务。v1/v2 协议形状的差异也计入指纹。 |
| v2 旧代、已撤销同代、已到期或被轮换的会话 | `200`，`accepted:0`、`paired_match:false`、`nodes:[]`、`feedback:{match_count:0,led:"off"}`、`ttl_seconds:0` | 无新增观察。已过期的旧收据保持无配对，即使同代已有有效的新观察。 |
| v2 CLEAR 获确认 | `200`，空匹配回执，`revocation_generation` 等于请求代次，`revocation_outcome` 为 `applied`、`already_revoked` 或 `superseded` | 同代撤销写入一次。低代 CLEAR 不影响高代。已轮换会话的允许补报只更新旧会话历史，当前会话的观察保留。 |
| 未知 Session、其他 Host 或 Beacon、已解除配对 | `403 PAIR_SESSION_FORBIDDEN`，错误对象无撤销确认字段 | 不生成收据或代次。 |
| 设备凭证缺失、失效或到期 | `401 DEVICE_UNAUTHORIZED` | 不处理设备操作。Host 用户撤回发现授权时返回 `403 DISCOVERY_DISABLED`。 |

观察窗口为 60 秒。首次匹配截止还受 Session 和匹配依据中最早失效时间约束。v2 结果复用现有 `rules` 或 `legacy` 评分，并始终限定到请求所属的 Host 与 Beacon。网页雷达保持账号范围。v2 回执未发放通知命令，原通知和 ACK 路径仍可使用。CLEAR 会失效该会话相应的待发提醒。

SQLite 写事务按顺序执行比较、更新和清理。若 CLEAR 先提交，旧代无法复活，合法新代可提交。若新代先提交，旧 CLEAR 只确认 `superseded`。轮换或过期会话仅在原配对仍有效、原 Host 仍能认证且距离会话到期未满 7 天时受理历史 CLEAR。发现撤回或解除配对立即终止这项权限。

## A 板应用回执的条件

按请求序号、事件 ID、Session、代次和本地灯态版本匹配回执。处理有效 BLE CLEAR 时立即撤掉本地有效租期。到期以本地单调时钟判断。`accepted:0` 的重复回执只能维持或缩短同一事件当前尚有效的灯态，首包丢失且灯已熄灭时，等待下一条新鲜事件的首次有效回执。旧代 CLEAR 的确认只用于结束它自己的重试。

Phase 2A-1 验证了实际 SQLite 事务和 HTTP 回执。实板状态以 [Phase 2A-3.1 记录](../phase-2a-3-1/PHASE_2A_3_1_FINAL_REPORT.md) 为准。

## 链路、环境与身份

B 广播会话、代次和认证撤销帧。A 扫描广播并测量 RSSI，以设备认证提交观察与撤销。A 根据当前会话、代次、请求标识和本地单调时钟应用反馈。网页使用账号 Bearer 访问雷达接口，消费后端生成的节点。两种认证身份由后端分别检查。

| 用途 | 地址及状态 |
| --- | --- |
| Phase 2A-3.1 实板隔离 HTTPS | `https://gravity.test:8443`。保留此已验收配置，使用台架 CA 和局域网解析。 |
| 隔离 FastAPI 开发入口 | `http://127.0.0.1:8000` 为默认本机示例。历史 HTTPS 台架代理转发至隔离 Uvicorn 动态端口。 |
| 公网候选及历史地址 | 见 [公网集成交接清单](../../docs/21_公网集成_待决项与交接清单.md)。本轮只读探测中旧地址返回 502。新候选健康返回 200 / 0.5.0，设备路由在 OpenAPI 中只声明 v1 Batch。 |
| 魔搭 | BLOCKED。平台认证、正式设备入口、部署 Git SHA 和共用数据卷待部署方提供。 |

HTTPS 根地址由本机固件配置提供。设备发送 `Content-Type: application/json` 和 `X-Device-Token: <DEVICE_TOKEN>`。事件体内的 `token` 是短期配对会话凭据。健康检查使用 `GET /api/v1/health`。

## BLE CLEAR 到后端

1. B 启动当前代次的认证撤销广播并清除本地租期。A 验证配对密钥、会话和代次。
2. A 使本地反馈和当前租期失效，取消该代次的待处理观察并驱动 RGB 熄灭。旧请求的迟到回执无法恢复灯态。
3. A 记录原代次和 Session 的待确认撤销。在线立即上报，离线先完成本地失效，连网后提交原代次。
4. 后端在事务内比较代次、撤销对应会话并清掉匹配。A 用同一代次的 `applied`、`already_revoked` 或 `superseded` 确认结束该代次的补传。
5. 可信应用认证失败触发关灯。网络或网关的可重试故障使撤销留在待同步状态并触发退避。平台 HTML、跳转或不完整回复按网关或传输异常诊断。事件 ID 与内容冲突返回 `409 EVENT_ID_CONFLICT`，该事务回滚。

## 请求和响应示例

以下字段和账号均为合成夹具。全零会话仅表示格式，联调请使用获授权的隔离凭据。

### 普通观察，首次匹配

复用测试的 `event-7`、代次 7、RSSI −55、时钟 `1800000000` 与共同关注“微积分”的规则模式数据。请求和预期 HTTP 200 完整响应如下。来源为 `backend/tests/test_phase2a_device.py:38`、`:76`、`:98`，以及 `backend/matching_service.py:45`。

```json
{
  "events": [
    {
      "event_id": "event-7",
      "token": "00000000000000000000000000000000",
      "rssi": -55,
      "generation": 7
    }
  ]
}
```

```json
{
  "accepted": 1,
  "algorithm_version": "nearby-rules-v1",
  "tag_version": "tags-v2",
  "nodes": [
    {
      "user_id": 2,
      "nickname": "beaconowner",
      "score": 1.0,
      "reason": "共同关注微积分",
      "method": "nearby-rules-v1",
      "last_seen": 1800000000,
      "signal": "observed",
      "rssi": -55,
      "demo": false,
      "match_score": 100.0,
      "matched": true,
      "pair_key": "1:2",
      "primary_channel": "interest",
      "channels": [
        {
          "type": "interest",
          "score": 1.0,
          "matched_tags": [
            "calculus"
          ],
          "unmet_tags": [],
          "reason": "共同关注微积分"
        }
      ],
      "channel_scores": {
        "question": 0.0,
        "project": 0.0,
        "skill": 0.0,
        "interest": 1.0
      },
      "mutual_help": false,
      "channel_count": 1,
      "expires_in_seconds": 60
    }
  ],
  "feedback": {
    "match_count": 1,
    "led": "on"
  },
  "ttl_seconds": 60,
  "paired_match": true
}
```

### CLEAR，撤销原代次

已有第 7 代匹配时，以下请求预期 HTTP 200。重发同一 CLEAR 返回相同结构，`revocation_outcome` 为 `already_revoked`。第 8 代已生效时，再发第 7 代 CLEAR 仍确认第 7 代，结果为 `superseded`，保留第 8 代。来源为 `backend/device_v2.py:92` 和 `backend/tests/test_phase2a_device.py:209`、`:228`。

```json
{
  "events": [],
  "revocation": {
    "token": "00000000000000000000000000000000",
    "generation": 7
  }
}
```

```json
{
  "accepted": 0,
  "nodes": [],
  "feedback": {
    "match_count": 0,
    "led": "off"
  },
  "ttl_seconds": 0,
  "paired_match": false,
  "revocation_generation": 7,
  "revocation_outcome": "applied"
}
```

### 409，同一事件 ID 的内容改变

同一 Host 已成功提交 `event-7` 后，用相同事件 ID 和 Session Token 只把 RSSI 从 −55 改为 −42。预期 HTTP 409。单独把代次从 7 改为 8 也是测试覆盖的冲突样例。服务端以 Host 与事件 ID 查收据，对规范化 Token、RSSI 和代次计算指纹，冲突无部分写入。来源为 `backend/device_v2.py:43`、`backend/app.py:110` 和 `backend/tests/test_phase2a_device.py:259`。

```json
{
  "events": [
    {
      "event_id": "event-7",
      "token": "00000000000000000000000000000000",
      "rssi": -42,
      "generation": 7
    }
  ]
}
```

```json
{
  "error": {
    "code": "EVENT_ID_CONFLICT",
    "message": "同一主机的 event_id 已用于不同内容"
  }
}
```

缺失或失效的设备凭据返回 `401 DEVICE_UNAUTHORIZED`。会话未知或 Host 无此配对权限时返回 `403 PAIR_SESSION_FORBIDDEN`。正向配对回执依赖有效的配对、发现授权和匹配数据。上述 JSON 已用实际请求模型和处理函数配合模拟查询结果核对，未启用服务或数据库。

## 源码、台架与部署版本

- 仓库为 [di4bianjie/gravity](https://github.com/di4bianjie/gravity)。Phase 2A-1 原本地分支 `feat/gravity-phase-2a-1` 的 HEAD 为 `41d3d39c1662286a1a9da6a892c1fb86d122cc19`，其 14 个变更与独立归集提交 `8941d13f78e3e95ef3ad58a2ca8f44cb58d068a1` 的后端代码逐文件比对一致。新增迁移为 [009_device_pair_sessions.sql](../../backend/migrations/009_device_pair_sessions.sql)。
- Phase 2A-3.1 隔离台架从同一仓库加载 FastAPI，声明应用版本 `0.5.0`，后端 Git tree 为 `896362399d383679e011e74623ad6c707ba121c0`。归集提交与该台架源码树一致。`c8659f146cb53dea76236e5f9dd7f9ab08fc90be` 是 A 板 Phase 2A-2 的混合开发基线，提供后端源码比对线索。台架运行日志和魔搭均无可确认的后端部署构建 SHA。
