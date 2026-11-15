/**
 * Gravity 吊牌：可聚焦、可翻面，字样从 Gravity 渐变成「学业顺遂」或自定义字符
 *
 * 模型里 `nav_sign` 是一块挂在墙上的铜框牌（MAT_Brass.006 框 / MAT_Graphite.005 底 /
 * MAT_Ivory.001 浮雕字），GLB 不动、不拆几何、不换贴图。运行时给它挂一层翻转轴：
 *   - 原浮雕字材质渐隐；
 *   - 正面浮出一张程序化生成的字牌（跟随原字渐隐渐入）；
 *   - 牌子绕竖直轴翻 180°，背面同时贴一张同样字样，翻过来正好朝向相机。
 * 于是「字符渐变」与「翻牌」同时发生，再点一次能整块翻回 Gravity。
 *
 * 三段式由 roomScene 的状态机驱动，本模块只负责「显示什么字 / 翻没翻」：
 *   setText() 换字时重新生成贴图并做一次极短的溶解，翻回 Gravity 时复位成默认文案。
 *
 * 字牌按 EXTRA_CONFIG.plaque 铺满：深色牌芯几乎覆盖整块铜牌内面，
 * 四个字的金字横贯牌面；字数更多时字号自动收缩，保证不裁切。
 * 字牌不参与拾取（raycast 置空）。
 */

import * as THREE from 'three';
import { damp, isReducedMotion } from './lib.js';
import { EXTRA_CONFIG } from './extras.config.js';

