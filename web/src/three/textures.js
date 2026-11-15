/**
 * 程序化贴图：不依赖任何外部图片资源，全部用 canvas 现画。
 * 这样 D 的正式 Blender 资源到位前，房间也能有真实的材料感与光影。
 */

import * as THREE from 'three';

function canvas(size, w = size, h = size) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return { el, ctx: el.getContext('2d') };
}

function finish(el, { repeat = [1, 1], srgb = true, aniso = 4 } = {}) {
  const tex = new THREE.CanvasTexture(el);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = aniso;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 木纹：竖向纹理，带年轮与结疤 */
export function woodTexture({
  base = '#6a4a30',
  dark = '#503522',
  light = '#8a6239',
  repeat = [3, 2.4]
} = {}) {
  const { el, ctx } = canvas(512);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 512);

  // 年轮
  for (let i = 0; i < 150; i += 1) {
    const x = Math.random() * 512;
    const w = 0.5 + Math.random() * 2.4;
    const alpha = 0.03 + Math.random() * 0.1;
    ctx.strokeStyle = Math.random() > 0.5 ? dark : light;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    let cx = x;
    for (let y = 0; y <= 512; y += 22) {
      cx += (Math.random() - 0.5) * 3.2;
      ctx.lineTo(cx, y);
    }
    ctx.stroke();
  }

  // 结疤
  for (let i = 0; i < 4; i += 1) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 6 + Math.random() * 14;
    const grd = ctx.createRadialGradient(x, y, 1, x, y, r);
    grd.addColorStop(0, 'rgba(48,30,18,0.55)');
    grd.addColorStop(0.6, 'rgba(70,45,26,0.25)');
    grd.addColorStop(1, 'rgba(70,45,26,0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 0.55, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 0.06;
  for (let i = 0; i < 900; i += 1) {
    ctx.fillStyle = Math.random() > 0.5 ? '#000' : '#fff';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1, 1);
  }
  ctx.globalAlpha = 1;

  return finish(el, { repeat });
}

/** 墙面：极低对比的石灰/涂料颗粒 */
export function plasterTexture({ repeat = [2, 1] } = {}) {
  const { el, ctx } = canvas(256);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 2600; i += 1) {
    const v = 210 + Math.random() * 45;
    ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
    const r = 0.6 + Math.random() * 2.2;
    ctx.beginPath();
    ctx.arc(Math.random() * 256, Math.random() * 256, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 30; i += 1) {
    ctx.strokeStyle = '#7a6a55';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    const x = Math.random() * 256;
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 20, 90, x - 20, 170, x + 6, 256);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  return finish(el, { repeat });
}

