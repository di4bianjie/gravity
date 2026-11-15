/**
 * 乳白球形台灯：替换 D 原版的黄铜关节臂台灯，运行时生成，不动 GLB。
 *
 * 原 lamp 节点整体隐藏（并把 raycast 置空，避免看不见的几何挡住拾取），
 * 新灯以同一桌面位置挂进 model：深石墨圆盘底座 + 细铜杆 + 乳白磨砂球罩，
 * 球罩自己就是发光体，开 / 关时由 lampControl 统一淡入淡出。
 * 所有部件都不投影，否则球罩会把自己的聚光挡成一圈黑影。
 */

import * as THREE from 'three';
import { EXTRA_CONFIG } from './extras.config.js';

export function buildDeskLamp({ model, original, cfg }) {
  if (!original) return null;

  const g = cfg.globe;
  const box = new THREE.Box3().setFromObject(original);
  const center = box.getCenter(new THREE.Vector3());
  const floorY = box.min.y + 0.002;

  // 原台灯彻底退出渲染与拾取
  original.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.visible = false;
    obj.raycast = () => {};
  });

  const group = new THREE.Group();
  group.name = 'desk_lamp_globe';
  group.position.set(center.x, floorY, center.z);
  model.add(group);

  const baseMat = new THREE.MeshStandardMaterial({
    color: g.baseColor,
    roughness: 0.55,
    metalness: 0.45
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: g.metalColor,
    roughness: 0.3,
    metalness: 0.85
  });
  const globeMat = new THREE.MeshStandardMaterial({
    color: g.globeColor,
    roughness: 0.92,
    metalness: 0,
    emissive: new THREE.Color('#ffd9a0'),
    emissiveIntensity: g.emissiveOn,
    transparent: true,
    opacity: 0.96
  });

  const add = (geo, mat, x, y, z) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // 圆盘底座 + 一圈铜边
  add(
    new THREE.CylinderGeometry(g.baseRadius, g.baseRadius * 1.04, g.baseHeight, 36),
    baseMat,
    0,
    g.baseHeight / 2,
    0
  );
  const ring = add(
    new THREE.TorusGeometry(g.baseRadius * 0.97, 0.0035, 10, 40),
    metalMat,
    0,
    g.baseHeight - 0.002,
    0
  );
  ring.rotation.x = Math.PI / 2;

  // 底座上的小开关钮（装饰，真正的开关是整盏灯可点）
  add(
    new THREE.SphereGeometry(g.knobRadius, 16, 12),
    metalMat,
    g.baseRadius * 0.58,
    g.baseHeight + 0.002,
    0
  );

  // 细铜杆
  const stemY = g.baseHeight + g.stemHeight / 2;
  add(
    new THREE.CylinderGeometry(g.stemRadius, g.stemRadius * 1.12, g.stemHeight, 16),
    metalMat,
    0,
    stemY,
    0
  );

  // 球罩下的小铜托
  add(
    new THREE.CylinderGeometry(g.collarRadius, g.collarRadius * 0.72, 0.014, 24),
    metalMat,
    0,
    g.baseHeight + g.stemHeight,
    0
  );

  // 乳白球罩 + 顶部铜帽
  add(new THREE.SphereGeometry(g.globeRadius, 36, 26), globeMat, 0, g.globeY, 0);
  add(
    new THREE.SphereGeometry(0.013, 16, 12),
    metalMat,
    0,
    g.globeY + g.globeRadius - 0.004,
    0
  );

  const world = (y) =>
    new THREE.Vector3(center.x, floorY + y, center.z);

  return {
    group,
    /** lampControl 收集的自发光材质：球罩本身 */
    bulbMats: [{ mat: globeMat, base: g.emissiveOn }],
    /** 聚光从球罩中心发出，灯口柔光落在球罩下沿 */
    lightPos: world(g.globeY),
    haloPos: world(g.globeY - g.globeRadius + 0.018),
    dispose() {
      original.visible = true;
    }
  };
}

export default buildDeskLamp;
