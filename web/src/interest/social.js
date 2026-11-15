/**
 * 社交数据层：好友搜索、好友申请、好友列表、一对一私聊
 *
 * 与 tags.js 同一套分层规则：
 *   - 带 【等待后端接口对接】 的地方，是将来换 URL 的位置
 *   - 页面只调这里的函数，不直接碰 localStorage，也不认识 fetch
 *
 * 现在的消息只存在本机，刷新还在，但没有实时推送 —— 界面上会写明。
 */

import { makeId } from './tags.js';
import { listLocalUsers, maskEmail, maskPhone } from '../auth/auth.js';

/* ================================================================== *
 * 一、接口地址
 * ================================================================== */

/** 【等待后端接口对接】好友与私聊 */
export const SOCIAL_BASE = import.meta.env.VITE_SOCIAL_BASE || '';
export const SOCIAL_ENDPOINTS = {
  friends: '/api/v1/friends',
  /** DELETE 移除好友 */
  friend: (userId) => `/api/v1/friends/${userId}`,
  requests: '/api/v1/friends/requests',
  /** POST 发送申请 / PATCH 处理申请 */
  request: (id) => `/api/v1/friends/requests/${id}`,
  /** GET 消息列表 / POST 发消息 */
  messages: (userId) => `/api/v1/chat/${userId}/messages`,
  /**
   * GET /api/v1/users/search?q=&by=username|email|phone|nickname
   * 后端按 q 模糊匹配用户名 / 邮箱 / 手机号，返回脱敏后的联系方式。
   * 手机号与邮箱不允许整条回传给前端，只回 mask 后的字符串。
   */
  search: '/api/v1/users/search'
};

const KEY_SOCIAL = 'gravity.social.v1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================================================================== *
 * 二、用户目录（mock）
 * ================================================================== */

/**
 * 可被搜到的人。userId 与雷达里的 mock 池一致，
 * 这样从搜索加的好友和从雷达发申请的好友是同一个人。
 *
 * 真实实现由后端用户表提供；这里的邮箱 / 手机号只用于演示匹配，
 * 回给页面前一律脱敏。
 */
const DIRECTORY = [
  {
    userId: 'u_3f91c2',
    username: 'chenyu',
    nickname: '陈屿',
    department: '仪器科学与工程学院 · 博士二年级',
    email: 'chenyu@seu.edu.cn',
    phone: '13805190021',
    note: '做力觉渲染的延迟补偿'
  },
  {
    userId: 'u_7b204a',
    username: 'linzhiyao',
    nickname: '林知遥',
    department: '计算机科学与工程学院 · 硕士三年级',
    email: 'zhiyao.lin@seu.edu.cn',
    phone: '13905190032',
    note: '检索增强生成，在攒中文评测集'
  },
  {
    userId: 'u_2c77de',
    username: 'suwan',
    nickname: '苏晚',
    department: '建筑学院 · 本科四年级',
    email: 'suwan@seu.edu.cn',
    phone: '13705190043',
    note: '参数化装置与空间叙事'
  },
  {
    userId: 'u_9a31f0',
    username: 'heyu',
    nickname: '何遇',
    department: '生物医学工程学院 · 博士一年级',
    email: 'heyu@seu.edu.cn',
    phone: '13605190054',
    note: 'ESP32 采心电，做可穿戴原型'
  },
  {
    userId: 'u_5e08b6',
    username: 'zhouchi',
    nickname: '周迟',
    department: '数学学院 · 硕士二年级',
    email: 'zhouchi@seu.edu.cn',
    phone: '13505190065',
    note: '拓扑数据分析与图论'
  },
  {
    userId: 'u_1d44a7',
    username: 'miaozhen',
    nickname: '苗真',
    department: '自动化学院 · 本科三年级',
    email: 'miaozhen@seu.edu.cn',
    phone: '13405190076',
    note: '视觉识别，也想把卷积讲清楚'
  },
  {
    userId: 'u_6b90c3',
    username: 'xuyan',
    nickname: '许砚',
    department: '物理学院 · 博士三年级',
    email: 'xuyan@seu.edu.cn',
    phone: '13305190087',
    note: '科学可视化，用 WebGL 画流体'
  }
];

/* ================================================================== *
 * 三、本地存储
 * ================================================================== */

/**
 * 形状：
 * {
 *   requests: [{ id, userId, username, nickname, department, note, at, direction:'in'|'out', status }]
 *   friends:  [{ userId, username, nickname, department, addedAt }]
 *   threads:  { [userId]: [{ id, from:'me'|'them', text, at }] }
 * }
 */
const DEFAULT = { requests: [], friends: [], threads: {} };

