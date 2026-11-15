/** 公共三维工具 */

import * as THREE from 'three';

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const lerp = (a, b, t) => a + (b - a) * t;

/** 与帧率无关的阻尼 */
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

/** 颜色深浅的工具：给同一材质生成不同色号的副本 */
export function tint(material, color) {
  const clone = material.clone();
  clone.color = new THREE.Color(color);
  return clone;
}

/** 木料材质 */
export function woodMaterial(map, color = '#8a6440', { rough = 0.78 } = {}) {
  return new THREE.MeshStandardMaterial({
    map,
    color,
    roughness: rough,
    metalness: 0.04
  });
}

/** 黄铜 / 旧铜 */
export function brassMaterial(color = '#9a7643') {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.34,
    metalness: 0.86
  });
}

/** 收集材质与贴图，统一释放 */
export function disposeObject(root) {
  const mats = new Set();
  const geos = new Set();
  const texs = new Set();

  root.traverse((obj) => {
    if (obj.geometry) geos.add(obj.geometry);
    const m = obj.material;
    if (!m) return;
    const list = Array.isArray(m) ? m : [m];
    list.forEach((mat) => {
      mats.add(mat);
      Object.values(mat).forEach((value) => {
        if (value && value.isTexture) texs.add(value);
      });
    });
  });

  geos.forEach((g) => g.dispose());
  mats.forEach((m) => m.dispose());
  texs.forEach((t) => t.dispose());
}

export function isReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

/** 用固定种子生成稳定的伪随机，保证每次刷新物件排布一致 */
export function seeded(seed = 1) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}
