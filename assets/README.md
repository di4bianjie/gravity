# assets/ · 岗位 D

> 归属：D 官文婧 ｜ 状态：**已并入 v0.1.0**（源 + 发布件 + 哈希清单 + 命名表齐）

## 文件清单

| 文件 | 大小 | 作用 |
| --- | --- | --- |
| `gravity_lab_v0.1.0.glb` | 2.98 MiB | 发布件，与前端 `web/public/models/lab/00_scene.glb` 逐字节相同 |
| `gravity_lab_v0.1.0.blend` | 2.30 MiB | Blender 5.2.1 源文件，与发布件同版本、同几何、同名 |
| `SHA256.txt` | 1.5 KB | 三处哈希：本目录 GLB / 本目录 .blend / 前端 GLB |
| `objects.json` | 4.2 KB | 节点名 → 页面入口的机器可读契约（`roomScene.js` 注释里点名要的那份） |
| `物件命名表.csv` | 2.6 KB | 20 个节点逐个：实测面数、是否可点击、入口编号、前端引用位置、改名风险 |
| `模型指标_实测.md` | — | D-4 实测：体积、面数、primitive、材质，含与验收线的对照 |
| `低配与兜底说明.md` | — | D-5：测了什么、没测什么、加载失败时代码怎么走 |
| `tools/glb_stats.py` | — | 统计工具，无第三方依赖 |
| `tools/glb_to_blend.py` | — | 把发布件导回 Blender 另存 `.blend` 的可复现脚本 |

## 并入口径（D-1 ~ D-6）

- [x] `.blend` 源文件与发布 GLB **同版本号**（均为 v0.1.0）
- [x] `SHA256.txt` 记录三处哈希：`assets/*.glb`、`.blend`、`web/public/models/lab/*.glb`
- [x] 物件命名表，逐条对应前端回调（`物件命名表.csv` + `objects.json`）
- [ ] 体积 ≤ 5 MB ✅ / **三角面 ≤ 约 5 万 ❌ 实测 60,114，超 20.2%**
- [x] 二进制大文件说明：未用 LFS，理由写在 `模型指标_实测.md` 第 5 节

体积达标、面数未达标，如实标注。这一版不改模型的理由（发布件已在前端跑通、
改面数必须 C 同步替换并重回归）写在 `模型指标_实测.md` 第 4 节。

## 为什么必须核哈希

D 改了模型但 C 那边还是旧文件时，会出现「新名字配旧几何」——点不到书架，却查不出是谁的问题。
复制后核一次 SHA256，比事后联调两小时便宜。

```bash
# 仓库根目录，一条命令核全部三处
sha256sum -c assets/SHA256.txt
```

现状：`assets/gravity_lab_v0.1.0.glb` 与 `web/public/models/lab/00_scene.glb`
都是 `b0fce572…`，逐字节相同。

## 命名约定（**已纠正草案，以本表为准**）

前端 `web/src/three/roomScene.js` 的 `ENTRANCES` 用 `getObjectByName` 直接认名字，
所以「正式命名」不是重命名，而是**承认现状**：

| 入口 | 节点名（实际） | 点击后进入 | 草案写法 | 结论 |
| --- | --- | --- | --- | --- |
| 01 书架 | `nav_bookshelf` | community 问答 | `nav_bookshelf` | 一致 |
| 02 终端 | `lab_terminal` | terminal 问答/申请 | ~~`nav_terminal`~~ | **草案错，按 `lab_terminal`** |
| 03 书桌 | `lab_table` | profile 个人资料 | ~~`nav_desk`~~ | **草案错，按 `lab_table`** |
| 04 学术雷达 | `lab_radar` | radar 兴趣雷达 | ~~`nav_radar`~~ | **草案错，按 `lab_radar`** |

> 谁照草案改名，终端、书桌、雷达三个入口会同时点不动，而且页面不报错——只是没反应。
> 正式命名以 `objects.json` 为准，请 E 同步进 `docs/04`，C 的回调表不需要改。

另有 5 个节点「有代码引用但不作入口」，改名同样会静默失效：
`nav_sign`（铜牌翻转）、`lab_switch`（开关摆设）、`room_shell`（房间外壳）、
`pendant`（吊灯）、`chair`（椅背倾斜）。详见 CSV 的「引用」列。
