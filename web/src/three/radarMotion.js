/**
 * 雷达云台：聚焦（准备使用）时让 lab_radar 上下左右转动
 *
 * 建模包说明：D 交付的 models/lab_radar.glb 是「圆盘 + 铜环 + 支架」熔在
 * 一个 mesh 里的 8 个 primitive（13,512 面），整场景 00_scene.glb 中对应
 * `lab_radar` 节点。顶点已是世界坐标、节点本身没有旋转，所以这里不改 GLB、
 * 不拆几何，只在运行时挂一个转轴 Group：轴心取底座圆心，yaw 左右扫、
 * pitch 上下俯仰，底座是圆的，小幅转动不会穿桌面。
 *
 * 另外在扫描玻璃前贴一张会旋转的扇形贴图，配合原有 LED 呼吸做「正在扫描」的动效。
 * 原场景的 pulseMats 呼吸逻辑保持原样，本模块只在其结果上乘一个增强系数。
 */

import * as THREE from 'three';
import { damp, isReducedMotion } from './lib.js';
import { EXTRA_CONFIG } from './extras.config.js';

const DEG = Math.PI / 180;

/** 一张带拖尾的扇形扫掠贴图（程序化生成，不引入新资源文件） */
function sweepTexture() {
  const el = document.createElement('canvas');
  el.width = 256;
  el.height = 256;
  const ctx = el.getContext('2d');
  const c = 128;

  // 用 36 片窄扇形拼出角度衰减，越靠近扫掠前沿越亮
  const slices = 36;
  const spread = Math.PI * 0.72;
  for (let i = 0; i < slices; i += 1) {
    const a0 = -spread + (spread * i) / slices;
    const a1 = -spread + (spread * (i + 1)) / slices;
    const alpha = 0.02 + 0.5 * Math.pow(i / slices, 2.1);
    const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
    grad.addColorStop(0, `rgba(255, 214, 156, ${alpha * 0.25})`);
    grad.addColorStop(0.42, `rgba(255, 196, 120, ${alpha})`);
    grad.addColorStop(1, 'rgba(255, 176, 96, 0)');
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, c, a0, a1);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 找不到雷达节点时返回一个空实现，场景其余部分照常工作 */
function empty() {
  return {
    setActive() {},
    update() {},
    dispose() {},
    available: false
  };
}

export function createRadarMotion({ model }) {
  const cfg = EXTRA_CONFIG.radar;
  const node = model.getObjectByName(cfg.node);
  if (!node) {
    if (import.meta.env.DEV) console.warn('[radar-motion] 模型里找不到节点', cfg.node);
    return empty();
  }

  const parent = node.parent;
  const reduced = isReducedMotion();
  model.updateMatrixWorld(true);

  // ---- 盘面位置：优先按扫描玻璃量，取不到就退回整个雷达的包围盒 ----
  let glassBox = null;
  node.traverse((obj) => {
    if (!obj.isMesh || glassBox) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.some((m) => m && /ScanGlass/i.test(m.name || ''))) {
      glassBox = new THREE.Box3().setFromObject(obj);
    }
  });

  const whole = new THREE.Box3().setFromObject(node);
  // 万一材质名对不上，就按「底座宽度 = 圆盘直径」在包围盒上半部估一个盘面
  if (!glassBox) {
    const size = whole.getSize(new THREE.Vector3());
    const cx = (whole.min.x + whole.max.x) / 2;
    const cz = (whole.min.z + whole.max.z) / 2;
    const r = size.x / 2;
    const cy = whole.max.y - r;
    glassBox = new THREE.Box3(
      new THREE.Vector3(cx - r, cy - r, cz),
      new THREE.Vector3(cx + r, cy + r, cz)
    );
  }
  const face = glassBox;
  const faceSize = face.getSize(new THREE.Vector3());
  const faceCenter = face.getCenter(new THREE.Vector3());
  const radius = (Math.max(faceSize.x, faceSize.y) / 2) * cfg.sweep.scale;

  // ---- 转轴：底座圆心（y 抬 baseLift，留一点余量不压进桌面） ----
  const pivotPos = new THREE.Vector3(
    (whole.min.x + whole.max.x) / 2,
    whole.min.y + cfg.baseLift,
    (whole.min.z + whole.max.z) / 2
  );

  // 转轴挂在 model 之下：Raycaster 仍按 intersectObject(model, true) 拾取，
  // 命中点沿 parent 链往上找入口也能照常命中 lab_radar。
  const pivot = new THREE.Group();
  pivot.name = 'radar_gimbal';
  pivot.position.copy(model.worldToLocal(pivotPos.clone()));
  model.add(pivot);

  // attach 会保留世界变换：几何仍落在原处，只是从此绕 pivot 转
  model.updateMatrixWorld(true);
  pivot.attach(node);
  model.updateMatrixWorld(true);

  // ---- 盘面扫掠 ----
  const sweepMap = sweepTexture();
  const sweepMat = new THREE.MeshBasicMaterial({
    map: sweepMap,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false
  });
  const sweepGeo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  const sweep = new THREE.Mesh(sweepGeo, sweepMat);
  sweep.name = 'radar_sweep';
  sweep.renderOrder = 3;
  // 贴在盘面前方，不能挡住 Raycaster 对 lab_radar 的拾取
  sweep.raycast = () => {};
  // 把「盘面前方一点」的世界坐标换算成 pivot 的本地坐标
  const sweepWorld = new THREE.Vector3(
    faceCenter.x,
    faceCenter.y,
    face.max.z + cfg.sweep.frontOffset
  );
  sweep.position.copy(pivot.worldToLocal(sweepWorld.clone()));
  pivot.add(sweep);

  // ---- 盘面 LED / 扫描玻璃：只做「乘性」增强，不覆盖原呼吸曲线 ----
  const ledMats = [];
  const seen = new Set();
  node.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats || []) {
      if (!m || !m.emissive || seen.has(m)) continue;
      if (/^MAT_LED/i.test(m.name || '') || /ScanGlass/i.test(m.name || '')) {
        seen.add(m);
        ledMats.push(m);
      }
    }
  });

  let active = false;
  let blend = 0;
  let spin = 0;

  return {
    available: true,
    /** 是否处于「聚焦 / 准备使用」状态 */
    setActive(value) {
      active = Boolean(value) && !reduced;
    },
    /**
     * 每帧调用。必须放在原场景 pulseMats 呼吸之后：
     * 那里的 emissiveIntensity 是基准值，这里再乘一个系数，退房时自动回到 1。
     */
    update(dt, elapsed) {
      blend = damp(blend, active ? 1 : 0, cfg.blend, dt);
      spin += dt * cfg.sweep.speed * blend;

      const yaw =
        cfg.yawDeg * DEG * Math.sin((elapsed * Math.PI * 2) / cfg.yawPeriod) * blend;
      const pitch =
        cfg.pitchDeg * DEG *
        Math.sin((elapsed * Math.PI * 2) / cfg.pitchPeriod + 0.85) *
        blend;
      // 先俯仰后偏航（XYZ 顺序），盘面看起来是在「抬头找信号再左右扫」
      pivot.rotation.set(pitch, yaw, 0);

      sweep.rotation.z = -spin;
      sweepMat.opacity = cfg.sweep.opacity * blend * (0.78 + 0.22 * Math.sin(elapsed * 3.1));

      const boost = 1 + cfg.ledBoost * blend * (0.5 + 0.5 * Math.sin(elapsed * 5.2));
      for (const m of ledMats) m.emissiveIntensity *= boost;
    },
    dispose() {
      pivot.rotation.set(0, 0, 0);
      pivot.updateMatrixWorld(true);
      sweepGeo.dispose();
      sweepMat.dispose();
      sweepMap.dispose();
      pivot.remove(sweep);
      parent?.attach(node); // 还原节点，交给 roomScene 的 disposeObject 统一释放
      pivot.removeFromParent();
    }
  };
}