/** 地毯：同心环 + 磨损 */
export function rugTexture() {
  const { el, ctx } = canvas(512);
  const grd = ctx.createRadialGradient(256, 256, 10, 256, 256, 256);
  grd.addColorStop(0, '#3a1f19');
  grd.addColorStop(0.62, '#2c1712');
  grd.addColorStop(1, '#1d0f0c');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 512);

  // 同心织纹：只用琥珀与暗褐两色，间隔宽一点，远看是层次近看是质地
  for (let i = 1; i < 8; i += 1) {
    ctx.strokeStyle = i % 2 ? 'rgba(224,160,84,0.26)' : 'rgba(126,74,54,0.4)';
    ctx.lineWidth = i % 3 === 0 ? 3.2 : 1.2;
    ctx.beginPath();
    ctx.arc(256, 256, 34 * i, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 边缘一圈渐深的收边
  const edge = ctx.createRadialGradient(256, 256, 190, 256, 256, 256);
  edge.addColorStop(0, 'rgba(12,8,6,0)');
  edge.addColorStop(1, 'rgba(12,8,6,0.46)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 512, 512);

  // 绒毛噪点：一点暖白与暗褐，别发灰
  ctx.globalAlpha = 0.28;
  for (let i = 0; i < 2600; i += 1) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(244,214,178,0.16)' : 'rgba(96,54,40,0.34)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  ctx.globalAlpha = 1;

  return finish(el);
}

/** 显示器画面：深海军蓝底 + 蓝色索引条目 */
export function screenTexture() {
  const { el, ctx } = canvas(0, 1024, 640);
  ctx.fillStyle = '#0c1512';
  ctx.fillRect(0, 0, 1024, 640);

  // 顶部标题条
  ctx.fillStyle = 'rgba(160,214,186,0.10)';
  ctx.fillRect(0, 0, 1024, 46);
  ctx.fillStyle = '#9ddcbb';
  ctx.font = '500 18px "SFMono-Regular", Consolas, monospace';
  ctx.fillText('GRAVITY / 检索台', 28, 30);
  ctx.fillStyle = 'rgba(196,214,200,0.45)';
  ctx.font = '14px "SFMono-Regular", Consolas, monospace';
  ctx.fillText('semantic.index  ·  41,208 条', 720, 30);

  // 左侧目录
  ctx.strokeStyle = 'rgba(160,214,186,0.2)';
  ctx.beginPath();
  ctx.moveTo(300, 60);
  ctx.lineTo(300, 610);
  ctx.stroke();

  const rows = [
    ['01', '触觉反馈 / 延迟补偿', '0.9312'],
    ['02', '检索增强 / 评测集', '0.8871'],
    ['03', '参数化 / 三维重建', '0.8124'],
    ['04', '信号处理 / ESP32', '0.7563'],
    ['05', '拓扑数据分析', '0.4218']
  ];
  rows.forEach((row, i) => {
    const y = 110 + i * 74;
    ctx.fillStyle = 'rgba(160,214,186,0.6)';
    ctx.font = '13px "SFMono-Regular", Consolas, monospace';
    ctx.fillText(row[0], 30, y);
    ctx.fillStyle = 'rgba(238,240,226,0.92)';
    ctx.font = '17px "SFMono-Regular", Consolas, monospace';
    ctx.fillText(row[1], 66, y);
    ctx.fillStyle = 'rgba(232,184,120,0.92)';
    ctx.fillText(row[2], 214, y);
    ctx.fillStyle = 'rgba(160,214,186,0.14)';
    ctx.fillRect(30, y + 18, 460, 1);
  });

  // 右侧「回答」区
  ctx.fillStyle = 'rgba(214,226,206,0.78)';
  ctx.font = '16px "SFMono-Regular", Consolas, monospace';
  const lines = [
    '把问题改写成一句可以被反驳的',
    '陈述，再去找愿意反驳它的人。',
    '',
    '> 建议先读 2024 年后的 5 篇',
    '  高引工作，及其共同引用的',
    '  那篇早期文献。',
    '',
    '> 校内可对话：陈屿 / 林知遥',
    '  周迟'
  ];
  lines.forEach((line, i) => {
    ctx.fillStyle = line.startsWith('>')
      ? 'rgba(232,184,120,0.92)'
      : 'rgba(206,220,204,0.7)';
    ctx.fillText(line, 330, 120 + i * 44);
  });

  // 扫描线
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = '#a8d8bc';
  for (let y = 0; y < 640; y += 4) ctx.fillRect(0, y, 1024, 1);
  ctx.globalAlpha = 1;

  return finish(el);
}

/** 径向光斑：用于灯晕、地面光池、尘埃 */
export function glowTexture() {
  const { el, ctx } = canvas(256);
  const grd = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 256, 256);
  return finish(el, { srgb: false });
}

/** 光束：上亮下透明，用加法混合模拟窗光 */
export function shaftTexture() {
  const { el, ctx } = canvas(0, 128, 512);
  const grd = ctx.createLinearGradient(0, 0, 0, 512);
  grd.addColorStop(0, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 128, 512);
  return finish(el, { srgb: false });
}

/** 雷达扫掠扇区：锥形渐变做角度拖尾，再用径向渐变裁掉盘心与边缘 */
export function sweepTexture() {
  const { el, ctx } = canvas(256);
  ctx.translate(128, 128);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 128, -0.95, 0);
  ctx.closePath();
  ctx.clip();

  if (typeof ctx.createConicGradient === 'function') {
    const cone = ctx.createConicGradient(-0.95, 0, 0);
    cone.addColorStop(0, 'rgba(207,224,210,0)');
    cone.addColorStop(0.06, 'rgba(207,224,210,0.05)');
    cone.addColorStop(0.12, 'rgba(207,224,210,0.13)');
    cone.addColorStop(0.15, 'rgba(207,224,210,0.3)');
    cone.addColorStop(0.24, 'rgba(207,224,210,0)');
    ctx.fillStyle = cone;
  } else {
    const rad = ctx.createRadialGradient(0, 0, 20, 0, 0, 128);
    rad.addColorStop(0, 'rgba(207,224,210,0)');
    rad.addColorStop(0.7, 'rgba(207,224,210,0.18)');
    rad.addColorStop(1, 'rgba(207,224,210,0)');
    ctx.fillStyle = rad;
  }
  ctx.fillRect(-128, -128, 256, 256);

  // 径向遮罩：盘心留空，外缘只做最后一格淡出（否则扇区会在内圈就被切断）
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(0, 0, 18, 0, 0, 128);
  mask.addColorStop(0, 'rgba(0,0,0,0)');
  mask.addColorStop(0.16, 'rgba(0,0,0,0.5)');
  mask.addColorStop(0.9, 'rgba(0,0,0,0.85)');
  mask.addColorStop(1, 'rgba(0,0,0,0.6)');
  ctx.fillStyle = mask;
  ctx.fillRect(-128, -128, 256, 256);
  ctx.globalCompositeOperation = 'source-over';

  return finish(el, { srgb: false });
}

