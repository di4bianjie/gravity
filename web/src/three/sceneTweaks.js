/**
 * 布景校正：全部在模型装载后、运行时做，GLB 文件本身一个字节都不改。
 *
 * D 的模型是按物件合并 primitive 的（一个 mesh 里含有整座书架框架、
 * 整把椅子），所以既不能简单地 `node.visible = false`，也不能给某一根杆子
 * 单独挂旋转。这里的做法是：
 *   - 书架右侧立柱：按三角形的位置重建 index，只丢掉那根竖杆的面；
 *   - 书架右侧悬臂横梁：wall_decor 里一根与层板同高的贴墙细杆，按高度整根剔除；
 *   - 椅子靠背：按顶点高度把座面以上的部分向后（-x）推，得到后倾角；
 *   - 铜盘左侧书堆：整节点隐藏并把 raycast 置空，既不渲染也不挡拾取；
 *   - 共享材质隔离：书架用的 MAT_Trim 和房间踢脚线、墙饰是同一个材质对象，
 *     不隔离的话悬停书架时房间底部那根梁会跟着一起发亮。给书架单独 clone
 *     一份材质，房间那侧就完全不受影响了。
 *
 * 顶点是 glTF 世界坐标、根节点无变换，所以可以直接按坐标判断。
 */

import * as THREE from 'three';
import { EXTRA_CONFIG } from './extras.config.js';

function materialsOf(obj) {
  return Array.isArray(obj.material) ? obj.material : [obj.material];
}

/** 找到 obj 所属的顶层物件（model 的直接子节点） */
function topOwner(obj, model) {
  let cur = obj;
  while (cur.parent && cur.parent !== model) cur = cur.parent;
  return cur === model ? null : cur;
}

/** 隐藏节点：不渲染、不参与拾取，但仍留在场景图里以便统一释放 */
function hideNodes(model, names) {
  for (const name of names) {
    const node = model.getObjectByName(name);
    if (!node) continue;
    node.visible = false;
    node.traverse((obj) => {
      if (obj.isMesh) obj.raycast = () => {};
    });
  }
}

/** 只剔除书架最右侧那根竖立柱的三角形；层板 / 顶板是水平面，y 跨度接近 0，不会被误删 */
function dropBookshelfPost(shelf, cfg) {
  if (!shelf || !cfg) return;
  const seen = new Set();
  shelf.traverse((obj) => {
    if (!obj.isMesh || seen.has(obj.geometry)) return;
    if (!materialsOf(obj).some((m) => m && m.name === cfg.material)) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    const index = geo.index;
    if (!pos || !index) return;

    const keep = [];
    let removed = 0;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i);
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      const xs = [pos.getX(a), pos.getX(b), pos.getX(c)];
      const ys = [pos.getY(a), pos.getY(b), pos.getY(c)];
      const isPost =
        Math.min(...xs) > cfg.minX &&
        Math.max(...ys) - Math.min(...ys) > cfg.minYSpan;
      if (isPost) {
        removed += 1;
        continue;
      }
      keep.push(a, b, c);
    }
    if (removed) {
      geo.setIndex(keep);
      geo.computeBoundingSphere();
      seen.add(geo);
    }
  });
}

/**
 * 剔除书架右侧那根悬臂横梁：wall_decor 的 MAT_Trim 里 y 落在 [yMin, yMax] 的
 * 全部三角形（一整根贴墙细杆）。墙上画框 / 纸张在更高的 y，不会被误删。
 */
function dropWallBeam(model, cfg) {
  if (!cfg) return;
  const root = model.getObjectByName(cfg.node);
  if (!root) return;
  const seen = new Set();
  root.traverse((obj) => {
    if (!obj.isMesh || seen.has(obj.geometry)) return;
    if (!materialsOf(obj).some((m) => m && m.name === cfg.material)) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    const index = geo.index;
    if (!pos || !index) return;

    const keep = [];
    let removed = 0;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i);
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      const ys = [pos.getY(a), pos.getY(b), pos.getY(c)];
      const isBeam = Math.min(...ys) >= cfg.yMin && Math.max(...ys) <= cfg.yMax;
      if (isBeam) {
        removed += 1;
        continue;
      }
      keep.push(a, b, c);
    }
    if (removed) {
      geo.setIndex(keep);
      geo.computeBoundingSphere();
      seen.add(geo);
    }
  });
}

/** 椅背后倾：座面以上的顶点按高度往 -x 偏移，框架与皮革靠背一起动 */
function tiltChairBack(chair, cfg) {
  if (!chair || !cfg) return;
  const seen = new Set();
  chair.traverse((obj) => {
    if (!obj.isMesh || seen.has(obj.geometry)) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    if (!pos) return;
    let changed = false;
    for (let i = 0; i < pos.count; i += 1) {
      const y = pos.getY(i);
      if (y <= cfg.seatY) continue;
      pos.setX(i, pos.getX(i) - (y - cfg.seatY) * cfg.slope);
      changed = true;
    }
    if (changed) {
      pos.needsUpdate = true;
      geo.computeBoundingSphere();
      seen.add(geo);
    }
  });
}

/**
 * 把「被多个物件共用的材质」在指定热区节点上换成独立副本。
 * 返回 clone 出来的材质，仅用于调试统计；场景释放时 disposeObject 会统一回收。
 */
export function isolateSharedMaterials(model, roots) {
  const owners = new Map();
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const top = topOwner(obj, model);
    if (!top) return;
    for (const mat of materialsOf(obj)) {
      if (!mat) continue;
      if (!owners.has(mat)) owners.set(mat, new Set());
      owners.get(mat).add(top);
    }
  });

  const cache = new Map();
  const clones = [];
  for (const root of roots) {
    if (!root) continue;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const swap = (mat) => {
        if (!mat || (owners.get(mat)?.size ?? 0) <= 1) return mat;
        if (!cache.has(mat)) {
          const copy = mat.clone();
          cache.set(mat, copy);
          clones.push(copy);
        }
        return cache.get(mat);
      };
      obj.material = Array.isArray(obj.material)
        ? obj.material.map(swap)
        : swap(obj.material);
    });
  }
  return clones;
}

/** 一次性应用全部布景校正；在 DRESSING 平移之后、收集热区材质之前调用 */
export function applySceneTweaks(model) {
  const cfg = EXTRA_CONFIG.room;
  model.updateMatrixWorld(true);
  hideNodes(model, cfg.hideNodes || []);
  dropBookshelfPost(model.getObjectByName('nav_bookshelf'), cfg.bookshelfPost);
  dropWallBeam(model, cfg.wallBeam);
  tiltChairBack(model.getObjectByName('chair'), cfg.chairBack);
  return { config: cfg };
}

export default applySceneTweaks;
