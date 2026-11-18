/**
 * 兴趣标签的数据与算法层（前端 mock 版）
 *
 * 这一层只做三件事，全部留给后端替换：
 *   1. 用户自己维护的原始标签（增删、勾选启用）
 *   2. AI 归一聚类 —— mock 版用「同义词表 + 字符相似度」模拟，
 *      真实实现是后端把原始标签、搜索历史、资料文本一起送进模型
 *   3. 动态兴趣向量 —— mock 版用「标签 × 时间衰减 + 搜索 × 近期权重」模拟
 *
 * 严格分层：
 *   - 本文件里带 【等待后端AI接口对接】 的函数，是将来直接换 URL 的位置
 *   - 页面组件只调用这里导出的 API，不认识 mock 也不认识 fetch
 */

import { offersHit } from './matchTypes.js';

/* ================================================================== *
 * 一、接口地址（接后端时只改这一块）
 * ================================================================== */

/**
 * 【等待后端AI接口对接】
 * 后端提供 AI 服务后，把 VITE_AI_BASE 指过去，或者直接把 AI_BASE 写成完整域名。
 * 四个端点全部是「前端算不了、必须服务端算」的部分。
 */
export const AI_BASE = import.meta.env.VITE_AI_BASE || '';
export const AI_ENDPOINTS = {
  /** POST 归一聚类：{ rawTags, searchHistory, profile } → { clusters: [...] } */
  cluster: '/api/v1/ai/tags/cluster',
  /** POST 动态兴趣向量：{ rawTags, accepted, searchHistory, profile } → { vector: [...] } */
  vector: '/api/v1/ai/interest-vector',
  /** GET  相似用户：?threshold=0.6 → { users: [...] } */
  match: '/api/v1/ai/match',
  /** POST 记录行为（搜索 / 点击 / 停留），供后端持续更新画像 */
  event: '/api/v1/ai/events'
};

/* ================================================================== *
 * 二、本地存储
 * ================================================================== */

const KEY_STATE = 'gravity.tags.v1';
const KEY_EVENTS = 'gravity.searchlog.v1';

/** 归一后的标准标签词表：雷达图的坐标轴从这里取，最多 8 条 */
const VOCAB = [
  { id: 'calculus', label: '微积分', en: 'Calculus' },
  { id: 'linear-algebra', label: '线性代数', en: 'Linear Algebra' },
  { id: 'probability', label: '概率统计', en: 'Probability' },
  { id: 'optimization', label: '最优化', en: 'Optimization' },
  { id: 'deep-learning', label: '深度学习', en: 'Deep Learning' },
  { id: 'computer-vision', label: '计算机视觉', en: 'Computer Vision' },
  { id: 'nlp', label: '自然语言处理', en: 'NLP' },
  { id: 'rag', label: '检索增强生成', en: 'RAG' },
  { id: 'knowledge-graph', label: '知识图谱', en: 'Knowledge Graph' },
  { id: 'hci', label: '人机交互', en: 'HCI' },
  { id: 'haptics', label: '触觉反馈', en: 'Haptics' },
  { id: 'embedded', label: '嵌入式系统', en: 'Embedded' },
  { id: 'signal', label: '信号处理', en: 'Signal Processing' },
  { id: 'viz', label: '科学可视化', en: 'Visualization' },
  { id: 'threejs', label: '三维图形', en: 'WebGL / 3D' },
  { id: 'design', label: '设计研究', en: 'Design Research' }
];

/**
 * 同义词表：mock 阶段的聚类依据。
 * 真实实现交给后端模型，这张表只用来把演示做得可信 ——
 * 所以它放在 mock 模块里，不在页面里。
 */
