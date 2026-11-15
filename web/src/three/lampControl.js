/**
 * 台灯开关（台灯本体）
 *
 * 台灯已换成运行时生成的乳白球形灯（deskLamp.js），原关节臂台灯在装载后隐藏；
 * 铜盘 lab_switch 现在只是纯装饰，不再挂任何开关 / 聚焦热区。
 *
 * 点一下直接开 / 关，亮度压低（原场景 5.0 → 2.2），关灯时同步熄掉灯口柔光与
 * 球罩自发光，不是只把聚光灯调 0。
 *
 * 「点亮整间屋子」原来挂在雷达左前的 gravity 铜盘上，现已从场景里撤掉——
 * 全屋明亮改由顶栏的「环境」按钮控制（ambientMode 仍在，只是不再有铜盘热区），
 * 免得用户在三维场景里到处找那个直径几十像素的圆盘。
 */

import * as THREE from 'three';
import { damp } from './lib.js';
import { EXTRA_CONFIG } from './extras.config.js';
import { buildDeskLamp } from './deskLamp.js';

export function createLampControl({ model, scene }) {
  const cfg = EXTRA_CONFIG.lamp;
  const originalLampNode = model.getObjectByName(cfg.node);
  const replacement =
    cfg.style === 'globe' && originalLampNode
      ? buildDeskLamp({ model, original: originalLampNode, cfg })
      : null;
  const lampNode = replacement?.group || originalLampNode;

  let on = cfg.defaultOn;
  let level = on ? 1 : 0; // 0..1，开关做淡入淡出

  let spot = null;
  let target = null;
  let halo = null;
  const bulbMats = [];

  if (lampNode) {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(lampNode);
    const center = box.getCenter(new THREE.Vector3());
    const lightPos =
      replacement?.lightPos ||
      new THREE.Vector3(center.x, box.max.y - 0.02, center.z);
    const haloPos =
      replacement?.haloPos ||
      new THREE.Vector3(center.x, box.max.y - 0.06, center.z);

    spot = new THREE.SpotLight(
      '#ffb877',
      cfg.intensity * level,
      cfg.distance,
      cfg.angle,
      cfg.penumbra,
      2
    );
    spot.position.copy(lightPos);
    target = new THREE.Object3D();
    target.position.set(center.x + 0.16, 0.76, center.z + 0.18);
    spot.target = target;
    spot.castShadow = true;
    spot.shadow.mapSize.set(512, 512);
    scene.add(spot, target);

    halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      new THREE.MeshBasicMaterial({
        color: '#ffc98c',
        transparent: true,
        opacity: cfg.haloOpacity * level,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false
      })
    );
    halo.position.copy(haloPos);
    scene.add(halo);

    if (replacement) {
      bulbMats.push(...replacement.bulbMats);
    } else {
      const seen = new Set();
      lampNode.traverse((obj) => {
        if (!obj.isMesh) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats || []) {
          if (!m || !m.emissive || seen.has(m)) continue;
          const name = m.name || '';
          if (!/Bulb|ShadeIn|^bulb$/i.test(name)) continue;
          seen.add(m);
          bulbMats.push({ mat: m, base: m.emissiveIntensity ?? 1 });
        }
      });
    }
  }

  function emit() {
    window.dispatchEvent(new CustomEvent('gravity:lamp', { detail: { on } }));
  }

  /** 让界面上的台灯开关按钮能同步状态（场景比 React 挂载晚，先补发一次） */
  queueMicrotask(emit);

  function set(value) {
    const next = Boolean(value);
    if (next === on) return on;
    on = next;
    emit();
    return on;
  }

  /** 由 roomScene 挂到 pickables：只作开关热区，不是页面入口 */
  function makeHot(node, id, label, desc, opts = {}) {
    if (!node) return null;
    const box = new THREE.Box3().setFromObject(node);
    const focus = box.getCenter(new THREE.Vector3());
    focus.y = box.max.y - Math.min(0.06, (box.max.y - box.min.y) * 0.18);
    return {
      id,
      kind: opts.kind || 'switch',
      node,
      box,
      focus,
      page: null,
      pose: opts.pose || null,
      no: '·',
      label,
      desc,
      hint: opts.hint || null,
      onHint: opts.onHint || null,
      offHint: opts.offHint || null,
      get act() {
        return on ? '关灯' : '开灯';
      },
      glowMats: []
    };
  }

  const switchHotspots = [makeHot(lampNode, 'lamp', '台灯', '点击开 / 关灯 · 微光')].filter(Boolean);

  return {
    switchHotspots,
    isOn: () => on,
    set,
    toggle: () => set(!on),
    update(dt) {
      level = damp(level, on ? 1 : 0, cfg.fade, dt);
      if (Math.abs(level - (on ? 1 : 0)) < 0.001) level = on ? 1 : 0;
      if (spot) spot.intensity = cfg.intensity * level;
      if (halo) halo.material.opacity = cfg.haloOpacity * level;
      for (const item of bulbMats) {
        item.mat.emissiveIntensity =
          item.base * (cfg.bulbOff + (cfg.bulbOn - cfg.bulbOff) * level);
      }
    },
    dispose() {
      if (spot) scene.remove(spot);
      if (target) scene.remove(target);
      if (halo) {
        scene.remove(halo);
        halo.geometry.dispose();
        halo.material.dispose();
      }
      replacement?.dispose();
    }
  };
}

export default createLampControl;
