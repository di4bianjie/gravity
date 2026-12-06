/**
 * mountScene —— 三维实验室场景的挂载边界
 *
 * 与 D 的交接约定（见 docs/CD场景交接.md）：
 *   mountScene({ container, assetUrl, onNavigate, onStatus, onHover, onInteract })
 *     -> Promise<{
 *          dispose(): void,
 *          focusOn(id, opts): void,
 *          release(): void,
 *          projectHotspot(page: string): { x, y } | null,
 *          highlight(page: string, ms?: number): void
 *        }>
 *
 * 建模已换成成员 D 的《Gravity_实验屋_资产包》（v2，20 个独立物件 + 整场景 GLB）。
 * 这里只做三件事：把 00_scene.glb 装进场景、给物件挂上入口、把机位补间到物件前。
 * 页面、导航、热区标签、教程都还在各自原来的位置，改模型不用动它们。
 *
 * 坐标：glTF 的 Y 轴向上、单位米，模型顶点已经是世界坐标（根节点无位移），
 * 所以直接 add 即可，不需要再按 layout.json 摆一遍。
 */

import * as THREE from 'three';
import gsap from 'gsap';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { damp, disposeObject, isReducedMotion } from './lib.js';
import { EXTRA_CONFIG } from './extras.config.js';
import { createRadarMotion } from './radarMotion.js';
import { createLampControl } from './lampControl.js';
import { createAmbientMode } from './ambientMode.js';
import { createPlaqueMotion } from './plaqueMotion.js';
import { applySceneTweaks, isolateSharedMaterials } from './sceneTweaks.js';

const MODEL_URL = 'models/lab/00_scene.glb';

/**
 * 物件 → 页面入口。node 是 GLB 里的节点名（见 D 的 objects.json），
 * page 必须是 SceneHost 允许的那四个：community / terminal / profile / radar。
 * 顺序即热区优先级：projectHotspot('profile') 取第一个。
 */
const ENTRANCES = [
  {
    id: 'shelf',
    node: 'nav_bookshelf',
    page: 'community',
    no: '01',
    label: '书架',
    desc: '一整面墙的问题 · 学术讨论',
    act: '走近书架',
    // 命中点落在书架右上那格书脊上：书架正面是空的，投影到包围盒中心会穿过去打到后面的书；
    // 再往左上挪一点，是让标签避开左下角的正文块
    focus: [-0.86, 1.82, -1.44]
  },
  {
    id: 'terminal',
    node: 'lab_terminal',
    page: 'terminal',
    no: '02',
    label: '终端',
    desc: '不替你做研究 · AI 检索',
    act: '走近终端',
    focus: [0.5, 1.02, -0.79]
  },
  {
    id: 'desk',
    node: 'lab_table',
    page: 'profile',
    no: '03',
    label: '书桌',
    desc: '你的研究方向收在这里',
    act: '走近书桌',
    // 锚点要落在实心桌面上：0.3/-0.53 那个位置正对抽屉之间的空档，
    // 投影出去是一个「点不到东西」的洞，教程的假光标会指到空气里。
    focus: [0.44, 0.79, -0.47]
  },
  {
    id: 'radar',
    node: 'lab_radar',
    page: 'radar',
    no: '04',
    label: '学术雷达',
    desc: '桌面正中 · 核心器件',
    act: '走近雷达',
    focus: [0, 1.06, -1.0]
  }
  // 墙上那个 gravity 开关只作摆设，不再挂入口：
  // 四个入口与底部的 01–04 一一对应，多一个第 5 个热区反而对不上号。
];

/**
 * 机位表。介绍与教程共用，六个 id 与 copy.js 里的 focus / focusPose 一一对应。
 * frame 是「把被讲的东西往画面右侧推」的角度（度）——左下角压着文案卡，
 * 不推开就会被字挡住。用角度而不是米，近景远景的偏移看起来才一致。
 */
const POSES = {
  door: {
    pos: [0.03, 1.52, 3.5],
    // 视线压低：屋子顶上那层天花板会顶到画面最上沿，压低一点把它挤出画面。
    // 再低吊灯就被上沿切掉半截了，1.05 是这两件事的交界
    target: [0, 1.05, -0.55],
    frame: 0,
    // 竖屏：文案卡压在下半屏，机位抬高、视线压向桌面，屋子才落在上半屏
    mobile: { pos: [0.04, 1.66, 4.15], target: [0, 0.58, -0.6] }
  },
  // 书架右肩紧挨着墙上那块 Gravity 招牌（两者只差 0.17m），frame 给到 16°
  // 才能把招牌整块推出画面；再小就露出半个「Gr」，像裁坏了
  shelf: { pos: [-0.1, 1.72, 2.1], target: [-1.35, 1.3, -1.55], frame: 16 },
  terminal: { pos: [0.78, 1.14, 0.38], target: [0.48, 1.0, -0.92], frame: 11 },
  desk: { pos: [1.55, 1.52, 1.45], target: [0.05, 0.88, -0.92], frame: 11 },
  radar: { pos: [0, 1.1, 0.06], target: [0, 1.02, -1.0], frame: 12 },
  radarClose: { pos: [0, 1.06, -0.12], target: [0.02, 1.03, -1.02], frame: 11 },
  // 铜盘开关：不贴到桌面上，停在能同时看见桌面与整间屋子的位置，
  // 这样第二次点亮时「屋子亮起来」是看得见的
  switch: { pos: [0.05, 1.58, 1.95], target: [-0.25, 0.98, -0.85], frame: 6 },
  // 吊牌：正对书架旁那块 Gravity 招牌，留出余量不裁掉铜框
  sign: { pos: [0.02, 1.8, 0.55], target: [-0.1, 1.84, -1.72], frame: 8 },
  outro: {
    pos: [0.03, 1.56, 3.4],
    target: [0, 1.08, -0.55],
    frame: 0,
    mobile: { pos: [0.04, 1.66, 4.15], target: [0, 0.72, -0.6] }
  }
};