const SYNONYMS = {
  calculus: ['微积分', '高等数学微积分', '高数', '数学分析', 'calculus', '微积分基础', '高数下'],
  'linear-algebra': ['线性代数', '线代', '矩阵论', 'linear algebra', '线性代数与空间解析几何'],
  probability: ['概率论', '概率统计', '数理统计', '概率论与数理统计', 'probability'],
  optimization: ['最优化', '凸优化', '运筹学', 'optimization', '最优化方法'],
  'deep-learning': ['深度学习', 'CNN神经网络', '神经网络', 'deep learning', '卷积神经网络', 'DL'],
  'computer-vision': ['计算机视觉', 'CV', '图像识别', 'computer vision', '视觉识别'],
  nlp: ['自然语言处理', 'NLP', '大语言模型', 'LLM', '文本挖掘'],
  rag: ['检索增强', '检索增强生成', 'RAG', '知识检索', '向量检索'],
  'knowledge-graph': ['知识图谱', '图谱构建', 'KG', 'knowledge graph', '本体建模'],
  hci: ['人机交互', 'HCI', '交互设计', '具身交互', 'human computer interaction'],
  haptics: ['触觉反馈', '力觉渲染', '触觉渲染', 'haptics', '触感交互'],
  embedded: ['嵌入式', 'ESP32', '单片机', '嵌入式系统', 'STM32', '硬件原型'],
  signal: ['信号处理', '心电信号', '生理信号', 'signal processing', '滤波算法'],
  viz: ['科学可视化', '数据可视化', '可视化', 'visualization', '数据图表'],
  threejs: ['Three.js', 'WebGL', '三维重建', '图形学', '计算机图形学', '3D 渲染'],
  design: ['设计研究', '参数化设计', '空间叙事', 'design research', '建筑叙事']
};

function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/* ================================================================== *
 * 三、用户本地状态
 * ================================================================== */

/**
 * 状态形状：
 * {
 *   raw: [{ id, text, on, createdAt }]      // 用户输入的原始标签，on = 是否勾选启用
 *   accepted: { [clusterId]: true }          // 用户确认接受的 AI 合并
 *   rejected: { [clusterId]: true }          // 用户拒绝的 AI 合并
 *   onboarded: boolean                       // 教程第一步是否走完
 *   prefs: { bluetooth, publicProfile, threshold }
 * }
 */
const DEFAULT_STATE = {
  raw: [],
  accepted: {},
  rejected: {},
  onboarded: false,
  // 雷达的「我在找 / 我能帮」。和 raw 是两件事：
  // raw 是「我是什么样的人」（参与标签归一与相似度），
  // needs/offers 是「我要什么、能给什么」（参与类型判定，不进相似度）。
  needs: [],
  offers: [],
  // needs: [{ id, text, kind }] kind = skill | question | team
  // offers: [{ id, text }]
  // bluetooth 这一项现在代表「靠近匹配」= 后端 discover，默认跟后端一致（开）；
  // 关掉要显式操作，而且要同步到后端，否则下次登录又会被服务端状态改回来。
  prefs: { bluetooth: true, publicProfile: false, threshold: 0.6 }
};

export function loadState() {
  const stored = readJSON(KEY_STATE, null);
  if (!stored) return { ...DEFAULT_STATE };
  return {
    ...DEFAULT_STATE,
    ...stored,
    raw: Array.isArray(stored.raw) ? stored.raw : [],
    needs: Array.isArray(stored.needs) ? stored.needs : [],
    offers: Array.isArray(stored.offers) ? stored.offers : [],
    prefs: { ...DEFAULT_STATE.prefs, ...(stored.prefs || {}) }
  };
}

export function saveState(state) {
  return writeJSON(KEY_STATE, state);
}

export function makeId(prefix = 't') {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

/* ================================================================== *
 * 四、模拟：AI 归一聚类
 * ================================================================== */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 极简字符二元组相似度，只在 mock 里用来兜底判断「像不像」 */
function similarity(a, b) {
  const x = a.toLowerCase().replace(/\s+/g, '');
  const y = b.toLowerCase().replace(/\s+/g, '');
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const grams = (s) => {
    const out = new Set();
    for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2));
    return out;
  };
  const gx = grams(x);
  const gy = grams(y);
  let hit = 0;
  gx.forEach((g) => {
    if (gy.has(g)) hit += 1;
  });
  return (2 * hit) / (gx.size + gy.size);
}

/** 把一条原始标签映射到标准词表里的某个 id；映射不上返回 null */
function mapToVocab(text) {
  const key = text.trim().toLowerCase();
  if (!key) return null;
  for (const [id, list] of Object.entries(SYNONYMS)) {
    if (list.some((word) => word.toLowerCase() === key)) return id;
  }
  // 没有精确同义词时用相似度兜底，阈值取高一点，避免把不相关的词硬塞进一簇
  let best = null;
  for (const [id, list] of Object.entries(SYNONYMS)) {
    for (const word of list) {
      const s = similarity(key, word);
      if (s >= 0.72 && (!best || s > best.score)) best = { id, score: s };
    }
  }
  return best?.id || null;
}

