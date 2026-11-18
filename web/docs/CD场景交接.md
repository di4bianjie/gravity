# C / D 场景交接

> 这份文件是前端与三维之间的边界说明。
> **现状：场景已换成 D 的正式交付**——《Gravity_实验屋_资产包》v2
> （整场景 `00_scene.glb` + 20 个独立物件 GLB + `layout.json` / `objects.json`）。
> C 侧不再生成任何房间几何，只负责装载、取景与入口挂载。

## 1. 模块边界

```js
const handle = await mountScene({
  container,   // HTMLElement：放画布的容器，由 SceneHost 提供
  assetUrl,    // string | null：模型地址（当前实现固定读 public/models/lab/00_scene.glb）
  onNavigate,  // (page: 'profile'|'radar'|'community'|'terminal') => void
  onStatus,    // (message: string) => void，只用于读屏播报
  onHover,     // (info | null) => void，info = { no, label, desc, act, page, x, y }
  onInteract,  // ({ type: 'drag' } | { type: 'enter', page }) => void，新手教程用它判过关
  onReady      // () => void，首帧渲染完成后调用；载入界面等这个信号
});

handle.dispose();                       // 必须：停循环、删监听、释放几何/材质/贴图
handle.setTourProgress(p);              // p ∈ [0,1]，介绍页的滚动进度 → 机位
handle.endTour();                       // 结束介绍，镜头平滑回到默认机位并交还控制
handle.focusOn(id, { duration, hold, ease }); // 直接补间到某个机位（教程与入口共用）
handle.release();                       // 归还机位，1.05 秒回到默认
handle.projectHotspot('radar');         // → { x, y } | null（视口坐标），教程的假光标用
handle.highlight('radar', 2400);        // 临时点亮某个物件 ms 毫秒（演示用）
```

约定：

- `mountScene` 返回 Promise，成功后必须给出含 `dispose()` 的对象；
- **`onReady` 必须真的在首帧之后调用一次**。载入界面会一直等到它，
  提前调用会让用户看到还没画完的房间；
- 六个介绍机位（`door / shelf / terminal / desk / radar / outro`）必须让被讲的物件
  落在画面**右侧**，左下角留给文案；`frame` 就是干这件事的（见 §2.4）；
- `projectHotspot(page)` 必须返回**当前相机**下该物件焦点的视口坐标，
  不在视锥内返回 `null`；教程靠它把假光标放到物件上；
- 允许的页面名只有四个，`SceneHost` 会再校验一次，不把任意字符串当路由；
- 组件卸载时立即 `dispose()`；若模块在卸载之后才加载完成，**由调用方立即释放**
  （`SceneHost.jsx` 已实现）；
- 场景不得自行改 `window.location` 形成第二套路由。

## 2. 正式模型的接入现状

### 2.1 资源

| 项 | 值 |
| --- | --- |
| 源包 | `Gravity_实验屋_独立物件包.zip` → `models/00_scene.glb` |
| 落地路径 | `public/models/lab/00_scene.glb` |
| 体积 | 2.98 MB（构建后 `dist/` 内 3056 KB） |
| 规模 | 60,114 三角面 / 20 个根节点 / 95 个材质 |
| 坐标系 | glTF Y-up、单位米；**顶点已是世界坐标，根节点无位移** |
| 包围盒 | x ∈ [-2.34, 2.34]，y ∈ [-0.02, 2.65]，z ∈ [-1.84, 1.80] |

因为根节点没有位移，`GLTFLoader` 出来的 `gltf.scene` 直接 `add` 进场景即可，
不需要按 `layout.json` 再摆一遍位。`layout.json` 只在需要单独摆放某个独立物件
（例如以后换成工作台版本）时才有用。

### 2.2 实现要点

- 装载：`GLTFLoader` + `RoomEnvironment` IBL（金属件没有环境贴图就是一块黑）、
  `ACESFilmicToneMapping`（曝光 1.12）、`PCFSoftShadowMap`；
