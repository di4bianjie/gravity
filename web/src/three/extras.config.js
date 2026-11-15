/**
 * 实验室场景 · 附加配置（新增文件，不改动原有建模包与入口表）
 *
 * 雷达的建模包来自成员 D 的《Gravity_实验屋_资产包》：
 *   models/lab_radar.glb（8 个材质 / 13,512 面，圆盘 + 支架 + 铜环一体）
 * 前端装载的是整场景 models/00_scene.glb，雷达作为其中的 `lab_radar` 节点存在
 * （见 docs/CD场景交接.md §2.3）。这里只给这个节点补一层「云台」配置：
 * 不动 GLB、不改顶点、不改 ENTRANCES，运行时挂一个转轴 Group 做上下左右扫描。
 *
 * 后续追加的「Gravity 吊牌翻面」同样是运行时挂载：
 * 不新增模型文件、不新增页面入口，底部 01–04 仍严格对应四个模块。
 *
 * 已撤掉的三维点击入口（配置保留、热区不再生成）：
 *   · 铜盘 ambient —— 全屋明亮改由顶栏「环境」按钮控制，场景里不再有点击区；
 *   · 桌面笔记本 notebook —— 太小太扁，点不到也认不出，已从拾取列表移除。
 *
 * 所有数值都集中在本文件，想调节奏 / 幅度 / 亮度 / 文案只改这里。
 */