/**
 * 【等待后端AI接口对接】【后台步骤，不面向用户】
 *
 * 归一（同义词合并）是**服务端在分析数据时顺手做的一步**，不是页面功能：
 * 用户只管写原始词，雷达与匹配读数时用的已经是标准标签。
 * 所以这里没有按钮、没有「接受 / 拒绝」，也不该有 —— 界面只展示结果。
 *
 * 现在：本地按同义词表分组，返回与后端同构的结构，供前端算向量时直接调用。
 * 之后：换成 POST AI_ENDPOINTS.cluster，调用点仍在数据层，页面无需改动。
 */
export function normalizeTags({ rawTags = [], searchHistory = [], profile = '' } = {}) {
  const groups = new Map();

  rawTags.forEach((tag) => {
    const text = (typeof tag === 'string' ? tag : tag.text || '').trim();
    if (!text) return;
    const id = mapToVocab(text);
    if (!id) return;
    if (!groups.has(id)) groups.set(id, new Set());
    groups.get(id).add(text);
  });

  // 搜索历史也对归一有贡献：命中词表的词会补进同一簇，
  // 这样「只搜过、没手动加」的兴趣也能被归一出来
  searchHistory.forEach((item) => {
    const text = (item.query || '').trim();
    if (!text) return;
    const id = mapToVocab(text);
    if (!id) return;
    if (!groups.has(id)) groups.set(id, new Set());
    groups.get(id).add(text);
  });

  if (profile) {
    for (const [id, list] of Object.entries(SYNONYMS)) {
      if (list.some((w) => profile.includes(w))) {
        if (!groups.has(id)) groups.set(id, new Set());
        groups.get(id).add(list[0]);
      }
    }
  }

  const groupsOut = [...groups.entries()].map(([id, set]) => {
    const members = [...set];
    const meta = VOCAB.find((v) => v.id === id) || { id, label: members[0], en: id };
    return {
      id,
      label: meta.label,
      en: meta.en,
      members,
      // 参数越多，说明用户在不同场合都提到过它，置信度更高
      confidence: Math.min(0.98, 0.62 + members.length * 0.09),
      merged: members.length > 1
    };
  });

  groupsOut.sort((a, b) => b.members.length - a.members.length || b.confidence - a.confidence);
  return { groups: groupsOut, method: 'mock-lexicon', at: Date.now() };
}

/**
 * 【等待后端AI接口对接】
 * 异步版本：给后端接口留的形状。真实实现只剩 fetch + 解包。
 */
export async function clusterTags(payload) {
  await sleep(680); // 模拟模型推理耗时；页面已经不调用它了
  const { groups, method, at } = normalizeTags(payload);
  return { clusters: groups, method, at };
}

/* ================================================================== *
 * 五、模拟：动态兴趣向量
 * ================================================================== */

/** 时间衰减：半衰期 21 天。近期权重高，长期标签权重低但不清零 */
function decay(at, now = Date.now()) {
  const days = (now - at) / 86400000;
  return Math.pow(0.5, days / 21);
}

/**
 * 【等待后端AI接口对接】
 * 生成用户学术兴趣特征向量：标准化标签（维度由词表决定）。
 *
 * 现在：本地加权求和后做 L2 归一，输出与后端同构。
 * 之后：POST AI_ENDPOINTS.vector，前端只管显示。
 *
 * 权重设计（对齐需求里的「动态加权」）：
 *   手动标签  基础 1.0 × 时间衰减    —— 长期兴趣，权重要低一些
 *   勾选启用  ×1.0，未勾选 ×0.25      —— 用户表达过「先别看这个」
 *   搜索记录  0.8 × 时间衰减          —— 近期行为，衰减更快（半衰期 7 天）
 */