/** 雷达底盘：同心刻度环（透明底 + 高对比线，加法混合下才看得清） */
export function radarDiscTexture() {
  const { el, ctx } = canvas(1024);
  ctx.clearRect(0, 0, 1024, 1024);

  const cx = 512;
  const cy = 512;
  const R = 466;

  // 极淡的盘面底光：只压住背景，不能盖住刻度
  const fillGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
  fillGrad.addColorStop(0, 'rgba(16,30,26,0.94)');
  fillGrad.addColorStop(0.7, 'rgba(22,38,32,0.9)');
  fillGrad.addColorStop(1, 'rgba(30,48,40,0.55)');
  ctx.fillStyle = fillGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();

  // 同心环
  for (let i = 1; i <= 4; i += 1) {
    ctx.strokeStyle = `rgba(207,224,210,${i === 4 ? 0.68 : 0.24 + i * 0.07})`;
    ctx.lineWidth = i === 4 ? 3 : 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, (R / 4) * i, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 十字
  ctx.strokeStyle = 'rgba(207,224,210,0.26)';
  ctx.lineWidth = 1.4;
  [0, 1].forEach((k) => {
    ctx.beginPath();
    ctx.moveTo(cx - R, cy - R * (k ? 1 : 0));
    ctx.lineTo(cx + R, cy - R * (k ? 1 : 0));
    ctx.stroke();
  });
  [0, 1].forEach((k) => {
    ctx.beginPath();
    ctx.moveTo(cx - R * (k ? 1 : 0), cy - R);
    ctx.lineTo(cx - R * (k ? 1 : 0), cy + R);
    ctx.stroke();
  });

  // 外圈刻度
  for (let a = 0; a < 360; a += 5) {
    const rad = (a * Math.PI) / 180;
    const long = a % 30 === 0;
    ctx.strokeStyle = `rgba(207,224,210,${long ? 0.7 : 0.34})`;
    ctx.lineWidth = long ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * (R - (long ? 34 : 18)), cy + Math.sin(rad) * (R - (long ? 34 : 18)));
    ctx.lineTo(cx + Math.cos(rad) * R, cy + Math.sin(rad) * R);
    ctx.stroke();
  }

  return finish(el);
}

/** 纸张：极浅的纹理，用于桌面稿纸 */
export function paperTexture() {
  const { el, ctx } = canvas(128);
  ctx.fillStyle = '#e8ddc7';
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalAlpha = 0.12;
  for (let i = 0; i < 900; i += 1) {
    ctx.fillStyle = Math.random() > 0.5 ? '#b8a888' : '#fffaf0';
    ctx.fillRect(Math.random() * 128, Math.random() * 128, 1, 1);
  }
  ctx.globalAlpha = 1;
  return finish(el);
}
