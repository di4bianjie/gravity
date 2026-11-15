/**
 * 网页中的三维学术雷达
 *
 * 只负责「把服务返回的节点画出来」：
 *   - score 决定光点亮度与大小
 *   - bearing / distance 决定方位；缺失时用 user_id 哈希出稳定位置
 *     （仅用于展示排布，不是后端字段，界面上会注明）
 *   - 不做任何匹配计算，也不把 RSSI 换算成距离
 */

import * as THREE from 'three';
import { radarDiscTexture, sweepTexture, glowTexture } from './textures.js';
import { disposeObject, isReducedMotion } from './lib.js';

const DISC_R = 2.0;

function hashAngle(id) {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) % 100000;
  return ((h % 360) * Math.PI) / 180;
}

function hashRadius(id) {
  let h = 7;
  for (let i = 0; i < id.length; i += 1) h = (h * 17 + id.charCodeAt(i)) % 9973;
  return 0.26 + ((h % 60) / 100) * 0.72;
}

export function mountRadar({ container, onSelect = () => {} }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 40);
  // 机位略退：盘半径 2.0，视角 32°，再近就会把盘缘切平
  camera.position.set(0, 8.2, 2.1);
  camera.lookAt(0, 0, 0);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight('#ffe9c9', 1.1));

  const rig = new THREE.Group();
  scene.add(rig);

  // 底盘
  const base = new THREE.Mesh(
    new THREE.CircleGeometry(DISC_R, 96),
    new THREE.MeshBasicMaterial({
      map: radarDiscTexture(),
      transparent: true,
      opacity: 0.95,
      depthWrite: false
    })
  );
  base.rotation.x = -Math.PI / 2;
  rig.add(base);

  const rim = new THREE.Mesh(
    new THREE.RingGeometry(DISC_R * 0.994, DISC_R, 96),
    new THREE.MeshBasicMaterial({
      color: '#cfe0d2',
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.001;
  rig.add(rim);

  // 同心环（补一点实体线，避免贴图发灰）
  for (let i = 1; i <= 4; i += 1) {
    const r = (DISC_R / 4) * i;
    const pts = [];
    for (let a = 0; a <= 128; a += 1) {
      const ang = (a / 128) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(ang) * r, 0.004, Math.sin(ang) * r));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({
        color: '#cfe0d2',
        transparent: true,
        opacity: i === 4 ? 0.38 : 0.18
      })
    );
    rig.add(line);
  }

  // 十字准线
  [-1, 1].forEach((s) => {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-DISC_R, 0.003, 0),
      new THREE.Vector3(DISC_R, 0.003, 0)
    ]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#cfe0d2', transparent: true, opacity: 0.14 }));
    line.rotation.y = s > 0 ? 0 : Math.PI / 2;
    rig.add(line);
  });

  // 扫掠
  const sweep = new THREE.Mesh(
    new THREE.CircleGeometry(DISC_R, 96),
    new THREE.MeshBasicMaterial({
      map: sweepTexture(),
      transparent: true,
      opacity: 0.55,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    })
  );
  sweep.rotation.x = -Math.PI / 2;
  sweep.position.y = 0.008;
  rig.add(sweep);

  // 中心
  const hub = new THREE.Mesh(
    new THREE.CircleGeometry(0.05, 24),
    new THREE.MeshBasicMaterial({ color: '#f6f1e2', transparent: true, opacity: 0.9 })
  );
  hub.rotation.x = -Math.PI / 2;
  hub.position.y = 0.012;
  rig.add(hub);

  const hubGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture(),
      color: '#cfe0d2',
      transparent: true,
      opacity: 0.35,
      blending: THREE.NormalBlending,
      depthWrite: false
    })
  );
  hubGlow.scale.set(0.3, 0.3, 1);
  hubGlow.position.y = 0.05;
  rig.add(hubGlow);

  const markers = new Map();
  const markerRoot = new THREE.Group();
  rig.add(markerRoot);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-10, -10);
  let hovered = null;
  let selectedId = null;
  let nodesRef = [];

  function buildMarker(node) {
    const group = new THREE.Group();
    const angle = node.bearing !== undefined ? (node.bearing * Math.PI) / 180 : hashAngle(node.user_id);
    const radius = (node.distance !== undefined ? node.distance : hashRadius(node.user_id)) * DISC_R * 0.94;

    group.position.set(Math.sin(angle) * radius, 0.02, -Math.cos(angle) * radius);
    group.userData.node = node;
    group.userData.angle = angle;

    const size = 0.022 + node.score * 0.036;

    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(size, 20),
      new THREE.MeshBasicMaterial({ color: '#e8b878', transparent: true, opacity: 0.95 })
    );
    dot.rotation.x = -Math.PI / 2;
    dot.position.y = 0.01;
    group.add(dot);

    const hallo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: '#cfe0d2',
        transparent: true,
        opacity: 0.3 + node.score * 0.4,
        blending: THREE.NormalBlending,
        depthWrite: false
      })
    );
    hallo.scale.setScalar(0.24 + node.score * 0.36);
    hallo.position.y = 0.05;
    group.add(hallo);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(size * 2.1, size * 2.45, 32),
      new THREE.MeshBasicMaterial({
        color: '#cfe0d2',
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.009;
    group.add(ring);

    // 击球区：比视觉更大，便于点选
    const hit = new THREE.Mesh(
      new THREE.CircleGeometry(0.16, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.rotation.x = -Math.PI / 2;
    hit.position.y = 0.02;
    group.add(hit);

    group.userData.dot = dot;
    group.userData.ring = ring;
    group.userData.hallo = hallo;
    group.userData.hit = hit;
    group.userData.baseSize = size;

    hit.userData.id = node.user_id;
    return group;
  }

  function setNodes(nodes) {
    nodesRef = nodes || [];
    const ids = new Set(nodesRef.map((n) => n.user_id));

    markers.forEach((group, id) => {
      if (!ids.has(id)) {
        markerRoot.remove(group);
        disposeObject(group);
        markers.delete(id);
      }
    });

    nodesRef.forEach((node) => {
      const existing = markers.get(node.user_id);
      if (existing) {
        existing.userData.node = node;
        const s = existing.userData.baseSize;
        const target = 0.03 + node.score * 0.05;
        existing.userData.dot.scale.setScalar(target / s);
        existing.userData.ring.scale.setScalar(target / s);
        existing.userData.hallo.material.opacity = 0.35 + node.score * 0.35;
      } else {
        const group = buildMarker(node);
        markers.set(node.user_id, group);
        markerRoot.add(group);
      }
    });
  }

  function setSelected(id) {
    selectedId = id;
  }

  function resize() {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  function pick(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(
      [...markers.values()].map((g) => g.userData.hit),
      false
    );
    return hits.length ? hits[0].object.userData.id : null;
  }

  let moved = 0;
  let downAt = null;

  function onPointerMove(event) {
    const id = pick(event);
    hovered = id;
    renderer.domElement.style.cursor = id ? 'pointer' : 'crosshair';
  }

  function onPointerDown(event) {
    downAt = { x: event.clientX, y: event.clientY };
    moved = 0;
  }

  function onPointerUp(event) {
    if (!downAt) return;
    moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
    downAt = null;
    if (moved > 6) return;
    const id = pick(event);
    if (id) onSelect(id);
  }

  renderer.domElement.addEventListener('pointermove', onPointerMove, { passive: true });
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointerleave', () => {
    hovered = null;
    renderer.domElement.style.cursor = 'crosshair';
  });

  const clock = new THREE.Clock();
  const reduced = isReducedMotion();
  let raf = 0;
  let elapsed = 0;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;

    if (!reduced) {
      sweep.rotation.z -= dt * 1.15;
      const sweepAngle = ((-sweep.rotation.z % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

      markers.forEach((group, id) => {
        const node = group.userData.node;
        const angle = group.userData.angle;
        const isSelected = id === selectedId;
        const isHover = id === hovered;

        let delta = Math.abs(((angle - sweepAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        const boost = Math.exp(-delta * delta * 7);

        const targetRing = isSelected
          ? 0.9
          : isHover
            ? 0.75
            : 0.25 + boost * 0.55;
        group.userData.ring.material.opacity = targetRing;
        group.userData.ring.scale.setScalar(
          (isSelected ? 1.35 : 1) + boost * 0.16 + (isSelected ? Math.sin(elapsed * 3) * 0.05 : 0)
        );

        group.userData.hallo.material.opacity =
          (isSelected ? 0.85 : 0.3 + boost * 0.5) * (0.85 + Math.sin(elapsed * 2 + angle) * 0.15);

        group.userData.ring.material.color.set(isSelected ? '#f0d7a8' : '#cfe0d2');
        group.position.y = 0.02 + (isSelected ? Math.sin(elapsed * 2.4) * 0.006 : 0);
      });

      hubGlow.material.opacity = 0.45 + Math.sin(elapsed * 2.2) * 0.1;
      hub.rotation.z = elapsed * 0.6;
    }

    renderer.render(scene, camera);
  }

  frame();

  return {
    setNodes,
    setSelected,
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      disposeObject(scene);
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