export async function mountScene({
  container,
  assetUrl,
  onNavigate = () => {},
  onStatus = () => {},
  onHover = () => {},
  onInteract = () => {},
  onReady = () => {}
}) {
  onStatus('正在装载实验室场景。');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#12100c');

  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
  camera.position.set(...POSES.door.pos);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance'
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.9));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  // 铜件没有环境贴图就是一块黑：给场景一张中性室内 IBL，雷达和抽屉拉手才有层次
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.3;

  renderer.domElement.setAttribute('aria-label', '三维实验室场景，可拖动环顾');
  renderer.domElement.setAttribute('role', 'img');
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 0.7;
  controls.maxDistance = 5.2;
  controls.minPolarAngle = 0.92;
  controls.maxPolarAngle = 1.5;
  controls.minAzimuthAngle = -0.55;
  controls.maxAzimuthAngle = 0.55;
  controls.rotateSpeed = 0.42;
  controls.zoomSpeed = 0.5;
  controls.target.set(...POSES.door.target);

  // ---------- 镜头：GSAP 补间 ----------
  const homePos = new THREE.Vector3(...POSES.door.pos);
  const homeTarget = new THREE.Vector3(...POSES.door.target);

  const cam = {
    px: homePos.x,
    py: homePos.y,
    pz: homePos.z,
    tx: homeTarget.x,
    ty: homeTarget.y,
    tz: homeTarget.z
  };
  let camTween = null;
  let held = false;
  let forcedHot = null;
  let forcedUntil = 0;
  // 附加模块：雷达云台、台灯开关、全屋明亮、吊牌翻面。
  // 都在模型装载完成后赋值，这里的函数只在运行时读取，不依赖声明顺序。
  let radarMotion = null;
  let lampControl = null;
  let ambientMode = null;
  let plaqueMotion = null;
  // 两段式点击暂存的是「热区对象」而不是 page：
  // 铜盘和吊牌没有功能页，用 page（null）没法区分它们，也不能暂存。
  let stagedHot = null;
  let stageDone = false;
  // 吊牌三段：0 Gravity / 1 学业顺遂 / 2 自定义字符
  // 笔记本两段：0 待署名 / 1 已署名 / 2 小目标
  let plaqueStep = 0;
  let notebookStep = 0;
  // 这次打开自定义页面有没有真的写上去。用它区分「提交」和「关掉算了」——
  // 牌面上一旦存过自定义字，isCustom() 就一直是 true，不能拿它当判据。
  let plaqueWrote = false;

  /** 通知界面「已聚焦 / 已退出聚焦」，纯 DOM 事件，不引入新的 React 依赖 */
  function emitFocus(hot, hintOverride, done = false) {
    const detail = hot
      ? {
          active: true,
          page: hot.page,
          label: hot.label,
          hint: hintOverride || hot.hint || EXTRA_CONFIG.interaction.hint,
          release: EXTRA_CONFIG.interaction.releaseHint,
          done
        }
      : { active: false };
    window.dispatchEvent(new CustomEvent('gravity:focus', { detail }));
  }

  /** 打开实验室小页面：sign / goals / plaque；界面侧只认这个 DOM 事件 */
  function emitPanel(view, extra = {}) {
    window.dispatchEvent(new CustomEvent('gravity:panel', { detail: { view, ...extra } }));
  }

  /** 小页面里提交了自定义字符：换贴图并把吊牌状态机推进到「自定义」 */
  function setPlaqueText(raw) {
    const text = plaqueMotion?.setText(raw);
    if (!text) return null;
    plaqueStep = 2;
    plaqueWrote = true;
    emitFocus(plaqueMotion.hotspot, EXTRA_CONFIG.plaque.customOnHint, true);
    onStatus(`吊牌已换成「${text}」`);
    return text;
  }

  /** 自定义页面被关掉但没提交：退回「学业顺遂」，下次点击还能重新写 */
  function onPanelClose(event) {
    if (event.detail?.view !== 'plaque') return;
    if (plaqueStep === 2 && !plaqueWrote) {
      plaqueStep = 1;
      if (stagedHot?.kind === 'plaque') emitFocus(stagedHot, EXTRA_CONFIG.plaque.onHint);
    }
    plaqueWrote = false;
  }

  /** 悬停标签的动词跟着当前阶段走，别一直显示通用的「再点一次切换」 */
  function hoverAct(hot) {
    if (stagedHot !== hot) return hot.act;
    if (!stageDone) return hot.hint || EXTRA_CONFIG.interaction.hint;
    if (hot.kind === 'plaque') {
      return plaqueStep === 2
        ? '再点一次翻回 Gravity'
        : plaqueStep === 1
          ? '再点一次自定义字符'
          : '再点一次翻开吊牌';
    }
    if (hot.kind === 'notebook') {
      return notebookStep >= 2 ? '再点一次打开小目标' : '再点一次设置小目标';
    }
    return EXTRA_CONFIG.interaction.againAct;
  }

  /** 退出聚焦：清暂存、停雷达（镜头是否回门口由调用方决定） */
  function clearStage() {
    if (!stagedHot) return;
    stagedHot = null;
    stageDone = false;
    radarMotion?.setActive(false);
    emitFocus(null);
  }

  function cancelFocus() {
    if (!stagedHot) return;
    clearStage();
    releaseCamera();
  }

  /** 竖屏视野窄：远景用专用机位，近景统一后退一点，别把被讲的东西裁掉 */
  function poseOf(id, { framed = true } = {}) {
    const pose = POSES[id];
    if (!pose) return null;
    const narrow = camera.aspect < 1.02;

    if (narrow) {
      if (pose.mobile) {
        return {
          pos: new THREE.Vector3(...pose.mobile.pos),
          target: new THREE.Vector3(...pose.mobile.target)
        };
      }
      const pos = new THREE.Vector3(...pose.pos);
      const target = new THREE.Vector3(...pose.target);
      pos.sub(target).multiplyScalar(1.32).add(target);
      pos.y += 0.12;
      target.y -= 0.16;
      return { pos, target };
    }

    const pos = new THREE.Vector3(...pose.pos);
    const target = new THREE.Vector3(...pose.target);

    // 文案卡固定在左下角：把被讲的东西沿取景右向量推到画面右侧。
    // 点击物件进来的聚焦不推：物件得留在指针附近，第二次点击才够得着。
    if (framed && pose.frame) {
      const forward = target.clone().sub(pos).normalize();
      const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
      const shift = Math.tan((pose.frame * Math.PI) / 180) * pos.distanceTo(target);
      target.addScaledVector(right, -shift);
      target.y -= 0.04;
    }
    return { pos, target };
  }

  function applyCam() {
    camera.position.set(cam.px, cam.py, cam.pz);
    controls.target.set(cam.tx, cam.ty, cam.tz);
    camera.lookAt(controls.target);
  }

  /**
   * 聚焦到某个机位。hold = 由程序占着镜头（教程讲解时不让用户抖手），
   * hold = false 则在补间结束后把控制权交回用户。
   */
  function focusOn(id, { duration = 1.2, hold = true, ease = 'power2.inOut', framed = true } = {}) {
    const pose = poseOf(id, { framed });
    if (!pose) return;

    // 介绍/教程接管镜头时，两段式暂存作废；镜头落在雷达机位时同步启动扫描动效
    clearStage();
    radarMotion?.setActive(id === 'radar' || id === 'radarClose');

    if (hovered) {
      hovered = null;
      renderer.domElement.classList.remove('is-pointing');
      onHover(null);
    }

    held = hold;
    controls.enabled = false;
    if (camTween) {
      camTween.kill();
      camTween = null;
    }

    if (reduced) {
      cam.px = pose.pos.x;
      cam.py = pose.pos.y;
      cam.pz = pose.pos.z;
      cam.tx = pose.target.x;
      cam.ty = pose.target.y;
      cam.tz = pose.target.z;
      applyCam();
      controls.enabled = !hold;
      return;
    }

    camTween = gsap.to(cam, {
      px: pose.pos.x,
      py: pose.pos.y,
      pz: pose.pos.z,
      tx: pose.target.x,
      ty: pose.target.y,
      tz: pose.target.z,
      duration,
      ease,
      overwrite: true,
      onUpdate: applyCam,
      onComplete: () => {
        camTween = null;
        if (!held) controls.update();
        controls.enabled = !held;
      }
    });
  }

  function releaseCamera({ duration = 1.05 } = {}) {
    held = false;
    focusOn('door', { duration, hold: false });
  }

  /**
   * 点击物件之后的「推近」：不是切到固定机位，而是从用户此刻站的位置
   * 沿视线朝物件走 62%，把它顶到画面中央。用户如果在别处转过镜头，
   * 推近的方向也跟着变，不会突然跳回门口再飞过去。
   */
  function pushInHot(hot, { duration = 0.82, ease = 'power2.inOut' } = {}) {
    if (!hot) return false;

    // 不聚焦雷达时关掉扫描，聚焦（含底部入口第一次推近）时启动
    radarMotion?.setActive(hot.page === 'radar');

    const focus = hot.focus.clone();
    const offset = focus.clone().sub(camera.position);
    const dist = offset.length();
    if (dist < 0.3) return false;

    // 竖屏机位本来就退得远，按同一比例推近会一头顶到桌面上；
    // 留多一点距离，画面里才能同时看到桌子轮廓和桌上的东西。
    // 小物件（桌角那叠纸）另有 viewNear：从近处点它时按比例推会贴上纸面。
    const narrow = camera.aspect < 1.02;
    const floor = Math.min(
      hot.viewNear ? hot.viewNear * (narrow ? 1.35 : 1) : narrow ? 0.95 : 0.6,
      dist * 0.8
    );
    const near = Math.min(
      Math.max(floor, dist * (narrow ? 0.54 : 0.38)),
      Math.max(floor, dist - 0.35)
    );
    const pos = focus.clone().addScaledVector(offset.normalize(), -near);
    pos.y = Math.min(pos.y + 0.04, 2.2);

    if (hovered) {
      hovered = null;
      renderer.domElement.classList.remove('is-pointing');
      onHover(null);
    }

    held = true;
    controls.enabled = false;
    if (camTween) {
      camTween.kill();
      camTween = null;
    }

    if (reduced) {
      cam.px = pos.x;
      cam.py = pos.y;
      cam.pz = pos.z;
      cam.tx = focus.x;
      cam.ty = focus.y;
      cam.tz = focus.z;
      applyCam();
      return true;
    }

    camTween = gsap.to(cam, {
      px: pos.x,
      py: pos.y,
      pz: pos.z,
      tx: focus.x,
      ty: focus.y,
      tz: focus.z,
      duration,
      ease,
      overwrite: true,
      onUpdate: applyCam,
      onComplete: () => {
        camTween = null;
      }
    });
    return true;
  }

  /** 兼容原有接口：底部入口 / 教程仍然按 page 推近 */
  function pushIn(page, opts = {}) {
    return pushInHot(hotspots.find((item) => item.page === page), opts);
  }

  // ---------- 光 ----------
  // 场景自带预烘焙色，这里只负责「一盏吊灯 + 一盏台灯 + 窗外黄昏」，别把它照平。
  const hemi = new THREE.HemisphereLight('#4a3a2a', '#0b0907', 0.5);
  scene.add(hemi);

  const key = new THREE.DirectionalLight('#ffd9a8', 2.4);
  key.position.set(-1.8, 3.2, 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 12;
  key.shadow.camera.left = -3.2;
  key.shadow.camera.right = 3.2;
  key.shadow.camera.top = 3.2;
  key.shadow.camera.bottom = -3.2;
  key.shadow.bias = -0.0007;
  key.shadow.radius = 3;
  scene.add(key);

  const rim = new THREE.DirectionalLight('#ffb478', 1.5);
  rim.position.set(0.8, 2.2, -3.0);
  scene.add(rim);

  const fill = new THREE.DirectionalLight('#b8ccef', 0.32);
  fill.position.set(3.0, 1.6, 1.8);
  scene.add(fill);

  const heroLight = new THREE.PointLight('#ffcf9a', 3.2, 3.2, 2.0);
  heroLight.position.set(0.1, 1.5, 0.55);
  scene.add(heroLight);

  const windowGlow = new THREE.PointLight('#ff9d5c', 0.5, 3.0, 2);
  windowGlow.position.set(1.9, 1.7, -1.0);
  scene.add(windowGlow);

  // 全屋明亮模式只调整这些灯：台灯那盏微光（lampControl 内部）不参与
  const gains = EXTRA_CONFIG.ambient.gains;
  const baseLights = [
    { light: hemi, gain: gains.hemi },
    { light: key, gain: gains.key },
    { light: rim, gain: gains.rim },
    { light: fill, gain: gains.fill },
    { light: windowGlow, gain: gains.window }
  ];

  // 书架那一侧背光，整体提亮还是偏暗：单独补一盏柔和暖光，
  // 夜灯时强度为 0，只随 ambientMode 的 level 淡入，不会在夜景里露馅。
  const shelfCfg = EXTRA_CONFIG.ambient.shelfFill;
  const shelfFill = new THREE.PointLight(shelfCfg.color, 0, shelfCfg.distance, 2);
  shelfFill.position.set(...shelfCfg.pos);
  scene.add(shelfFill);
  baseLights.push({ light: shelfFill, gain: 1, to: shelfCfg.intensity });

  // ---------- 模型 ----------
  const url = assetUrl || `${import.meta.env.BASE_URL}${MODEL_URL}`;
  const loader = new GLTFLoader();
  let disposed = false;

  const gltf = await new Promise((resolve, reject) => {
    loader.load(
      url,
      resolve,
      (event) => {
        if (!event.total) return;
        const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onStatus(`正在装载实验室场景 ${pct}%`);
      },
      reject
    );
  });

  if (disposed) {
    disposeObject(gltf.scene);
    throw new Error('disposed before load');
  }

  const model = gltf.scene;
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    // 屏幕和天空是自发光的，别让它们吃到阴影，否则会脏
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.some((m) => m && /^MAT_Sky|^screen$|^MAT_Bulb/.test(m.name || ''))) {
      obj.castShadow = false;
    }
  });
  scene.add(model);

  /**
   * 布景校正。
   * D 的模型是「书房」摆法：雷达和开关挤在桌面偏左的位置上，雷达不在正中。
   * 这里不动 GLB 文件，只在装载后平移几个节点——模型的顶点已经是世界坐标、
   * 根节点无位移，所以改 position 就是整体平移，不会牵扯旋转和缩放。
   * 需要挪的位置按「谁挡谁」算过：开关让到雷达左前方，相框再左一步让开雷达底座，
   * 录像带退到台面里侧，给开关腾地方。
   */
  const DRESSING = {
    lab_radar: [-0.17, 0, 0],       // 桌面正中（x = 0）
    lab_switch: [-0.265, 0, 0.13],  // 雷达左前方
    frame: [-0.13, 0, 0],           // 让开雷达底座
    tape: [-0.06, 0, -0.16]         // 退到台面里侧
  };
  for (const [name, offset] of Object.entries(DRESSING)) {
    const node = model.getObjectByName(name);
    if (node) node.position.add(new THREE.Vector3(...offset));
  }
  model.updateMatrixWorld(true);

  // 布景校正（运行时不改 GLB）：去掉书架右立柱 / 伸出来的悬臂横梁、椅背后倾、
  // 隐藏台灯旁那摞书。书架的 MAT_Trim 和房间踢脚线共用同一个材质对象，隔离后
  // 悬停书架才不会让房间底部那根梁跟着发亮（看起来像凭空多出一个热区）。
  applySceneTweaks(model);
  if (EXTRA_CONFIG.room.isolateGlowMaterials) {
    isolateSharedMaterials(model, ENTRANCES.map((item) => model.getObjectByName(item.node)));
  }

  // 房间壳体不投影：天花板在头顶，主光一照就把半边后墙压成一块死黑的斜影，
  // 看上去像横了一根梁。家具自己投影留着，房间只负责接收。
  const shell = model.getObjectByName('room_shell');
  if (shell) {
    shell.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = true;
      }
    });
  }

  // 窗外是张画：与室内灯光隔离，只保留自发光。否则台灯和吊灯会把天空冲成一片米白。
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats || []) {
      if (!m) continue;
      const name = m.name || '';
      if (/^MAT_Sky/.test(name) || /^MAT_Horizon$/.test(name)) {
        m.color.setRGB(0, 0, 0);
        m.roughness = 1;
        m.metalness = 0;
      }
    }
  });

  /** 会呼吸的发光材质：雷达 LED、扫描玻璃、终端屏幕 */
  const pulseMats = [];
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats || []) {
      if (!m || !m.emissive) continue;
      const name = m.name || '';
      if (/^MAT_LED/.test(name) || /^MAT_ScanGlass/.test(name) || /^screen$/.test(name) || /^bulb$/.test(name)) {
        if (!pulseMats.some((item) => item.mat === m)) {
          pulseMats.push({ mat: m, base: m.emissiveIntensity ?? 1 });
        }
      }
    }
  });

  // 吊灯：灯罩下沿挂一盏聚光，桌面才有那块光池
  const pendant = model.getObjectByName('pendant');
  if (pendant) {
    const box = new THREE.Box3().setFromObject(pendant);
    const center = box.getCenter(new THREE.Vector3());
    const spot = new THREE.SpotLight('#ffcf9a', 7.5, 4.4, 1.05, 0.92, 2);
    spot.position.set(center.x, box.max.y - 0.14, center.z);
    spot.target.position.set(center.x, 0.76, center.z);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0012;
    scene.add(spot, spot.target);
    baseLights.push({ light: spot, gain: gains.pendant });
  }

  // 台灯：灯头在左，光落在桌面偏右一点。
  // 现在由附加模块接管：亮度压低、可点击开关、灯泡自发光与灯口柔光一起淡入淡出。
  lampControl = createLampControl({ model, scene });

  // 全屋明亮：所有灯以基准强度 × 增益缓慢插值，不新增光源、不改窗外自发光画
  ambientMode = createAmbientMode({ scene, renderer, lights: baseLights, heroLight });

  // 吊牌：翻面转轴挂在热区收集之前，node 引用不变，拾取照常命中
  plaqueMotion = createPlaqueMotion({ model });

  // 桌面笔记本（杯子旁那叠纸 + 台灯旁书堆）已从场景入口里撤掉：
  // 这两处太扁、太小，用户点不到也认不出，留着只会干扰拾取 —— 那叠纸就在书桌
  // 热区旁边，点它反而会先聚焦「书桌」，像点错了东西。kind === 'notebook' 的
  // 那段分支保留着（署名 / 小目标两个小页面仍在），需要时把 hot 加回来即可。
  const notebookHotspots = [];

  // ---------- 热区 ----------
  const hotspots = [];
  for (const item of ENTRANCES) {
    const node = model.getObjectByName(item.node);
    if (!node) {
      if (import.meta.env.DEV) console.warn('[scene] 模型里找不到节点', item.node);
      continue;
    }
    const box = new THREE.Box3().setFromObject(node);
    const center = box.getCenter(new THREE.Vector3());
    hotspots.push({
      ...item,
      node,
      box,
      // 标签锚点：优先用入口自己写的命中点，否则取包围盒正面
      focus: item.focus
        ? new THREE.Vector3(...item.focus)
        : new THREE.Vector3(center.x, center.y, box.max.z + 0.06),
      glowMats: collectGlowMats(node)
    });
  }

  // 布景热区（台灯 / 铜盘 / 吊牌）不挂页面，底部 01–04 依然是四个入口
  const pickables = [
    ...hotspots,
    ...lampControl.switchHotspots,
    ...(plaqueMotion.hotspot ? [plaqueMotion.hotspot] : []),
    ...notebookHotspots
  ];

  // 雷达云台：在 lab_radar 外面挂一层转轴，聚焦时才上下左右扫描。
  // 建在热区收集之后，node 引用不变，Raycaster 仍能沿 parent 链命中 lab_radar。
  radarMotion = createRadarMotion({ model });

  function collectGlowMats(root) {
    const out = [];
    const seen = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats || []) {
        if (!m || !m.emissive || seen.has(m)) continue;
        seen.add(m);
        const color = m.emissive.clone();
        out.push({
          mat: m,
          base: m.emissiveIntensity ?? 1,
          color,
          // 本来就发光的（LED、屏幕、扫描玻璃）别再加，一加就整块过曝。
          // 带自发光贴图的也算：底色是黑的但贴图在发光，加一层琥珀就会糊成一块亮饼。
          tintable: color.r + color.g + color.b < 0.02 && !m.emissiveMap
        });
      }
    });
    return out;
  }

  // ---------- 悬停高亮 ----------
  const hoverGlowTex = glowTexture();
  const hoverGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: hoverGlowTex,
      color: '#ffc078',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  hoverGlow.scale.set(1.2, 1.2, 1);
  scene.add(hoverGlow);

  // ---------- 交互 ----------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-10, -10);
  const projected = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  let hovered = null;
  let dragging = false;
  let downPos = { x: 0, y: 0 };
  let activePointer = false;
  const reduced = isReducedMotion();
  const warm = new THREE.Color('#e0a054');

  function setPointer(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function onPointerMove(event) {
    setPointer(event);
    activePointer = true;
  }

  function onPointerLeave() {
    activePointer = false;
    pointer.set(-10, -10);
    if (hovered) {
      hovered = null;
      renderer.domElement.classList.remove('is-pointing');
      onHover(null);
    }
  }

  function onPointerDown(event) {
    dragging = true;
    downPos = { x: event.clientX, y: event.clientY };
    // 触屏没有 pointermove，指针坐标可能停留在上一次的位置；
    // 按下时就同步到落点，保证后续拾取用的是真实触点。
    setPointer(event);
    renderer.domElement.classList.add('is-dragging');
  }

  function onPointerUp(event) {
    dragging = false;
    renderer.domElement.classList.remove('is-dragging');
    // 运镜期间一般不吃点击，但「已聚焦、等下一次点击」时例外：
    // 否则推近这 0.9 秒里的下一次点击会被吞掉，看起来像点不动。
    if (camTween) {
      if (!stagedHot) return;
      setPointer(event);
      hovered = pickHot();
    }
    const moved = Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y);
    if (moved >= 7) {
      onInteract({ type: 'drag' });
      return;
    }
    // 触屏轻点只有 pointerdown→pointerup，不会触发 pointermove，
    // 因此 hovered 仍是旧值或 null。这里按抬起位置重新拾取一次：
    // 桌面端鼠标 hover 已指向同一物体，结果一致，视觉与行为不变。
    setPointer(event);
    hovered = pickHot();
    if (hovered) {
      // pushIn 会在推近前清掉 hovered，先把命中的物件存下来
      const hot = hovered;

      // 台灯本体：布景开关，点一下直接切换，不占两段式流程
      if (hot.kind === 'switch') {
        lampControl?.toggle();
        onStatus(`台灯已${lampControl?.isOn() ? '打开' : '关闭'} · 微光`);
        onInteract({ type: 'switch', id: hot.id });
        return;
      }

      // 铜盘 / 吊牌 / 笔记本：第一次点击只聚焦，之后每次点击推进一格。
      // 生效后保持聚焦，方便看见屋子亮起来 / 吊牌翻面 / 小页面；点空处或 Esc 才回门口。
      if (hot.kind === 'ambient' || hot.kind === 'plaque' || hot.kind === 'notebook') {
        if (EXTRA_CONFIG.interaction.twoStep && stagedHot !== hot) {
          if (hot.kind === 'notebook') {
            // 笔记本沿用「从当前位置沿视线推近」，两个本子各有各的构图
            pushInHot(hot, { duration: EXTRA_CONFIG.interaction.focusDuration });
          } else {
            // focusOn 内部会清掉上一次暂存，所以先运镜再登记本次暂存
            focusOn(hot.pose, {
              duration: EXTRA_CONFIG.interaction.focusDuration,
              hold: true,
              framed: false
            });
          }
          stagedHot = hot;
          stageDone = false;
          if (hot.kind === 'plaque') {
            // 之前已翻过面：从当前阶段接着走，不会重复显示「学业顺遂」
            plaqueStep = plaqueMotion?.isFlipped()
              ? (plaqueMotion?.isCustom() ? 2 : 1)
              : 0;
          }
          if (hot.kind === 'notebook') notebookStep = 0;
          emitFocus(hot);
          onStatus(`已聚焦 ${hot.label} · ${hot.hint}`);
          onInteract({ type: 'focus', id: hot.id });
          return;
        }

        stageDone = true;
        stagedHot = hot;

        if (hot.kind === 'ambient') {
          const on = ambientMode?.toggle() ?? false;
          onStatus(on ? '房间亮起来了 · 柔和日光' : '回到柔和夜灯');
          onInteract({ type: 'ambient', on });
          emitFocus(hot, on ? hot.onHint : hot.offHint, true);
          return;
        }

        if (hot.kind === 'plaque') {
          const pcfg = EXTRA_CONFIG.plaque;
          if (plaqueStep === 0) {
            // 第二次点击：翻面，露出牌子上写的那句（默认「学业顺遂」，写过就是自己那句）
            plaqueMotion?.flip();
            plaqueStep = 1;
            const word = plaqueMotion?.getText?.() || pcfg.text;
            onStatus(`吊牌翻面 · ${word}`);
            onInteract({ type: 'plaque', flipped: true, text: word });
            emitFocus(hot, `${word} · 再点一次自定义字符`);
          } else if (plaqueStep === 1) {
            // 第三次点击：弹出自定义字符小页面（最多 6 字）
            plaqueStep = 2;
            emitPanel('plaque', { maxChars: pcfg.custom.maxChars });
            onStatus('自定义吊牌字符 · 最多 6 个字');
            onInteract({ type: 'plaqueCustom' });
            emitFocus(hot, pcfg.customHint);
          } else {
            // 第四次点击：翻回 Gravity
            plaqueMotion?.flip();
            plaqueStep = 0;
            onStatus('吊牌翻回 · Gravity');
            onInteract({ type: 'plaque', flipped: false });
            emitFocus(hot, hot.offHint, true);
          }
          return;
        }

        // 笔记本：第二次署名，第三次（及以后）小目标
        if (notebookStep === 0) {
          notebookStep = 1;
          emitPanel('sign');
          onStatus('笔记本 · 给本子署个名');
          emitFocus(hot, EXTRA_CONFIG.notebook.goalHint);
        } else {
          notebookStep = 2;
          emitPanel('goals');
          onStatus('笔记本 · 设置小目标');
          emitFocus(hot, EXTRA_CONFIG.notebook.doneHint, true);
        }
        onInteract({ type: 'notebook', step: notebookStep });
        return;
      }

      if (EXTRA_CONFIG.interaction.twoStep) {
        if (stagedHot !== hot) {
          // 第一次点击：只聚焦相机。聚焦雷达时，云台开始上下左右扫描
          stagedHot = hot;
          stageDone = false;
          pushInHot(hot, { duration: EXTRA_CONFIG.interaction.focusDuration });
          emitFocus(hot);
          onStatus(`已聚焦 ${hot.label} · ${EXTRA_CONFIG.interaction.hint}`);
          onInteract({ type: 'focus', page: hot.page });
          return;
        }
        // 第二次点击同一个物件：才进入对应功能页。
        // 暂存先别清 —— 上层的转场要读 stagedPage() 才知道「镜头已经推到位了」，
        // 好跳过第二次推近、直接压暗换页。onNavigate 是同步的，回来再清。
      }

      onInteract({ type: 'enter', page: hot.page });
      onNavigate(hot.page);
      if (stagedHot === hot) clearStage();
      return;
    }

    // 点空处撤销聚焦
    if (stagedHot) cancelFocus();
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && stagedHot) cancelFocus();
  }

  /** 从命中点往上找，看它属于哪个入口物件 */
  function pickHot() {
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(model, true);
    if (!hits.length) return null;

    // 只看最前面那一个命中：挡在前面的道具就是挡着。
    // 以前会一路穿透到后面，点开关会穿到桌面上，把入口又「捡」回来。
    let obj = hits[0].object;
    while (obj && obj !== model) {
      const hot = pickables.find((item) => item.node === obj);
      if (hot) return hot;
      obj = obj.parent;
    }
    return null;
  }

  renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('gravity:panelclose', onPanelClose);

  // ---------- 尺寸 ----------
  function resize() {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 1.02 ? 50 : 38;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // ---------- 循环 ----------
  const clock = new THREE.Clock();
  let raf = 0;
  let elapsed = 0;
  let lastHoverEmit = 0;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;

    // 镜头由 GSAP 补间直接写入相机；控制权在用户手里时才跑 OrbitControls
    if (controls.enabled) controls.update();

    if (!reduced) {
      const breath = 0.82 + 0.18 * Math.sin(elapsed * 1.6);
      for (const item of pulseMats) {
        item.mat.emissiveIntensity = item.base * (0.86 + 0.14 * breath);
      }
      heroLight.intensity = 3.2 + Math.sin(elapsed * 0.9) * 0.18;
    }

    // 附加动效：雷达云台必须排在 pulseMats 之后（LED 呼吸是基准值），
    // 台灯开关做聚光灯 / 灯泡自发光的淡入淡出
    radarMotion?.update(dt, elapsed);
    lampControl?.update(dt);
    // 全屋明亮必须排在 heroLight 呼吸之后；吊牌翻面每帧插值角度与字样透明度
    ambientMode?.update(dt, elapsed);
    plaqueMotion?.update(dt);

    // 悬停检测（运镜期间不拾取，避免文案下面闪标签）
    if (activePointer && !dragging && !camTween) {
      const next = pickHot();
      if (next !== hovered) {
        hovered = next;
        renderer.domElement.classList.toggle('is-pointing', Boolean(next));
        if (!next) onHover(null);
      }
    }

    if (forcedHot && elapsed >= forcedUntil) forcedHot = null;
    const glowing = hovered || forcedHot;

    // 悬停反馈：只在原本不自发光的部分轻轻透一层琥珀，再加一点柔光
    for (const hot of hotspots) {
      const active = glowing === hot;
      for (const item of hot.glowMats) {
        if (!item.tintable) continue;
        const k = 1 - Math.exp(-9 * dt);
        item.mat.emissive.lerp(active ? warm : item.color, k);
        item.mat.emissiveIntensity = damp(
          item.mat.emissiveIntensity,
          active ? 0.15 : 0,
          9,
          dt
        );
      }
    }

    hoverGlow.material.opacity = damp(hoverGlow.material.opacity, glowing ? 0.26 : 0, 8, dt);
    if (glowing) {
      // 正式模型的物件是实体、不是空地：光晕要退到物件后面，只在边缘透一圈，
      // 直接盖在焦平面上会把雷达糊成一颗发光的蛋。
      hoverGlow.position
        .copy(glowing.focus)
        .addScaledVector(
          tmpDir.copy(glowing.focus).sub(camera.position).normalize(),
          glowing.id === 'radar' ? 0.22 : 0.16
        );
      const size = glowing.id === 'radar' ? 1.15 : 0.85;
      hoverGlow.scale.set(size, size, 1);
    }

    if (hovered) {
      if (elapsed - lastHoverEmit > 0.05) {
        lastHoverEmit = elapsed;
        projected.copy(hovered.focus).project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        onHover({
          no: hovered.no,
          label: hovered.label,
          desc: hovered.desc,
          act: hoverAct(hovered),
          page: hovered.page,
          x: ((projected.x + 1) / 2) * rect.width,
          y: ((1 - projected.y) / 2) * rect.height
        });
      }
    }

    renderer.render(scene, camera);
  }

  frame();
  onStatus('实验室已就绪 · 成员 D 场景 v2');
  onReady();

  // 只在开发时挂一个句柄：调机位、查物件、截图对位都要用，打包产物里没有。
  // 严格模式下 React 会双挂载，全局 window.__gravityDebug 可能停在已卸载的旧实例上，
  // 所以同时把同一个 getter 挂到场景句柄上，验证脚本优先取活跃实例。
  const debugApi = () => ({
    scene, camera, renderer, controls, model, poses: POSES, hotspots, pickables,
    radarMotion, lampControl, ambientMode, plaqueMotion, notebookHotspots,
    getState: () => ({
      plaqueStep,
      notebookStep,
      staged: stagedHot?.id ?? null,
      plaqueText: plaqueMotion?.getText?.() ?? '',
      plaqueCustom: plaqueMotion?.isCustom?.() ?? false,
      ambientLevel: ambientMode?.level?.() ?? 0,
      shelfIntensity: shelfFill.intensity
    })
  });
  // StrictMode 会挂两次，先挂的那份可能晚到；只认还连着 DOM 的那一个，
  // 免得调试对象指向已经 dispose 的旧场景（相机不再更新，投影会算错）。
  if (import.meta.env.DEV && renderer.domElement.isConnected) {
    window.__gravityDebug = debugApi();
  }

  return {
    /** 聚焦到 door / shelf / terminal / desk / radar / radarClose / outro */
    focusOn,
    /** 点击入口时的推近（从当前位置靠近该物件），页面切走后由 Lab 卸载回收 */
    focusObject: pushIn,
    release: releaseCamera,
    endTour: releaseCamera,
    isFocused: () => held,
    /** 台灯开关：界面按钮与三维点击共用同一份状态 */
    toggleLamp: () => lampControl?.toggle(),
    setLamp: (on) => lampControl?.set(on),
    isLampOn: () => Boolean(lampControl?.isOn()),
    /** 两段式点击：当前是否处在「已聚焦」的状态 */
    isStaged: () => Boolean(stagedHot),
    /** 已聚焦到哪个入口页（布景开关没有 page，返回 null）；上层据此跳过重复推近 */
    stagedPage: () => stagedHot?.page ?? null,
    /** 全屋明亮：界面按钮与铜盘两段式点击共用同一份状态 */
    toggleAmbient: () => ambientMode?.toggle(),
    setAmbient: (on) => ambientMode?.set(on),
    isAmbientOn: () => Boolean(ambientMode?.isOn()),
    /** 吊牌：界面可主动翻面（三维点击走三段式） */
    flipPlaque: () => plaqueMotion?.flip(),
    isPlaqueFlipped: () => Boolean(plaqueMotion?.isFlipped()),
    /** 小页面提交自定义字符后写回牌面 */
    setPlaqueText,
    getPlaqueText: () => plaqueMotion?.getText?.() ?? '',
    /** 让界面也能主动打开笔记本小页面 */
    openNotebook: (view = 'goals') => emitPanel(view),
    /** 开发期验证用：返回当前活跃场景的内部对象 */
    ...(import.meta.env.DEV ? { debug: debugApi } : {}),
    /** 把某个热区投影成视口坐标，教程的假光标靠它找到物件 */
    projectHotspot(page) {
      const hot = hotspots.find((item) => item.page === page);
      if (!hot) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      projected.copy(hot.focus).project(camera);
      if (projected.z > 1) return null;
      return {
        x: rect.left + ((projected.x + 1) / 2) * rect.width,
        y: rect.top + ((1 - projected.y) / 2) * rect.height
      };
    },
    /** 教程演示时临时点亮一个热区，不需要用户真的把鼠标放上去 */
    highlight(page, ms = 2400) {
      const hot = hotspots.find((item) => item.page === page);
      if (!hot) return;
      forcedHot = hot;
      forcedUntil = elapsed + ms / 1000;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('gravity:panelclose', onPanelClose);
      controls.dispose();
      radarMotion?.dispose();
      lampControl?.dispose();
      ambientMode?.dispose();
      plaqueMotion?.dispose();
      hoverGlowTex.dispose();
      disposeObject(scene);
      scene.environment = null;
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}

/** 悬停柔光贴图（径向渐变），只有这一张是本地生成的 */
function glowTexture() {
  const el = document.createElement('canvas');
  el.width = 128;
  el.height = 128;
  const ctx = el.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255, 226, 178, 0.9)');
  grad.addColorStop(0.35, 'rgba(255, 196, 120, 0.35)');
  grad.addColorStop(1, 'rgba(255, 180, 100, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
