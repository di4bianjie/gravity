/**
 * 雷达节点的数据合同（contract）
 *
 * 字段依据《产品与接口技术基线 1.0》：
 *   user_id  稳定识别对象
 *   nickname 显示名
 *   score    0–1 的匹配分，前端只显示，不重算
 *   reason   共同兴趣解释
 *   method   计算方法标识
 *   last_seen 服务选用的最近观察时刻
 *   signal / rssi 信号来源与强度
 *
 * 约定：字段缺失、类型不符、分数越界、编号重复 —— 一律进入错误状态，
 * 不用「默认 0 分」把问题藏起来。
 */

export class ContractError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ContractError';
    this.kind = 'contract';
  }
}

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function pickString(node, key, label) {
  const value = node[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ContractError(`节点字段 ${key}（${label}）缺失或不是非空字符串`);
  }
  return value;
}

function pickNumber(node, key, label) {
  const value = node[key];
  if (!isFiniteNumber(value)) {
    throw new ContractError(`节点字段 ${key}（${label}）缺失或不是有效数字`);
  }
  return value;
}

/**
 * 校验单个节点。unknown 字段不抛错，但会被丢弃 —— 组件只消费已确认字段。
 */
export function readNode(raw, index = 0) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ContractError(`第 ${index + 1} 个节点不是对象`);
  }

  const score = pickNumber(raw, 'score', '匹配分');
  if (score < 0 || score > 1) {
    throw new ContractError(
      `第 ${index + 1} 个节点 score=${score} 超出 0–1，不能当作正常推荐显示`
    );
  }

  const node = {
    user_id: pickString(raw, 'user_id', '用户标识'),
    nickname: pickString(raw, 'nickname', '昵称'),
    score,
    reason: typeof raw.reason === 'string' ? raw.reason : '',
    method: typeof raw.method === 'string' ? raw.method : '未标注',
    last_seen: pickNumber(raw, 'last_seen', '最近在线时间'),
    signal: typeof raw.signal === 'string' ? raw.signal : '',
    rssi: isFiniteNumber(raw.rssi) ? raw.rssi : null
  };

  // 可选展示字段：仅在类型正确时保留
  if (Array.isArray(raw.tags)) {
    node.tags = raw.tags.filter((t) => typeof t === 'string').slice(0, 6);
  }
  if (typeof raw.department === 'string') node.department = raw.department;
  if (isFiniteNumber(raw.bearing)) node.bearing = ((raw.bearing % 360) + 360) % 360;
  if (isFiniteNumber(raw.distance)) {
    node.distance = Math.min(1, Math.max(0, raw.distance));
  }

  return node;
}

/**
 * 校验一次雷达响应。接受 { nodes: [] } 或直接的数组（两种常见包装）。
 */
export function readRadar(payload) {
  const list = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.nodes)
      ? payload.nodes
      : null;

  if (!list) {
    throw new ContractError('雷达响应中没有 nodes 数组');
  }

  const seen = new Set();
  const nodes = list.map((raw, i) => {
    const node = readNode(raw, i);
    if (seen.has(node.user_id)) {
      throw new ContractError(`节点 user_id 重复：${node.user_id}`);
    }
    seen.add(node.user_id);
    return node;
  });

  nodes.sort((a, b) => b.score - a.score);
  return nodes;
}

/** 时间统一转成毫秒（后端可能给秒或毫秒，由适配层声明） */
export function toMillis(value, unit = 'ms') {
  return unit === 's' ? value * 1000 : value;
}