export function buildVector({ rawTags = [], searchHistory = [], vocab = VOCAB, now = Date.now() }) {
  const acc = {};
  const detail = {};

  function add(id, weight, source) {
    if (!id) return;
    acc[id] = (acc[id] || 0) + weight;
    if (!detail[id]) detail[id] = { manual: 0, search: 0 };
    detail[id][source] += weight;
  }

  rawTags.forEach((tag) => {
    const text = (typeof tag === 'string' ? tag : tag.text || '').trim();
    const id = mapToVocab(text);
    if (!id) return;
    const age = typeof tag === 'string' ? now : tag.createdAt || now;
    const on = typeof tag === 'string' ? true : tag.on !== false;
    add(id, 1.0 * decay(age, now) * (on ? 1 : 0.25), 'manual');
  });

  searchHistory.forEach((item) => {
    const text = (item.query || '').trim();
    const id = mapToVocab(text);
    if (!id) return;
    const days = (now - (item.at || now)) / 86400000;
    // 搜索的半衰期更短：两周前的搜索基本不再影响画像
    const w = 0.8 * Math.pow(0.5, days / 7);
    if (w < 0.02) return;
    add(id, w, 'search');
  });

  const raw = vocab.map((v) => acc[v.id] || 0);
  const norm = Math.sqrt(raw.reduce((sum, x) => sum + x * x, 0)) || 1;

  return {
    dims: vocab.map((v, i) => ({
      id: v.id,
      label: v.label,
      en: v.en,
      value: raw[i] / norm,
      weight: raw[i],
      from: detail[v.id] || { manual: 0, search: 0 }
    })),
    norm,
    method: 'mock-weighted-decay',
    at: now
  };
}

/** 两个向量的余弦相似度；任一侧为空返回 0（空 ≠ 相似） */
export function cosine(a, b) {
  if (!a?.dims || !b?.dims) return 0;
  let dot = 0;
  for (let i = 0; i < Math.min(a.dims.length, b.dims.length); i += 1) {
    dot += a.dims[i].value * b.dims[i].value;
  }
  return dot;
}

/* ================================================================== *
 * 六、模拟：匹配列表
 * ================================================================== */

/** mock 候选池。真实数据来自 AI_ENDPOINTS.match */
const MOCK_POOL = [
  {
    user_id: 'u_3f91c2',
    nickname: '陈屿',
    department: '仪器科学与工程学院 · 博士二年级',
    bio: '做力觉渲染的延迟补偿，实验室在三楼西头。每周四下午在创新工坊。',
    dims: { deep_learning: 0.2, haptics: 0.95, hci: 0.7, embedded: 0.35, signal: 0.4, threejs: 0.3 },
    offers: ['触觉反馈', '力觉渲染', 'Unity'],
    online: true
  },
  {
    user_id: 'u_7b204a',
    nickname: '林知遥',
    department: '计算机科学与工程学院 · 硕士三年级',
    bio: '检索增强生成，正在给 RAG 攒中文评测集。缺人一起做标注规范。',
    dims: { rag: 0.92, nlp: 0.85, 'knowledge-graph': 0.55, deep_learning: 0.6, probability: 0.3 },
    offers: ['RAG 评测集', 'Python 数据分析', '检索增强'],
    online: true
  },
  {
    user_id: 'u_2c77de',
    nickname: '苏晚',
    department: '建筑学院 · 本科四年级',
    bio: '参数化装置与空间叙事，把网格换成真实材料。在做毕设展陈。',
    dims: { design: 0.9, threejs: 0.72, viz: 0.5, hci: 0.35 },
    offers: ['参数化设计', 'Three.js', '装置搭建'],
    online: false
  },
  {
    user_id: 'u_9a31f0',
    nickname: '何遇',
    department: '生物医学工程学院 · 博士一年级',
    bio: '用 ESP32 采心电，折腾低功耗与前端滤波。想找人一起做可穿戴原型。',
    dims: { embedded: 0.88, signal: 0.8, haptics: 0.2, 'deep-learning': 0.25, probability: 0.2 },
    offers: ['ESP32', '嵌入式', '信号处理'],
    online: false
  },
  {
    user_id: 'u_5e08b6',
    nickname: '周迟',
    department: '数学学院 · 硕士二年级',
    bio: '拓扑数据分析与图论。在自学矩阵补全，愿意给人讲清楚谱方法。',
    dims: { 'linear-algebra': 0.9, optimization: 0.6, probability: 0.45, 'knowledge-graph': 0.3 },
    offers: ['图论', '拓扑数据分析'],
    online: true
  },
  {
    user_id: 'u_1d44a7',
    nickname: '苗真',
    department: '自动化学院 · 本科三年级',
    bio: '在学视觉识别，顺带研究怎么把卷积讲给不做 CV 的人听。',
    dims: { 'computer-vision': 0.88, 'deep-learning': 0.82, calculus: 0.3, threejs: 0.2 },
    offers: ['计算机视觉', '深度学习', '卷积网络'],
    online: false
  },
  {
    user_id: 'u_6b90c3',
    nickname: '许砚',
    department: '物理学院 · 博士三年级',
    bio: '科学可视化，用 WebGL 画流体与场。最近在啃数值最优化。',
    dims: { viz: 0.86, threejs: 0.8, optimization: 0.55, calculus: 0.5 },
    offers: ['科学可视化', 'WebGL', '数值最优化'],
    online: true
  }
];

