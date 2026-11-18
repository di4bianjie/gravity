# C · 前端证据（2026-11-16）

> 分支 `feat/c-web-radar-live` @ `b895d67`，PR [#1](https://github.com/di4bianjie/gravity/pull/1)
> 命名遵循 `evidence/README.md`：`C-<场景>-<内容>-<YYYYMMDD>-<序号>`

| 文件 | 证明了什么 | 没证明什么 |
| --- | --- | --- |
| `C-build-构建成功-20261116-01.png` | 在这个分支的 `web/` 下 `npm ci`（23 包）+ `npm run build` 通过：77 modules、583 ms、产物三行（index 0.80 kB / css 101.60 kB / js 1,044.64 kB） | 没证明生产环境部署可用；没证明 node 版本之外的环境差异 |
| `C-auth-登录后-20261116-02.png` | 用 `demo / gravity` 登录成功，跳回实验室首页，右上角出现 `demo` 胶囊 | 没证明真实后端（live）的登录；mock 账号是本机的 |
| `C-auth-刷新后仍登录-20261116-03.png` | 刷新后仍是登录态：`localStorage.gravity.auth.v1` 里的 user 还在，胶囊仍显示 `demo` | 没证明换设备/关浏览器后的持久性；`session.js` 只存 user，token 在 sessionStorage |
| `C-auth-退出后回登录页-20261116-04.png` | 点胶囊 → 退出登录：回到 `/login`，提示「已退出登录。」，胶囊变回「登录 / 注册」 | 没测「令牌过期被 401 踢回」这条路径 |
| `C-radar-有节点-20261116-05.png` | mock 下雷达能出结果：节点 7、盘面 7 个光点、右栏「选一个光点」、角标「模拟数据 · 未接入实体雷达」 | 不是真实设备观测；`score` 是前端余弦，不是后端分数 |
| `C-radar-空结果-20261116-06.png` | 空结果分支：节点 0、「没有可见节点」+「服务成功返回了空数组」+「再扫一次」 | 没证明后端返回空数组时的真实链路（这是 mock 的 `setScenario('empty')`） |
| `C-radar-取不到-20261116-07.png` | 断网分支：节点 0、上次 `—`、底部 `LOST`、「这次扫描没有拿到结果」+「重新尝试」 | 没证明真 5xx / 超时（mock 的 `setScenario('error')`） |
| `C-preview-31张总览-20261116-08.png` | `web/preview/` 16 张 + `web/preview/onboarding/` 15 张共 31 张都在，能看清每张内容与文件名 | 不证明这些图在 GitHub 的 PR diff 里能预览——私有库 + Fork PR 的图片代理限制，与文件无关 |
| `C-bluetooth-删除核查-20261116-09.txt` | `bluetooth.js` 删除后全仓无 `createBluetooth` / `isBluetoothSupported` / `requestDevice` 引用，`Preferences.jsx` 只剩 `prefs.bluetooth` 布尔字段；构建通过 | 没证明 Web Bluetooth 在新硬件方案里不需要——这是架构取舍，见 `web/docs/硬件联调_本地桥接.md` |

## 复现

```bash
cd web
npm ci && npm run build        # 第 1 张
npm run dev                    # 第 2–4 张：demo / gravity，登录 → 刷新 → 退出
                               # 第 5–7 张：实验室 → 底部 04 学术雷达 → 页面底部「演示开关」切三态
```

## 关于图片预览

`web/preview/` 的 31 张在 PR 的 **Files changed** 里会显示 `Invalid image source`。
原因：仓库是私有库，PR 来自 Fork，GitHub 渲染图片要过它自己的代理，跨私有 Fork 取不到权限；
匿名访问 `raw.githubusercontent.com` 对该分支与 main 都返回 404，可佐证。
文件本身完好：31 张逐张校验都有 EOI 结束标记、PIL `verify()` 通过。

需要在这一页直接看内容时，看第 08 张总览图即可。
