/**
 * 雷达的四种匹配类型
 *
 * 背景：原来的雷达只会算「标签重叠度」，所以只能回答「我们是不是同好」。
 * 但「一个在做机器人的人需要计算机视觉」这种机会，标签重叠度是看不出来的 ——
 * 两边标签可能一个都不重合，价值反而更大。
 *
 * 于是把「匹配理由」显式分成四类，页面按类型给不同的措辞与下一步建议：
 *
 *   same        相同兴趣   标签重叠，聊得来
 *   complement  技能互补   你在找的，正好是他能提供的
 *   question    问题对口   你卡住的问题，他踩过坑
 *   team        可以组队   你的项目缺的角色，他能补
 *
 * 谁来判定：**后端**。前端只负责展示 `node.match_type`。
 * 拿不到该字段时（例如当前 v0.3.0）一律按 same 显示，绝不从 reason 里猜 ——
 * 猜错比不显示更糟，答辩时会被问「你怎么知道他是互补」。
 *
 * mock 模式是例外：那里本来就是本地造的演示数据，由 classifyLocally 按
 * 「我在找 / 我能帮」现算，用来演示这套分类长什么样。
 */

export const MATCH_TYPES = {
  same: {
    id: 'same',
    badge: '同好',
    title: '相同兴趣',
    why: '你们的标签有重叠，读的东西大概率有交集。',
    action: '聊聊各自最近在读的那篇，比泛泛加好友有用。'
  },
  complement: {
    id: 'complement',
    badge: '互补',
    title: '技能互补',
    why: '你正在找的能力，正好是他擅长或正在做的。',
    action: '带上具体问题去问，先说清你已经试过什么。'
  },
  question: {
    id: 'question',
    badge: '答疑',
    title: '问题对口',
    why: '你卡住的那个问题，他有过相近的实践。',
    action: '把报错、环境、试过的方案一次说清，别让他猜。'
  },
  team: {
    id: 'team',
    badge: '组队',
    title: '可以组队',
    why: '你的项目缺的角色，他正好能补上。',
    action: '先谈分工与投入时间，再谈要不要一起做。'
  }
};

export const TYPE_ORDER = ['same', 'complement', 'question', 'team'];

export function typeMeta(id) {
  return MATCH_TYPES[id] || MATCH_TYPES.same;
}

/** 节点该按哪一类展示：只认后端给的字段，没有就是同好 */
export function typeOf(node) {
  const id = node?.match_type;
  return MATCH_TYPES[id] ? id : 'same';
}

/* ------------------------------------------------------------------ *
 * 以下只在 mock 里用：本地模拟后端的判定
 * ------------------------------------------------------------------ */

/** 两个短文本算不算「说的是同一件事」：互相包含，或二元组相似度过半 */
function alike(a, b) {
  const x = String(a || '').toLowerCase().trim();
  const y = String(b || '').toLowerCase().trim();
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.length >= 2 && y.includes(x)) return true;
  if (y.length >= 2 && x.includes(y)) return true;
  const grams = (s) => {
    const set = new Set();
    for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
    return set;
  };
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  gx.forEach((g) => {
    if (gy.has(g)) hit += 1;
  });
  return gx.size && gy.size ? (2 * hit) / (gx.size + gy.size) >= 0.5 : false;
}

/** 需求命中对方哪几项（标签 + 能帮的事）。mock 的匹配池也用它，所以导出。 */
export function offersHit(needText, peer) {
  const pool = [...(peer.offers || []), ...(peer.tags || [])];
  return pool.filter((item) => alike(needText, item));
}

/**
 * 本地判定：我的每条需求去找对方的「能帮 + 标签」
 *
 * 一条需求都没写时返回 null，页面就退回按标签重叠显示同好 ——
 * 也就是说「不填也能用，填了更准」，不强迫用户先填表。
 */
export function classifyLocally(me, peer) {
  const needs = Array.isArray(me?.needs) ? me.needs : [];
  if (!needs.length) return null;

  let best = null;
  for (const need of needs) {
    const text = typeof need === 'string' ? need : need.text;
    const kind = typeof need === 'string' ? 'skill' : need.kind || 'skill';
    const matched = offersHit(text, peer);
    if (!matched.length) continue;
    // 组队 > 问题 > 技能：越具体的合作意图越该排在前面
    const weight = kind === 'team' ? 3 : kind === 'question' ? 2 : 1;
    if (!best || weight > best.weight) {
      best = {
        weight,
        type: kind === 'team' ? 'team' : kind === 'question' ? 'question' : 'complement',
        need: text,
        matched
      };
    }
  }
  return best;
}
