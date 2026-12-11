# Gravity 实物验收证据索引

本目录归集历史材料。日志摘录保留原时间戳和原行号，隐藏设备标识、台架地址及请求指纹。SHA-256 对应摘录前的完整原始文件，便于持有原始记录的同事核验。实物镜像哈希见报告，编译产物及实验数据库保存在原工作区。

| 阶段 | 验收口径 |
| --- | --- |
| Sprint 3.6（2026-11-19） | 连续扫描 600 秒，266 轮有效扫描与 266 次成功上报，SQLite 核对 268 条收据。B 停播后等待 TTL，后端和 A 回执均归零。 [已归档串口及报告](../../firmware/acceptance/sprint-3.6/Sprint_3.6_连续运行验收报告.md) |
| Sprint 5（2026-12-06） | 连续扫描 610.0 秒，301 轮扫描，280 轮有效，287 条唯一事件全部 HTTP 200 且配对。长跑窗口内无 CLEAR；另有在线 CLEAR、离线先关灯/复网补传、自然 TTL、认证失效、后端不可达及重连实测。A RGB 目视专项通过。Sprint 5 整体 NOT ACCEPTED，准确灯珠料号和实板电气信息待核实。 [Sprint 5 原报告](../phase-2a-1/evidence/sprint5/FINAL_REPORT.md) |
| Phase 2A-3（2026-12-09） | 隔离 HTTPS 持续 5,806.2 秒。610.4 秒为同一窗口的中间检查点。 |
| Phase 2A-3.1（2026-12-09） | 迟到回执、离线补传、掉电、RGB 目视通过。整体及 CLEAR/TTL 完整时延 NOT ACCEPTED。 [版本和验收记录](PHASE_2A_3_1_FINAL_REPORT.md) |

## 原件与仓库证据

| 原始路径 | 归集证据 | 原件 SHA-256 |
| --- | --- | --- |
| Sprint 5/test-results/stability-test.log | [sprint5-stability-test.log](evidence/sprint5-stability-test.log) | b87f11f253dcf4ea4f040a34286a326caa48e3f4e8870642be0aa148135192d2 |
| Sprint 5/test-results/CLEAR-test.log | [sprint5-CLEAR-test.log](evidence/sprint5-CLEAR-test.log) | d5d3f499f2ded5f288d9a2d82703d170dc438cd89dca896e10df47e673e7d33c |
| Sprint 5/test-results/TTL-test.log | [sprint5-TTL-test.log](evidence/sprint5-TTL-test.log) | 1c494685c2a429fb8270d2f554f2f64be69c217256ae10d1ae43efab801a14e5 |
| Sprint 5/test-results/network-test.log | [sprint5-network-test.log](evidence/sprint5-network-test.log) | d7c6c6206c5f0c75ab5a2fd58156f5130a3440a01164f1af7835ab47052c6339 |
| Sprint 5/test-results/abnormal-test.log | [sprint5-abnormal-test.log](evidence/sprint5-abnormal-test.log) | 91f896e25f3a35972bbeb2133be16ef4ee42a34f6a8fa8e0a2751f2f4568bdc6 |
| Sprint 5/evidence/backend/stability-http-summary.json | [sprint5-http-summary.json](evidence/sprint5-http-summary.json) | d1297b298d16d4afa40722c7d3bef234d603edda9109a67c76a082622fe8d251 |
| 2A-3/evidence/stress-verified.log | [phase2a3-stress-verified.log](evidence/phase2a3-stress-verified.log) | b4ca4cdfb1ee1b9df095d003df8c9d9c3869b6f2f94bbb954279e7b77d68c9a9 |
| 2A-3/evidence/A-serial.log | [phase2a3-A-clear-182.log](evidence/phase2a3-A-clear-182.log) | fdfa5ab1dc844e949aebeba4d15f9eea46c13eb391d58eb942156a6ae511c5e2 |
| 2A-3/evidence/B-serial.log | [phase2a3-B-clear-182.log](evidence/phase2a3-B-clear-182.log) | 6f3cff0bc5fbdcba3e0c721ac148079c5b94a41be348c94adb4abf4628d276e6 |
| 2A-3/evidence/proxy.log | [phase2a3-upstream-clear-182.log](evidence/phase2a3-upstream-clear-182.log) | dbb52bec52a4a1aae8f09a8f985346c958990a35f30d93d12da77d0c73ebeb18 |
| 2A-3.1/evidence/certificates.log | [phase2a31-certificates.log](evidence/phase2a31-certificates.log) | 8dd98da40fade4eea0f3e5fe04af2ebf4752433d0d46b0c23f7172d77e784ac7 |
| 2A-3.1/evidence/cleanup.log | [phase2a31-cleanup.log](evidence/phase2a31-cleanup.log) | 76009421f3feb12b59bc18ed2503950955368c6d5c6dce75358c608134c6516c |
| 2A-3.1/evidence/database.log | [phase2a31-database.log](evidence/phase2a31-database.log) | 7ff926f915109895a4c43d6533a49c69a04e307001ee445467bf83df2c8ca68f |
| 2A-3.1/evidence/results.log | [phase2a31-results.log](evidence/phase2a31-results.log) | 8130d3d54e84501d960a618aaf9e424fc376755df87305eda594a026a90e2748 |
| 2A-3.1/evidence/proxy.log | [phase2a31-proxy.log](evidence/phase2a31-proxy.log) | 8aea15981744b7b35f72144e0e97a109ce143e045ba95ad22381ca2f3625d36d |
| 2A-3.1/evidence/request-trace.log | [phase2a31-request-trace.log](evidence/phase2a31-request-trace.log) | f0088e07e3fbe06ed9f523ebcd5d286f46c63ead48a60bc47fef8ceb7906dd59 |

另见 [本轮归集软件验证](CONSOLIDATION_VERIFICATION.md)。