const DEG = Math.PI / 180;
const FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** 程序化生成中文金字贴图，不引入新资源文件 */
function wordTexture(text, plate, cfg) {
  const W = 768;
  const H = 256;
  const el = document.createElement('canvas');
  el.width = W;
  el.height = H;
  const ctx = el.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  if (plate) {
    const ix = W * cfg.plateInsetX;
    const iy = H * cfg.plateInsetY;
    const x = ix;
    const y = iy;
    const w = W - 2 * ix;
    const h = H - 2 * iy;
    const bg = ctx.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, '#2c251c');
    bg.addColorStop(1, '#16120e');
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = bg;
    roundedRect(ctx, x, y, w, h, 14);
    ctx.fill();
    ctx.restore();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(206, 162, 98, 0.5)';
    roundedRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 13);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(240, 211, 160, 0.12)';
    roundedRect(ctx, x + 8, y + 8, w - 16, h - 16, 9);
    ctx.stroke();
  }

  // 字号按字数自动收缩：六个字也不会顶到牌芯边缘
  let size = cfg.fontMax;
  ctx.font = `600 ${size}px ${FONT_STACK}`;
  while (ctx.measureText(text).width > cfg.fontFitWidth && size > cfg.fontMin) {
    size -= 4;
    ctx.font = `600 ${size}px ${FONT_STACK}`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const grad = ctx.createLinearGradient(0, H / 2 - size / 2, 0, H / 2 + size / 2);
  grad.addColorStop(0, '#fff6e2');
  grad.addColorStop(0.55, '#f0d3a0');
  grad.addColorStop(1, '#dcae70');

  const cy = H / 2 + 4;
  ctx.shadowColor = 'rgba(255, 190, 110, 0.42)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = grad;
  ctx.fillText(text, W / 2, cy);

  ctx.shadowBlur = 0;
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(72, 44, 20, 0.3)';
  ctx.strokeText(text, W / 2, cy);

  const tex = new THREE.CanvasTexture(el);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function normalize(raw, maxChars) {
  const str = String(raw ?? '').replace(/[\r\n\t]/g, ' ').trim();
  return Array.from(str).slice(0, maxChars).join('');
}

function empty() {
  return {
    available: false,
    hotspot: null,
    flip: () => false,
    isFlipped: () => false,
    setText: () => null,
    getText: () => '',
    isCustom: () => false,
    update() {},
    dispose() {}
  };
}

export function createPlaqueMotion({ model }) {
  const cfg = EXTRA_CONFIG.plaque;
  const node = model.getObjectByName(cfg.node);
  if (!node) {
    if (import.meta.env.DEV) console.warn('[plaque] 模型里找不到节点', cfg.node);
    return empty();
  }

  const parent = node.parent;
  const reduced = isReducedMotion();
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(node);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  // 上次写下的字存在浏览器本地：刷新之后翻面仍然是那四个字，
  // 不然输入框里留着旧词、牌面上却变回「学业顺遂」，像没保存上。
  function restored() {
    try {
      const raw = window.localStorage.getItem(cfg.custom.storageKey);
      return normalize(raw || '', cfg.custom.maxChars);
    } catch {
      return '';
    }
  }

  const saved = restored();
  let text = saved || cfg.text;
  let custom = Boolean(saved);

  // ---- 翻转轴：牌子几何中心，挂在 model 下，Raycaster 仍能沿父链命中 nav_sign ----
  const pivot = new THREE.Group();
  pivot.name = 'sign_flip';
  pivot.position.copy(model.worldToLocal(center.clone()));
  model.add(pivot);
  model.updateMatrixWorld(true);
  pivot.attach(node);
  model.updateMatrixWorld(true);

  // ---- 材质：翻过来要能看见背面；原浮雕字要能渐隐 ----
  const touched = [];
  const wordMats = [];
  node.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats || []) {
      if (!m) continue;
      if (!touched.some((item) => item.mat === m)) {
        touched.push({
          mat: m,
          side: m.side,
          transparent: m.transparent,
          opacity: m.opacity,
          depthWrite: m.depthWrite
        });
      }
      m.side = THREE.DoubleSide;
      m.needsUpdate = true;
      if (/Ivory/i.test(m.name || '') && !wordMats.includes(m)) wordMats.push(m);
    }
  });
  for (const m of wordMats) {
    m.transparent = true;
    m.depthWrite = false;
    m.needsUpdate = true;
  }

  // ---- 正反两面的新字牌 ----
  let tex = wordTexture(text, false, cfg);
  let backTex = wordTexture(text, true, cfg);
  const geo = new THREE.PlaneGeometry(
    size.x * cfg.textScaleX,
    size.y * cfg.textScaleY
  );
  const makeFace = (name, map) => {
    const mat = new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.renderOrder = 4;
    mesh.raycast = () => {};
    pivot.add(mesh);
    return { mesh, mat };
  };

  const front = makeFace('sign_word_front', tex);
  const back = makeFace('sign_word_back', backTex);
  // pivot 本地坐标 = 世界坐标 - 牌子中心（model 根无变换）
  front.mesh.position.set(0, 0, box.max.z - center.z + cfg.faceOffset);
  back.mesh.position.set(0, 0, box.min.z - center.z - cfg.faceOffset);
  back.mesh.rotation.y = Math.PI;

  const hotspot = {
    id: 'sign',
    kind: 'plaque',
    node,
    box,
    focus: center.clone().add(new THREE.Vector3(0, 0, 0.08)),
    page: null,
    pose: cfg.pose,
    no: '·',
    label: cfg.label,
    desc: cfg.desc,
    act: cfg.act,
    hint: cfg.hint,
    onHint: cfg.onHint,
    offHint: cfg.offHint,
    glowMats: []
  };

  let flipped = false;
  let angle = 0;
  let fade = 0;
  let swap = 0;
  const targetAngle = cfg.flipDeg * DEG;

  /** 换贴图：先溶解一下再显出新字，避免啪一下跳字 */
  function applyTextures(next) {
    const f = wordTexture(next, false, cfg);
    const b = wordTexture(next, true, cfg);
    front.mat.map = f;
    back.mat.map = b;
    front.mat.needsUpdate = true;
    back.mat.needsUpdate = true;
    tex.dispose();
    backTex.dispose();
    tex = f;
    backTex = b;
    swap = 1;
  }

  return {
    available: true,
    hotspot,
    isFlipped: () => flipped,
    getText: () => text,
    isCustom: () => custom,
    /** 写到牌面上的自定义字符，最多 maxChars 个；返回实际写入的文本 */
    setText(raw) {
      const next = normalize(raw, cfg.custom.maxChars);
      if (!next) return null;
      text = next;
      custom = true;
      applyTextures(next);
      return next;
    },
    /**
     * 每次点击切换一次。翻回 Gravity 只翻牌面，不抹掉写过的字：
     * 牌子上那句是「我写的」，不该因为翻回去看一眼就被清掉。
     */
    flip() {
      flipped = !flipped;
      return flipped;
    },
    update(dt) {
      const a = flipped ? targetAngle : 0;
      const f = flipped ? 1 : 0;
      angle = reduced ? a : damp(angle, a, cfg.flipDamp, dt);
      fade = reduced ? f : damp(fade, f, cfg.wordDamp, dt);
      swap = reduced ? 0 : damp(swap, 0, cfg.swapDamp, dt);
      pivot.rotation.y = angle;

      const progress = Math.min(1, Math.max(0, angle / Math.max(targetAngle, 0.0001)));
      const visible = fade * (1 - 0.82 * swap);
      front.mat.opacity = visible * (1 - progress);
      back.mat.opacity = visible * progress;
      for (const m of wordMats) m.opacity = Math.max(0, 1 - fade);
    },
    dispose() {
      pivot.rotation.y = 0;
      pivot.updateMatrixWorld(true);
      for (const item of touched) {
        item.mat.side = item.side;
        item.mat.transparent = item.transparent;
        item.mat.opacity = item.opacity;
        item.mat.depthWrite = item.depthWrite;
        item.mat.needsUpdate = true;
      }
      pivot.remove(front.mesh, back.mesh);
      front.mat.dispose();
      back.mat.dispose();
      geo.dispose();
      tex.dispose();
      backTex.dispose();
      parent?.attach(node);
      pivot.removeFromParent();
    }
  };
}

export default createPlaqueMotion;