- 灯光全部由 C 重新布：半球光压底色 + 主平行光（暖白，投影）+ 边缘补光 +
  门上方的点光；再把 `pendant`（吊灯）与 `lamp`（台灯）两个节点各挂一盏
  SpotLight，屋子才有两滩真实的光池，而不是平光；
- **天空隔离**：模型的 `MAT_Sky*` / `MAT_Horizon` 材质自带高自发光，被室内灯一照
  窗户会白成一片。装载后把这两个材质的 `color` 归零、`roughness=1 / metalness=0`，
  只保留自发光本身，窗外才留得住夜色；
- 交互：`Raycaster` 打在 `model` 上，命中后沿 `parent` 链往上找最近的入口节点
  （因为独立物件的网格是嵌套的）；悬停时只给**非自发光**材质加一点琥珀色，
  避免把雷达的 LED 和屏幕也一起点亮；
- 生命周期：`ResizeObserver` 自适应，卸载时 `disposeObject(scene)` 统一释放。

### 2.3 入口 ↔ 节点

节点名取自 D 的 `objects.json`，已经在 `src/three/roomScene.js` 的 `ENTRANCES` 里写死：

| 序号 | 页面 | GLB 节点 | 面板文案 | 命中点（世界坐标） |
| --- | --- | --- | --- | --- |
| 01 | community | `nav_bookshelf` | 书架 · 一整面墙的问题 | `[-0.86, 1.82, -1.44]` |
| 02 | terminal | `lab_terminal` | 终端 · 不替你做研究 | `[0.50, 1.02, -0.79]` |
| 03 | profile | `lab_table` | 书桌 · 你的研究方向收在这里 | `[0.44, 0.79, -0.47]` |
| 04 | radar | `lab_radar` | 学术雷达 · 桌面正中 | `[0.00, 1.06, -1.00]` |

`lab_switch`（雷达左前那枚刻着 gravity 的铜色圆盘）不进 `ENTRANCES`，但它不是摆设：
它作为「环境开关」挂在布景热区上（`kind: 'ambient'`），点第二下点亮整间屋子，
没有功能页。入口数与底部 01–04 严格一一对应，多一个热区就对不上号。
另外 `pickHot` 只取最近命中（`hits[0]`），避免点击时穿过小物件打到后面的书桌。

布景热区（不挂页面）：`lamp` 台灯、`lab_switch` 环境开关、`nav_sign` 吊牌、
`papers` / `books` 笔记本。它们的锚点由各模块在运行时按包围盒算，
文字与节奏在 `src/three/extras.config.js`。

**为什么要手写命中点**：书架的正面是空的（投影穿过架子打到后面的书），
书桌的包围盒中心落在空桌面以上，直接拿 `Box3.getCenter()` 当锚点，
标签会飘在半空、点也点不中。所以每个入口单独给一个落在实物上的 `focus`。
书架的锚点还特意抬到右上那格书脊（y = 1.82）：再往下就被左下角正文卡压住了。

其余节点（`books / boxes / cart / chair / frame / lamp / mug / nav_sign /
papers / pendant / plant / room_shell / rug / tape / wall_decor`）只是布景，
不挂入口，但 `pendant` 与 `lamp` 会用来挂灯。

### 2.3.1 布景校正（装载后平移，不改 GLB 文件）

D 的模型是「书房」摆法：雷达和开关都挤在桌面偏左。前端装载后按 `DRESSING` 表
平移四个节点——根节点无位移，改 `position` 就是整体平移，不牵扯旋转与缩放：

| 节点 | 偏移 | 原因 |
| --- | --- | --- |
| `lab_radar` | `[-0.17, 0, 0]` | 从 x = 0.17 挪到桌面正中（x = 0） |
| `lab_switch` | `[-0.265, 0, +0.13]` | 让到雷达左前方，正面朝镜头 |
| `frame` | `[-0.13, 0, 0]` | 让开雷达底座 |
| `tape` | `[-0.06, 0, -0.16]` | 退到台面里侧，给开关腾地方 |

