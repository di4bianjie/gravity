export function relTime(ms) {
  if (!ms || Number.isNaN(ms)) return '未知';
  const diff = Math.max(0, Date.now() - ms);
  const s = Math.round(diff / 1000);
  if (s < 5) return '刚刚';
  if (s < 60) return `${s} 秒前`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

export function clockText(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function scoreText(score) {
  // 只做四位小数展示，原始值不改写成百分比
  return Number(score).toFixed(4);
}

export function clampLabel(x, y, width) {
  const pad = 90;
  return {
    x: Math.min(Math.max(x, pad), Math.max(pad, width - pad)),
    y: Math.max(y, 56)
  };
}