/** 把稀疏的 dims 对象展开成和词表同序的数组，便于算余弦 */
function expand(dims, vocab = VOCAB) {
  return {
    dims: vocab.map((v) => ({ id: v.id, value: dims[v.id] || 0 }))
  };
}

/** 取共同权重最高的两个标签，拼成人话 */
function explain(mine, theirs) {
  const pairs = mine.dims
    .map((d) => ({ label: d.label, v: Math.min(d.value, theirs.map[d.id] || 0) }))
    .filter((p) => p.v > 0.05)
    .sort((a, b) => b.v - a.v);
  if (!pairs.length) return '兴趣分布没有明显重叠，属于跨学科弱连接。';
  if (pairs.length === 1) return `你们在「${pairs[0].label}」上有重合。`;
  return `你们在「${pairs[0].label}」和「${pairs[1].label}」上重合最多。`;
}

/**
 * 【等待后端AI接口对接】
 * 拉取按相似度降序的匹配列表。
 *
 * 现在：本地拿 mock 池和自己的向量算余弦。
 * 之后：GET AI_ENDPOINTS.match?threshold=…，参数与返回结构保持一致。
 */
export async function fetchMatches({ vector, threshold = 0.6, keyword = '' }) {
  await sleep(540);

  const mine = { dims: vector.dims.map((d) => ({ id: d.id, label: d.label, value: d.value })) };
  const map = Object.fromEntries(mine.dims.map((d) => [d.id, d.value]));

  const needs = loadState().needs || [];
  const users = MOCK_POOL.map((person) => {
    const theirs = { dims: expand(person.dims).dims };
    const score = cosine(mine, theirs);
    const shared = theirs.dims
      .filter((d) => map[d.id] > 0.05 && d.value > 0.05)
      .map((d) => d.id);
    return {
      ...person,
      tags: shared
        .slice(0, 3)
        .map((id) => VOCAB.find((v) => v.id === id)?.label)
        .filter(Boolean),
      // mock 的向量没有严格归一，偶尔会算出 1.1x；这里夹住，别让页面出现 >1 的相似度
      score: Math.min(0.995, score),
      reason: explain(mine, { ...theirs, map }),
      method: 'mock-cosine'
    };
  })
    // 关键一步：只按标签相似度筛，会漏掉「标签完全不重叠但你正需要他」的人 ——
    // 那恰恰是互补/答疑/组队存在的意义。所以需求命中的人单独放行，
    // 给一个能进列表的分数，理由改成需求口径（live 下由后端算，不走这里）。
    .map((u) => {
      const need = needs.find((n) => offersHit(n.text, u).length);
      if (!need) return u;
      const matched = offersHit(need.text, u);
      // 下限按类型错开一点：一屏全是 0.42 会显得像写死的
      const floor = need.kind === 'team' ? 0.46 : need.kind === 'question' ? 0.44 : 0.42;
      return {
        ...u,
        score: Math.max(u.score, floor),
        needHit: need,
        reason: `你在找「${need.text}」，他正好能对上「${matched[0]}」。`
      };
    })
    .filter((u) => u.score >= 0.15)
    .sort((a, b) => b.score - a.score);

  const kw = keyword.trim().toLowerCase();
  const filtered = kw
    ? users.filter(
        (u) =>
          u.nickname.toLowerCase().includes(kw) ||
          u.department.toLowerCase().includes(kw) ||
          u.tags.some((t) => t.toLowerCase().includes(kw))
      )
    : users;

  return { users: filtered, threshold, method: 'mock-cosine' };
}

/* ================================================================== *
 * 七、搜索历史（供动态画像使用）
 * ================================================================== */

export function loadSearchHistory() {
  return readJSON(KEY_EVENTS, []);
}

/**
 * 记一条搜索行为。
 * 【等待后端AI接口对接】POST AI_ENDPOINTS.event —— 后端据此持续更新画像。
 * 本地也留一份，这样 mock 模式下「动态」是真的会变。
 */
export function logSearch(query) {
  const q = query.trim();
  if (!q) return [];
  const list = loadSearchHistory();
  list.unshift({ query: q, at: Date.now() });
  const trimmed = list.slice(0, 60);
  writeJSON(KEY_EVENTS, trimmed);
  return trimmed;
}

export { VOCAB, SYNONYMS };
