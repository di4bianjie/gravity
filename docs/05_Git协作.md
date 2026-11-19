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

> **2026-11-15 19:20 实况（组织 Fork 模式）**：主仓库归组织 `di4bianjie` 所有，A/B/C/D 四位队员只有 **Read** 角色 —— **无法向主仓库 push**，只能在自己的 Fork 里推分支、从 Fork 发 PR。这是 GitHub 服务端角色权限强制的，不是口头约定，也比「保护 `main`」更彻底。
> 表格里的「本人」指**本人自己的 Fork**，不是主仓库。E（组织 Owner）是唯一能合并的人。
> 免费私有库的 Branch Protection / Rulesets 会返回 **403（套餐限制）**，所以**不要再尝试设保护，也不要向评委宣称「系统已启用分支保护」**；对外口径见 `docs/17` 第 2.5 节、`docs/10` 第六节。
> PR 至少一名**非作者**复核后由 E 以 **Create a merge commit** 合并（不用 Squash / Rebase，否则原始提交与作者不进主库历史，附件 Git 记录会空）；E 每次合并把复核人、时间、结论记进 `docs/项目记录.md`。

分支生命周期（Fork 模式）：在主仓库 Fork 出自己的副本 → 本地切出 `feat/<岗位>-<主题>` → 提交 → **推到自己的 Fork** → 从 Fork 向 `di4bianjie/gravity:main` 开 PR → 复核 → E 合并 → 删除自己的分支。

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
> 当前 E 本机 `origin` 指向组织主库 `https://github.com/di4bianjie/gravity.git`，队员的 `origin` 应指向**自己的 Fork**。E 的身份已是真名 `刘慧`；每位队员 clone 后必须先设自己的 `user.name` / `user.email`，否则按真名导出的 Git 记录会是空的。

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

## 7 权限强制方式（组织 Fork 模式，已选定）

> **2026-11-15 19:20 用户确认**：组织名 **`di4bianjie`**，主仓库 `https://github.com/di4bianjie/gravity`。
> **不再使用** `Settings → Branches → main` —— 免费私有库的分支保护与规则集必然 403（套餐限制），学生包认证也已确认走不通。改用 **Read 角色 + Fork**：
> - A/B/C/D 只有 **Read**：不能 push 主仓库、不能合并 PR；可以 Fork、从 Fork 发 PR、提交 review；
> - E 是组织 Owner，唯一能合并的人；
> - 合并一律 **Create a merge commit**（不用 Squash / Rebase），保留队员原始提交与作者；
> - 每次合并把 PR 编号 / 作者 / 复核人 / 时间 / 结论记进 `docs/项目记录.md`。
>
> 配置与验证见 `docs/17` 第 2.2 / 2.3 节：桌面 `Gravity_一键推送.bat`（**v8r3**）自动把 `origin` 改成组织地址、降权 Read、开仓库级 Fork，**并用 `PATCH /orgs/{org}` 设置组织层 `members_can_fork_private_repositories=true` 后回读确认**（官方有 API，旧版「只能网页勾」的说法已作废）。11-19 实测组织层与仓库层均为 `True`，已有 3 个私有 Fork。
> **不要向评委宣称「系统已启用分支保护」**；对外口径见 `docs/17` 第 2.5 节与 `docs/10` 第六节。

## 8 五个人的最低门槛

- 至少 3 个有意义的提交（不是「update」）
- 至少 1 个本人发起的 PR 被合并
- 至少 1 个本人复核的 PR
- 附件里 Git 记录与主仓库一致