export function loadSocial() {
  try {
    const raw = window.localStorage.getItem(KEY_SOCIAL);
    if (!raw) return { ...DEFAULT };
    const parsed = JSON.parse(raw);
    return {
      requests: parsed.requests || [],
      friends: parsed.friends || [],
      threads: parsed.threads || {}
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveSocial(state) {
  try {
    window.localStorage.setItem(KEY_SOCIAL, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/* ================================================================== *
 * 四、找同学：按用户名 / 邮箱 / 手机号 / 昵称搜索
 * ================================================================== */

/**
 * 【等待后端接口对接】GET SOCIAL_ENDPOINTS.search?q=
 *
 * 匹配顺序（分数从高到低）：
 *   用户名完全一致 4 · 邮箱完全一致 4 · 手机号完全一致 4
 *   用户名包含   3 · 邮箱包含 3 · 手机号包含 3
 *   昵称包含     2 · 院系包含 1
 *
 * 只返回脱敏后的邮箱与手机号；申请人知道对方完整账号才搜得到，
 * 搜到之后也只看到 `ch***@seu.edu.cn` 这样的形式。
 */
export async function searchUsers({ keyword, me } = {}) {
  await sleep(380);
  const q = String(keyword || '').trim().toLowerCase();
  if (!q) return { users: [], method: 'mock-directory' };

  const digits = q.replace(/[\s-]/g, '');
  const state = loadSocial();
  const myName = String(me || '').toLowerCase();

  // 本机注册过的其他账号也进候选池：换一个浏览器标签注册第二个人，
  // 回到这里就能搜到 —— 演示「用户名唯一、加好友」的完整链路。
  const local = listLocalUsers()
    .filter((u) => u.username.toLowerCase() !== myName)
    .map((u) => ({
      userId: u.id,
      username: u.username,
      nickname: u.username,
      department: '本机注册账号',
      email: u.email,
      phone: u.phone,
      note: '通过注册页创建的账号',
      local: true
    }));

  const pool = [...DIRECTORY, ...local];
  const seen = new Set();

  const hits = pool
    .map((person) => {
      const username = String(person.username || '').toLowerCase();
      const email = String(person.email || '').toLowerCase();
      const phone = String(person.phone || '').replace(/[\s-]/g, '');
      const nickname = String(person.nickname || '').toLowerCase();
      const department = String(person.department || '').toLowerCase();

      let score = 0;
      let matchedBy = '';
      if (username && username === q) [score, matchedBy] = [4, '用户名完全匹配'];
      else if (email && email === q) [score, matchedBy] = [4, '邮箱完全匹配'];
      else if (digits.length >= 4 && phone === digits) [score, matchedBy] = [4, '手机号完全匹配'];
      else if (username.includes(q)) [score, matchedBy] = [3, '用户名包含关键字'];
      else if (email.includes(q)) [score, matchedBy] = [3, '邮箱包含关键字'];
      else if (digits.length >= 4 && phone.includes(digits)) [score, matchedBy] = [3, '手机号包含关键字'];
      else if (nickname.includes(q)) [score, matchedBy] = [2, '昵称匹配'];
      else if (department.includes(q)) [score, matchedBy] = [1, '院系匹配'];
      return score ? { person, score, matchedBy } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.person.nickname.localeCompare(b.person.nickname));

  const users = [];
  for (const hit of hits) {
    const { person, score, matchedBy } = hit;
    if (seen.has(person.userId)) continue;
    seen.add(person.userId);
    const friend = state.friends.some((f) => f.userId === person.userId);
    const pending = state.requests.some(
      (r) => r.userId === person.userId && r.direction === 'out' && r.status === 'pending'
    );
    const incoming = state.requests.some(
      (r) => r.userId === person.userId && r.direction === 'in' && r.status === 'pending'
    );
    users.push({
      userId: person.userId,
      username: person.username,
      nickname: person.nickname,
      department: person.department,
      note: person.note || '',
      emailMasked: maskEmail(person.email),
      phoneMasked: maskPhone(person.phone),
      matchedBy,
      score,
      friend,
      pending,
      incoming,
      local: Boolean(person.local)
    });
  }

  return { users, method: 'mock-directory' };
}

/* ================================================================== *
 * 五、好友申请
 * ================================================================== */
/**
 * 【等待后端接口对接】
 * 发送好友申请。后端应校验是否已是好友、是否已申请过。
 */
export async function sendFriendRequest({ userId, username, nickname, department, note = '' }) {
  await sleep(420);
  const state = loadSocial();

  if (state.friends.some((f) => f.userId === userId)) {
    return { ok: false, message: '你们已经是好友了。' };
  }
  const pending = state.requests.find(
    (r) => r.userId === userId && r.direction === 'out' && r.status === 'pending'
  );
  if (pending) {
    return { ok: false, message: '申请已经发出，等对方处理。' };
  }

  state.requests.unshift({
    id: makeId('rq'),
    userId,
    username,
    nickname,
    department,
    note: note.trim(),
    at: Date.now(),
    direction: 'out',
    status: 'pending'
  });
  saveSocial(state);
  return { ok: true, message: `已向「${nickname}」发送好友申请。` };
}

/**
 * 【等待后端接口对接】PATCH SOCIAL_ENDPOINTS.request(id)
 * 处理收到的申请：accept / reject
 */
export async function respondRequest({ requestId, accept }) {
  await sleep(320);
  const state = loadSocial();
  const req = state.requests.find((r) => r.id === requestId);
  if (!req) return { ok: false, message: '这条申请已经不存在了。' };

  req.status = accept ? 'accepted' : 'rejected';
  if (accept && !state.friends.some((f) => f.userId === req.userId)) {
    state.friends.unshift({
      userId: req.userId,
      username: req.username || '',
      nickname: req.nickname,
      department: req.department,
      addedAt: Date.now()
    });
    // 接受之后给一个开场白，别让聊天页空着
    if (!state.threads[req.userId]) {
      state.threads[req.userId] = [
        {
          id: makeId('m'),
          from: 'them',
          text: '你好，刚通过了好友申请。我最近在做的东西和你的兴趣有重合，方便聊聊吗？',
          at: Date.now()
        }
      ];
    }
  }
  saveSocial(state);
  return { ok: true, message: accept ? `已添加「${req.nickname}」为好友。` : '已拒绝这条申请。' };
}

/**
 * 【等待后端接口对接】DELETE SOCIAL_ENDPOINTS.friend(userId)
 * 移除好友。聊天记录保留：重新加回好友后还能接着看。
 */
export async function removeFriend({ userId }) {
  await sleep(300);
  const state = loadSocial();
  const friend = state.friends.find((f) => f.userId === userId);
  state.friends = state.friends.filter((f) => f.userId !== userId);
  saveSocial(state);
  return {
    ok: true,
    message: friend ? `已把「${friend.nickname}」从好友列表移除。` : '这位已经不在好友列表里。'
  };
}

/* ================================================================== *
 * 六、私聊
 * ================================================================== */

/**
 * 【等待后端接口对接】GET SOCIAL_ENDPOINTS.messages(userId)
 * 真实实现是长连接或轮询；mock 只读本地。
 */
export async function loadThread(userId) {
  await sleep(200);
  return loadSocial().threads[userId] || [];
}

/**
 * 【等待后端接口对接】POST SOCIAL_ENDPOINTS.messages(userId)
 * 发送消息。后端应返回落库后的消息（带服务端时间戳与 id）。
 */
export async function sendMessage({ userId, text }) {
  const body = text.trim();
  if (!body) return { ok: false, message: '消息不能为空。' };

  const state = loadSocial();
  if (!state.threads[userId]) state.threads[userId] = [];
  const message = { id: makeId('m'), from: 'me', text: body, at: Date.now() };
  state.threads[userId].push(message);
  saveSocial(state);

  // mock 里让对方回一句，演示「一来一回」；真实环境删掉这段即可
  await sleep(700);
  const next = loadSocial();
  const count = next.threads[userId]?.filter((m) => m.from === 'them').length || 0;
  const REPLIES = [
    '收到。我把最近在看的两篇论文整理一下发你。',
    '这个方向我也在摸索，可以先约个时间当面聊十分钟。',
    '好，那我们把时间定在周四下午？创新工坊那边有位置。'
  ];
  next.threads[userId].push({
    id: makeId('m'),
    from: 'them',
    text: REPLIES[Math.min(count, REPLIES.length - 1)],
    at: Date.now() + 1
  });
  saveSocial(next);

  return { ok: true, message, reply: next.threads[userId].at(-1) };
}

/** 好友 + 待处理申请的一次性快照，给列表页用 */
export function socialSummary() {
  const state = loadSocial();
  return {
    friends: state.friends,
    incoming: state.requests.filter((r) => r.direction === 'in' && r.status === 'pending'),
    outgoing: state.requests.filter((r) => r.direction === 'out' && r.status === 'pending'),
    threads: state.threads
  };
}

/** 给 mock 用的：造一条「别人发给我的」申请，方便演示两个方向 */
export function seedIncomingRequest() {
  const state = loadSocial();
  if (state.requests.some((r) => r.direction === 'in')) return state;
  state.requests.unshift({
    id: makeId('rq'),
    userId: 'u_6b90c3',
    username: 'xuyan',
    nickname: '许砚',
    department: '物理学院 · 博士三年级',
    note: '在雷达上看到你在做可视化，想请教一下 WebGL 里的场线画法。',
    at: Date.now() - 3600_000,
    direction: 'in',
    status: 'pending'
  });
  saveSocial(state);
  return state;
}