改完必须 `model.updateMatrixWorld(true)` 再算包围盒，否则 `Box3` 还是旧位置。
**若换回原版 `00_scene.glb` 并想保留 D 的原始摆法，把这张表清空即可。**

房间壳体不投影：`room_shell` 全部 `castShadow = false`（只 `receiveShadow`）。
天花板在头顶，主平行光一照就把半边后墙压成一块横着的死黑斜影，看上去像屋里
横了一根梁。关掉壳体投影比挪灯更省事，家具自己的影子照留。

### 2.4 机位

`POSES` 六组，与 `src/onboarding/copy.js` 的 `focusPose` 一一对应：

| id | 位置 | 看向 | frame |
| --- | --- | --- | --- |
| `door` | `[0.03, 1.52, 3.50]` | `[0, 1.05, -0.55]` | 0° |
| `shelf` | `[-0.10, 1.72, 2.10]` | `[-1.35, 1.30, -1.55]` | 11° |
| `terminal` | `[0.78, 1.14, 0.38]` | `[0.48, 1.00, -0.92]` | 11° |
| `desk` | `[1.55, 1.52, 1.45]` | `[0.05, 0.88, -0.92]` | 11° |
| `radar` | `[0, 1.10, 0.06]` | `[0, 1.02, -1.00]` | 12° |
| `radarClose` | `[0, 1.06, -0.12]` | `[0.02, 1.03, -1.02]` | 11° |
| `outro` | `[0.03, 1.56, 3.40]` | `[0, 1.08, -0.55]` | 0° |

`door` / `outro` 的视线压到 1.05 / 1.08 是量出来的：再高一点，天花板那道线就顶到
画面最上沿；再低一点，吊灯被上沿切掉半截。

`frame` 是「把被讲的物件往画面右侧推」的角度：按 `tan(frame) × 距离` 沿相机右向量
平移目标点。用角度而不是米，近景远景的偏移看起来才一致。左下的文案卡压在
画面 2% / 80% 处（`radial-gradient` 60% × 74%），物件必须让开。

竖屏（`aspect < 1.02`）走 `poseOf()` 的另一条分支：`door` / `outro` 有专用 `mobile`
机位（抬高到 y=1.7、后退到 z=4.35、视线压低到桌面），其余近景统一沿视线
后退 1.32 倍，避免被裁。

## 3. 换模型时只改这一处

1. 把新 GLB 放到 `public/models/lab/`，改 `roomScene.js` 顶部的 `MODEL_URL`；
2. 若节点改名，同步改 `ENTRANCES[i].node`；
3. 若尺度变了，重新量一次包围盒，把 `POSES` 与 `ENTRANCES[i].focus` 一起校一遍
   ——这两组数是按当前模型的米制坐标手写的，不是算出来的；
4. 若新模型是「工作台版本」（`Gravity_工作台_独立物件包`），房间会更窄，
   `door` 的 z 要往前收，`frame` 要加 2~3°；
5. 复核 `dispose()` 是否清理了计时器、监听、几何、材质、纹理；
6. 用「进入/离开 5 次」验证容器里始终只有一个 `canvas`。

页面、路由、热区标签、入口栏、教程、介绍文案**都不用动**——
`src/integrations/d-scene.js` 是唯一的转接层，它到现在还是十行的透传。

## 4. 已知限制

- 没有碰撞、没有第一人称行走，只做「定点观察 + 点击」；
- 移动端画布高度 48dvh，相机 FOV 会自动放大到 50°，构图与桌面不同，
  所以 `door` / `outro` 备了一套 `mobile` 机位；
- 未做 LOD 与 KTX2 压缩：2.98 MB 的 GLB 在首屏要和载入界面抢带宽，
  弱网下「正在装载实验室场景」会停 2~4 秒（载入界面已覆盖，不算白屏）；
- 只有一张 2048 的阴影图，主平行光是唯一投影源，吊灯与台灯不投影
  （数量一多，移动端会掉帧）；
- 未做 WebGL 不可用时的静态降级图，`SceneHost` 目前只在 `onStatus` 里报错。
