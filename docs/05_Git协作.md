# Git 协作规范

> 维护人：E ｜ 版本 v1.0 ｜ 2026-11-15
> 目标：五份改动合进一份历史，每人能找到自己的提交、复核人和合并结果。

## 1 分支模型（够用就好，不要复杂化）

| 分支 | 用途 | 谁能推 |
| --- | --- | --- |
| `main` | 唯一共同历史，永远可构建 | 只经 PR 合并 |
| `feat/<岗位>-<主题>` | 功能，例：`feat/b-port-8000` | 本人 |
| `fix/<岗位>-<主题>` | 修缺陷，例：`fix/c-radar-empty-state` | 本人 |
| `docs/<主题>` | 文档 | 本人 |
| `exercise/<岗位>` | 阶段 1 的冲突演练分支，用完即弃 | 本人 |

> **2026-11-15 实况**：自动设置 branch protection 返回 403。已核实这是**套餐限制**（个人账号 + GitHub Free + 私有库不提供 Branch Protection / Rulesets，且协作者只能被授予 Write），不是 token 权限、不是空库、也不是脚本写错 —— **重跑脚本不会生效**。`main` 目前**没有被 GitHub 技术保护**，任何人仍能直接 push。三条可行路径与操作步骤见 `docs/14_仓库权限与PR强制方案.md`（首选学生开发包免费升 Pro）。
> 因此「只经 PR 合并」是**团队约定**而非系统强制：每位同学自觉切功能分支，PR 至少一名**非作者**复核后由 E 合并；E 每次合并把复核人、时间、结论记进 `docs/项目记录.md`。
> 文档里凡写「`main` 已保护」的地方，一律按本条理解；**不要向评委宣称系统层面已启用保护**。

分支生命周期：切出 → 提交 → 推远端 → 开 PR → 复核 → 合并 → 删除。

## 2 提交信息

```
<类型>(<范围>): <一句话做什么>

<为什么这么做 / 影响谁>
```

- 类型：`feat` `fix` `docs` `test` `chore` `refactor`
- 范围：`firmware` `backend` `web` `assets` `integration` `docs` `ci`
- 例：`feat(backend): 监听端口改为 8000 并导出 openapi.json`
- **一个提交只做一件事**。同时改端口又删旧文件，出问题无法二分。

### 提交前必查（三条）

```bash
git status                       # 看清哪些是未跟踪的本地文件
git diff --cached --stat         # 看清将要提交的范围
git diff --cached                # 有没有 .env / 口令 / 数据库混进来
```

**禁止入库**：`.env`、口令、完整 token、`*.sqlite`、`node_modules/`、`web/dist/`。已误入历史的凭据，先**轮换**再清理历史，不能只删文件。

## 3 PR 要求（缺一项不予合并）

1. 标题写清「改了什么」，正文写「怎么重做」。
2. 附**本机实际输出**（命令 + 结果），不是「应该能跑」。
3. 写明**未执行**的部分。
4. 至少一名**非作者**复核通过。
5. CI 绿灯（未启用保护时，E 按同一清单人工核）。

PR 模板见 `.github/pull_request_template.md`。

## 4 冲突处理（阶段 1 的必考题）

```bash
git fetch origin
git merge origin/main          # 在自己的干净功能分支里做
git status                     # 看哪些文件冲突
# 打开文件，读双方文本，改成双方都认可的记录，删掉 <<<<<<< ======= >>>>>>>
git add <file>
# 复跑受影响的检查
git commit
git push
```

不确定时先 `git merge --abort` 回到合并前。
**公共字段冲突**（接口字段名、端口、物件名称）必须由**原发送方 + 接收方**共同签收，不能由合并者单方面决定。

## 5 首次初始化（E 执行过一次，供复盘/重建参考）

```bash
git init -b main
git add .
git diff --cached --stat
git commit -m "chore: 初始化 Gravity 主仓库（阶段0 架构与目录）"
git remote add origin <私有仓库地址>
git push -u origin main
```

远端已有历史时先 `clone` 并审阅，**禁止强推覆盖**。

> 完整的「本地怎么搭 + 远端私有库怎么建 + 五人怎么接进来」见 `docs/09_仓库搭建手册.md`。
> 当前仓库**还没有 `origin`**，且本地身份是占位的 `Gravity E`：每人 clone 后必须先设自己的
> `user.name` / `user.email`，否则按真名导出的 Git 记录会是空的。

## 6 导出个人 Git 记录（附件硬性项）

```powershell
# Windows / PowerShell，在仓库根目录执行
.\tools\export_git_record.ps1 -Name "张三" -Role "B"
```

生成到 `evidence/git/`：

| 文件 | 内容 |
| --- | --- |
| `B_Git记录.txt` | 本人提交明细：短哈希、日期、分支、改动统计、message |
| `Git记录_团队图.txt` | `git log --graph --oneline --all`，能看到五分支与合并点 |
| `B_PR清单.csv` | 从远端 PR 导出后手工补复核人（无远端时留空并注明） |
| `B_贡献统计.txt` | `git shortlog -sne` 与增删行数 |

**合格判据**：`git log --all --author="张三"` 能查到你交上去的每一条记录。查不到 = 记录不实，退回。

## 7 保护分支（GitHub）

`Settings → Branches → main`：要求 PR、要求 1 名复核、要求状态检查通过。

> **前提**：这一步在当前账号会直接 403 —— GitHub Free 的私有库不提供分支保护**也不提供规则集**，且个人私有库的协作者没有 Read 档位。
> **2026-11-15 18:40 更新**：学生包（学校邮箱 / GitHub Education 认证）已确认走不通，原「A 申请 Student Developer Pack」路径作废。**当前执行 `docs/17_学生包不可用时的替代方案.md`**：
> - **A'（首选）** 把仓库转到免费组织，队员只给 **Read**，在自己 Fork 里提交、从 Fork 发 PR —— 服务端强制「不能 WRITE」，零成本、仍私有；
> - **C** 直接买 GitHub Pro（约 $4/月），全队无感、系统强制分支保护；
> - **B** 维持现状，人工 PR 复核 + 自动告警留痕（零迁移，非系统强制）；
> - 改 Public 不推荐（会公开教材 PDF 与真名台账）。
>
> 在 A'/C 落地前，**E 按同一清单人工审核并记录在 `docs/项目记录.md`**，这不构成跳过复核的理由；也**不要向评委宣称系统已启用保护**。

## 8 五个人的最低门槛

- 至少 3 个有意义的提交（不是「update」）
- 至少 1 个本人发起的 PR 被合并
- 至少 1 个本人复核的 PR
- 附件里 Git 记录与主仓库一致
