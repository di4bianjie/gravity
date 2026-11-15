# integration/ · 岗位 E 的集成工具

> 三个脚本，全部只用 Python 标准库（无需先装依赖）。

## 1 环境体检

```bash
python integration/doctor.py
```

查 git / node / python 版本、锁文件、固件与模型是否就位、端口 8000 与 5180 状态、已跟踪文件里有没有 `.env` / 数据库 / 密钥。
结果写 `evidence/env-<日期>.md`。有 FAIL 时不要往下联调——环境问题会让后面每个失败都无法归因。

## 2 五分支冲突演练（阶段 1）

```bash
python integration/git_drill.py            # 用临时仓库，跑完即弃
python integration/git_drill.py --keep     # 保留临时仓库，便于手工翻看
```

产出：一张合并图 + 断言（5 个合并提交、工作树干净、标签已建）。冲突文件是 `handoff.txt`，A 与 B 改同一行，由 E 解决为双方记录共存。

这是**机器可读的演练证据**，可以贴进 `evidence/git/`。团队自己还要在真实仓库演练一次（见 `docs/05` 第 4 节）。

## 3 软件闭环（阶段 4）

```bash
python integration/run.py                  # 默认打 http://127.0.0.1:8000
python integration/run.py --serve          # 顺带起静态服务，手工点书架
```

按教材约定**只接课堂替身 `/lab/*`**，不碰正式 `/api/v1` 的待确认语义。覆盖 API-01…04：

| 编号 | 断言 |
| --- | --- |
| API-01 | 非法主机凭据 → 403，无回执 |
| API-02 | 两条观察入库，丙 1.0 排在乙 0.3333 前，理由含共同标签 |
| API-03 | 重传同一 `event_id` → `accepted=0` |
| API-04 | 撤回后节点移除，迟到观察被拒 |
| API-05/06 | 60 s 观察窗、1800 s 会话——**需要可控时钟，本脚本跳过并写明原因**，不伪造 |

后端没起时退出码 2 并打印启动命令，不会假装通过。日志写 `evidence/integration/run-<时间戳>.log`。

## 约定

- 所有身份都是合成账号（`gravity-fixture-only`），不是真实凭据。
- 随机 `event_id`；只有重试测试才刻意复用原号。
- 每个脚本都往 `evidence/` 留可读产物，不接受「跑过了」这一句话作为证据。