export const EXTRA_CONFIG = {
  /** 三维学术雷达：聚焦（要使用时）才开始转动 */
  radar: {
    node: 'lab_radar',
    /** 左右摆幅（度）——绕竖直轴 yaw */
    yawDeg: 24,
    /** 上下俯仰（度）——绕水平轴 pitch，幅度刻意压小，底座不翘离桌面 */
    pitchDeg: 5.5,
    /** 两个方向的周期（秒），取不同值避免走出机械的八字循环 */
    yawPeriod: 4.8,
    pitchPeriod: 3.1,
    /** 进入 / 退出聚焦的阻尼系数，越大越干脆 */
    blend: 2.6,
    /** 轴心相对底座最低点抬高（米） */
    baseLift: 0.02,
    /** 盘面扫掠：贴在扫描玻璃前的一张半透明扇形，跟着云台一起转 */
    sweep: {
      opacity: 0.22,
      speed: 1.15, // rad/s
      /** 圆盘半径按 MAT_ScanGlass 包围盒自动量，这里只给缩放余量 */
      scale: 0.98,
      frontOffset: 0.008
    },
    /** 聚焦时 LED / 扫描玻璃的呼吸增强比例（乘在原有呼吸之上，不覆盖原逻辑） */
    ledBoost: 0.3
  },

  /**
   * 台灯：换成乳白球形灯（原黄铜关节臂台灯在运行时隐藏，不改 GLB）。
   * 亮度压低，点击台灯本体或顶栏「台灯」按钮开 / 关；关灯时球罩自发光一起淡出。
   */
  lamp: {
    node: 'lamp',
    /** 'globe' = 乳白球形灯；'original' = 沿用建模包里的关节臂台灯 */
    style: 'globe',
    globe: {
      /** 圆盘底座 */
      baseRadius: 0.078,
      baseHeight: 0.018,
      /** 细金属杆 */
      stemRadius: 0.007,
      stemHeight: 0.2,
      /** 乳白球罩 */
      globeRadius: 0.088,
      globeY: 0.292,
      /** 球罩下的小铜托 */
      collarRadius: 0.028,
      /** 底座上的开关小钮 */
      knobRadius: 0.009,
      /** 配色 */
      baseColor: '#25211c',
      metalColor: '#a8814a',
      globeColor: '#f2e7d3',
      /** 球罩自发光：开 / 关（刻意压低，保持磨砂质感而不是一颗白灯泡） */
      emissiveOn: 0.62,
      emissiveOff: 0.03
    },
    /** 开灯强度（原场景为 5.0，这里降到 2.2：只留桌面一滩微光） */
    intensity: 2.2,
    distance: 2.6,
    angle: 0.95,
    penumbra: 0.9,
    /** 灯罩内灯泡 / 灯罩内壁的自发光倍率（开 / 关） */
    bulbOn: 1.0,
    bulbOff: 0.04,
    /** 灯口柔光的低透明度 */
    haloOpacity: 0.1,
    /** 开关淡入淡出阻尼 */
    fade: 6,
    defaultOn: true
  },

  /**
   * 布景校正（全部在运行时做，GLB 文件字节不变）：
   * 去掉书架右侧立柱与那根伸出来的悬臂横梁、把椅背改成后倾、
   * 隐藏铜盘旁边那摞书，并隔离书架的共享材质避免串光。
   *
   * 书架 / 踢脚线 / 墙饰共用同一个 MAT_Trim，悬停书架时房间底部那根梁会跟着发光，
   * 看起来像凭空多出一个热区 —— 所以把入口节点的材质单独 clone 一份。
   */
  room: {
    /** 书架右侧那根竖立柱：合并进 MAT_Trim 一个 primitive，按三角形位置剔除 */
    bookshelfPost: {
      material: 'MAT_Trim',
      /** 三个顶点 x 都大于这个值才算是右侧那根杆 */
      minX: -0.655,
      /** 竖向三角形的最小 y 跨度（层板是水平的，跨度接近 0，不会被误删） */
      minYSpan: 0.12
    },
    /**
     * 书架右侧伸出来的那根悬臂横梁：其实是 wall_decor 里一根独立的贴墙细杆
     * （x -1.20 → -0.30，z 贴墙），恰好和书架第三层层板同高，看起来像层板伸出。
     * 按高度整根剔除；墙上画框 / 纸张在 y>1.34，不受影响。
     */
    wallBeam: {
      node: 'wall_decor',
      material: 'MAT_Trim',
      yMin: 1.27,
      yMax: 1.33
    },
    /** 椅背后倾：座面以上的顶点按高度向 -x（椅背后方）偏移 */
    chairBack: {
      seatY: 0.46,
      /** 位移 = (y - seatY) * slope；顶端约后移 7cm */
      slope: 0.18
    },
    /** 彻底隐藏的节点（台灯旁那摞书）：不渲染、不参与拾取 */
    hideNodes: ['books'],
    /** 悬停高亮只作用于被指向的物件，不串到共享材质的房间横梁 */
    isolateGlowMaterials: true
  },

  /**
   * 铜盘开关 → 两段式点亮整间屋子。
   *
   * 注意：铜盘热区已撤掉，这里只保留亮度参数，给 ambientMode 和顶栏「环境」
   * 按钮共用；label / desc / hint 等交互文案已不再渲染。
   *
   * 「亮堂但不耀眼」的做法：主要提环境反射与半球/冷补光，主灯只小幅增加，
   * 曝光几乎不动；台灯那盏微光不参与，窗外自发光画也不受影响。
   * 所有变化都在 1.5 秒里缓慢淡入，不会啪一下变白。
   */
  ambient: {
    pose: 'switch',
    label: '环境开关',
    desc: '铜盘 · 点亮整间屋子',
    act: '点亮房间',
    hint: '再点一次 · 让屋子亮起来',
    onHint: '房间已亮起 · 再点一次关灯',
    offHint: '回到柔和夜灯 · 再点一次点亮',
    /** 亮度淡入淡出阻尼（越小越慢） */
    fade: 1.5,
    /** 各灯「亮起 / 原始」倍率 */
    gains: {
      hemi: 1.95,
      key: 1.16,
      rim: 1.14,
      fill: 2.0,
      window: 1.22,
      pendant: 1.1,
      hero: 1.08
    },
    /** 吊灯点光的原始基准（原场景呼吸曲线：3.2 + sin*0.18） */
    heroBase: 3.2,
    /** 环境贴图强度 0.3 → 0.52，铜件有层次但不发白 */
    environmentIntensity: 0.52,
    /** 曝光只提 0.05，避免过曝 */
    exposure: 1.17,
    background: '#1c1710',
    backgroundMix: 0.45,
    /**
     * 书架那一侧单独补一盏柔和暖光：夜灯时强度为 0，只在明亮模式里淡入。
     * 之所以不靠整体提亮，是因为书架在画面左侧、背光，跟着全局走还是偏暗。
     */
    shelfFill: {
      color: '#f0dcbb',
      intensity: 3.4,
      distance: 3.0,
      pos: [-1.28, 1.72, -0.62]
    }
  },

  /**
   * 墙上 Gravity 吊牌：三段式。
   *   第一次点击聚焦 → 第二次翻面显示「学业顺遂」→ 第三次弹出自定义字符
   *   （最多 6 字，写到牌面上）→ 第四次翻回 Gravity。
   * 字牌与字号按「铺满牌面」还原：字牌接近整块铜牌宽，深色牌芯几乎不留白，
   * 四个字的金字横贯牌面；自定义文字仍按字数自动收缩，六个字也不会被裁切。
   */
  plaque: {
    node: 'nav_sign',
    pose: 'sign',
    label: 'Gravity 吊牌',
    desc: '挂在书架旁 · 可以翻面',
    act: '翻开吊牌',
    hint: '再点一次 · 翻开吊牌',
    onHint: '学业顺遂 · 再点一次自定义字符',
    customHint: '写下想挂的字 · 最多 6 个字',
    customOnHint: '已换成你写的字 · 再点一次翻回',
    offHint: '翻回 Gravity · 再点一次翻开',
    text: '学业顺遂',
    /** 第三次点击弹出的自定义输入 */
    custom: {
      maxChars: 6,
      title: '自定义吊牌',
      placeholder: '例如：前程似锦',
      storageKey: 'gravity.plaque.custom'
    },
    /** 翻面角度、翻转阻尼、字样渐变阻尼、换字时的溶解阻尼 */
    flipDeg: 180,
    flipDamp: 3.2,
    wordDamp: 2.6,
    swapDamp: 5,
    /** 字牌相对吊牌宽 / 高的占比：接近整块牌面（铺满观感） */
    textScaleX: 0.9,
    textScaleY: 0.62,
    /** 程序化字贴图：四字用满 176px，字数更多时自动收缩，画布宽 768 */
    fontMax: 176,
    fontMin: 56,
    fontFitWidth: 704,
    /** 深色内衬牌芯相对画布的留白：几乎铺满，只留一圈细铜边 */
    plateInsetX: 0.0065,
    plateInsetY: 0.02,
    /** 贴在牌面正反两侧前的微小偏移（米），防 z-fighting */
    faceOffset: 0.008
  },

  /**
   * 桌面笔记本：杯子右前那叠纸（papers）与台灯旁的书堆（books）都能点。
   * 第一次点击聚焦 → 第二次弹出署名小页面 → 第三次弹出小目标页面
   * （左上角带上次署名、每条目标有完成勾选）。两处共用同一份数据。
   */
  notebook: {
    /**
     * 入口已从场景里撤掉（见文件头）。配置留着，是因为 MiniPanel 仍靠它渲染
     * 署名 / 小目标两个小页面；将来若在书桌页或别处挂回入口，热区直接复用。
     */
    enabled: false,
    nodes: [
      { name: 'papers', id: 'notebook', label: '桌角笔记本', desc: '杯子旁 · 可以署名' },
      { name: 'books', id: 'bookstack', label: '台灯旁书堆', desc: '一摞书 · 也能打开笔记本' }
    ],
    act: '翻开笔记本',
    /** 推近时的最近距离（米）：本子小，从近处点它别一头贴上纸面 */
    viewNear: 1.05,
    hint: '再点一次 · 给笔记本署名',
    goalHint: '再点一次 · 设置小目标',
    doneHint: '小目标已记下 · 再点一次继续加',
    maxName: 12,
    maxGoal: 24,
    maxGoals: 6,
    storage: {
      name: 'gravity.notebook.name',
      goals: 'gravity.notebook.goals'
    }
  },

  /** 两段式点击：第一次只聚焦，第二次才进功能页 */
  interaction: {
    twoStep: true,
    focusDuration: 0.9,
    hint: '再点一次进入功能页',
    releaseHint: '点击空处或按 Esc 返回',
    /** 铜盘 / 吊牌生效后，再点一次可切回，悬停标签用这句 */
    againAct: '再点一次切换'
  }
};

export default EXTRA_CONFIG;
