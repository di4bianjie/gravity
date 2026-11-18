/**
 * 本地桩服务（Gravity v0.3.0 契约的离线复刻）
 *
 * 用途：B 组的正式后端还没部署到能访问的 IP 时，用它把前端整条链路跑通，
 *      也用来回归「注册 → 登录 → 标签 → 开关 → 雷达」有没有被改坏。
 *
 * 它不是正式后端，也不假装是：
 *   - 数据全在内存，进程一停就清空；
 *   - 没有数据库唯一约束、没有真实 beacon、没有 ESP32；
 *   - 雷达里的「附近的人」来自 --seed 造的假账号，只用于验证渲染与轮询。
 *
 * 用法：
 *   node tools/mock-backend.mjs                 # 127.0.0.1:8000，带 4 个种子用户
 *   node tools/mock-backend.mjs --port 8000 --no-seed
 *   node tools/mock-backend.mjs --demo          # 打开无硬件模拟雷达
 *
 * 契约依据：交接包《接口说明_v0.3.0.md》《docs/openapi.json》。
 */

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const PORT = Number(value('port', 8000));
const HOST = value('host', '0.0.0.0');
const DEMO = flag('demo');
const SEED = !flag('no-seed');
const TTL_SECONDS = 60;
/** A 板报上来的一次观测，在雷达上能看多久（秒）。与 device/events 回的 ttl_seconds 一致 */
const OBS_TTL = 30;
const TOKEN_TTL = 3600;
const MAX_TAGS = 8;

/** 16 个标准标签 + 接受的别名，与后端词表一致 */
const VOCAB = [
  ['微积分', ['calculus', '高数', '高等数学']],
  ['线性代数', ['linear-algebra', '线代']],
  ['概率统计', ['probability', '概率论']],
  ['最优化', ['optimization']],
  ['深度学习', ['deep-learning', 'ml', '机器学习']],
  ['计算机视觉', ['computer-vision', 'cv']],
  ['自然语言处理', ['nlp']],
  ['检索增强生成', ['rag']],
  ['知识图谱', ['knowledge-graph']],
  ['人机交互', ['hci']],
  ['触觉反馈', ['haptics']],
  ['嵌入式系统', ['embedded', '嵌入式']],
  ['信号处理', ['signal']],
  ['科学可视化', ['viz']],
  ['三维图形', ['threejs', 'three.js']],
  ['设计研究', ['design']]
];

const CANON = new Map();
for (const [zh, aliases] of VOCAB) {
  CANON.set(zh, zh);
  for (const alias of aliases) CANON.set(alias.toLowerCase(), zh);
}

function normalizeTags(input) {
  if (!Array.isArray(input)) throw apiError(422, 'USER_INVALID_FIELD', 'tags 必须是数组');
  if (input.length > 32) throw apiError(422, 'USER_INVALID_FIELD', '标签最多 32 项');
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') throw apiError(422, 'USER_INVALID_FIELD', '标签必须是字符串');
    const key = raw.trim();
    if (!key) continue;
    const zh = CANON.get(key) || CANON.get(key.toLowerCase());
    if (!zh) throw apiError(422, 'USER_INVALID_FIELD', `不支持的标签：${key.slice(0, 20)}`);
    if (!out.includes(zh)) out.push(zh);
  }
  return out.slice(0, 16);
}

const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^1[3-9]\d{9}$/;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const apiError = (status, code, message) => new HttpError(status, code, message);

/* ------------------------------- 数据 ------------------------------- */

let nextId = 1;
const users = new Map(); // id → user
const tokens = new Map(); // token → { uid, expiresAt }
const byUsername = new Map();
const byEmail = new Map();
const byPhone = new Map();
const rateBuckets = new Map(); // ip → [timestamps]

function createUser({ username, email, phone, password, nickname, tags = [], seed = false }) {
  const id = nextId++;
  const user = {
    id,
    uid: id,
    username,
    login: username,
    nickname: nickname || username,
    email: email || null,
    phone: phone || null,
    password,
    tags,
    public: true,
    discover: true,
    created_at: Math.floor(Date.now() / 1000),
    seed,
    last_seen: Math.floor(Date.now() / 1000),
    // 两个令牌是给硬件用的：
    //   beacon_token —— 这个人的板子广播出去的身份，别人扫到上报它
    //   device_token —— 这个人的主机（A 板）用来证明「是我在扫」
    beacon_token: randomUUID().replace(/-/g, '').slice(0, 16),
    device_token: randomUUID().replace(/-/g, '').slice(0, 16),
    // 最近一次被别人观测到：谁看到的、什么时候、多强
    seen_by: null,
    seen_at: 0,
    seen_rssi: -60
  };
  users.set(id, user);
  byUsername.set(username, id);
  if (email) byEmail.set(email, id);
  if (phone) byPhone.set(phone, id);
  return user;
}

function publicUser(user) {
  return {
    id: user.id,
    uid: user.uid,
    username: user.username,
    login: user.login,
    nickname: user.nickname,
    email: user.email,
    phone: user.phone,
    tags: user.tags,
    public: user.public,
    discover: user.discover,
    created_at: user.created_at,
    // 只在桩服务里回：方便把令牌抄进固件。正式后端不该把这个给前端。
    beacon_token: user.beacon_token,
    device_token: user.device_token
  };
}

const SEEDS = [
  { username: 'lin_shuyan', nickname: '林书言', tags: ['微积分', '深度学习', '计算机视觉'], rssi: -58 },
  { username: 'chenmo', nickname: '陈默', tags: ['线性代数', '最优化', '深度学习'], rssi: -66 },
  { username: 'zhouyi', nickname: '周奕', tags: ['嵌入式系统', '三维图形'], rssi: -72 },
  { username: 'suqing', nickname: '苏晴', tags: ['人机交互', '设计研究', '科学可视化'], rssi: -81 }
];

/* ------------------------------- 工具 ------------------------------- */

function corsHeaders(origin) {
  const allow = origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allow ? origin : 'http://127.0.0.1:5180',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin'
  };
}

function send(res, status, payload, origin) {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...corsHeaders(origin)
  });
  res.end(body);
}

function fail(res, error, origin) {
  const status = error.status || 500;
  send(res, status, { error: { code: error.code || 'INTERNAL', message: error.message } }, origin);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(apiError(413, 'PAYLOAD_TOO_LARGE', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(apiError(400, 'INVALID_JSON', '请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function rateLimit(ip) {
  const now = Date.now();
  const bucket = (rateBuckets.get(ip) || []).filter((t) => now - t < 60_000);
  if (bucket.length >= 240) {
    rateBuckets.set(ip, bucket);
    throw apiError(429, 'RATE_LIMITED', '请求过于频繁，请一分钟后再试');
  }
  bucket.push(now);
  rateBuckets.set(ip, bucket);
}

function auth(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const record = tokens.get(token);
  if (!record || record.expiresAt <= Date.now()) {
    if (token) tokens.delete(token);
    throw apiError(401, 'USER_UNAUTHORIZED', '登录已过期，请重新登录');
  }
  const user = users.get(record.uid);
  if (!user) throw apiError(401, 'USER_UNAUTHORIZED', '账号不存在');
  user.last_seen = Math.floor(Date.now() / 1000);
  return user;
}

const jaccard = (a, b) => {
  const A = new Set(a);
  const B = new Set(b);
  let common = 0;
  for (const x of A) if (B.has(x)) common += 1;
  const union = new Set([...A, ...B]).size;
  return { common, union, score: union ? common / union : 0 };
};

/* ------------------------------- 路由 ------------------------------- */

function register(body) {
  const username = typeof body.username === 'string' ? body.username : '';
  if (!USERNAME_RE.test(username)) {
    throw apiError(422, 'USER_INVALID_FIELD', '用户名需 3–20 位，仅中文、字母、数字、下划线或短横');
  }
  if (/^1\d{10}$/.test(username)) {
    throw apiError(422, 'USER_INVALID_FIELD', '用户名不能是 11 位纯数字，会与手机号登录冲突');
  }
  const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : null;
  const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
  const password = typeof body.password === 'string' ? body.password : '';
  if (email && !EMAIL_RE.test(email)) throw apiError(422, 'USER_INVALID_FIELD', '邮箱格式不正确');
  if (phone && !PHONE_RE.test(phone)) throw apiError(422, 'USER_INVALID_FIELD', '手机号格式不正确');
  if (password.length < 6 || password.length > 128) {
    throw apiError(422, 'USER_INVALID_FIELD', '密码需 6–128 位');
  }
  if (byUsername.has(username)) throw apiError(409, 'LOGIN_UNAVAILABLE', '用户名已被占用');
  if (email && byEmail.has(email)) throw apiError(409, 'EMAIL_UNAVAILABLE', '邮箱已注册');
  if (phone && byPhone.has(phone)) throw apiError(409, 'PHONE_UNAVAILABLE', '手机号已注册');

  const user = createUser({ username, email, phone, password });
  const { created_at: createdAt } = user;
  return {
    status: 201,
    body: {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      email: user.email,
      phone: user.phone,
      created_at: createdAt
    }
  };
}

function login(body) {
  const account = typeof body.account === 'string' ? body.account.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!account || !password) throw apiError(422, 'USER_INVALID_FIELD', '账号与密码都必须填写');

  let uid = null;
  if (account.includes('@')) uid = byEmail.get(account.toLowerCase()) ?? null;
  else if (PHONE_RE.test(account)) uid = byPhone.get(account) ?? null;
  else uid = byUsername.get(account) ?? null;

  const user = uid ? users.get(uid) : null;
  if (!user || user.password !== password) {
    throw apiError(401, 'USER_UNAUTHORIZED', '账号或密码不正确');
  }
  const token = randomUUID().replace(/-/g, '');
  tokens.set(token, { uid: user.id, expiresAt: Date.now() + TOKEN_TTL * 1000 });
  return { status: 200, body: { access_token: token, token_type: 'bearer', expires_in: TOKEN_TTL } };
}

function check(query) {
  const out = {};
  const username = query.get('username');
  const email = query.get('email');
  const phone = query.get('phone');
  if (!username && !email && !phone) {
    throw apiError(422, 'USER_INVALID_FIELD', '至少提供一个待查字段');
  }
  if (username) out.username = !byUsername.has(username);
  if (email) out.email = !byEmail.has(email.trim().toLowerCase());
  if (phone) out.phone = !byPhone.has(phone.trim());
  return { status: 200, body: out };
}

function updateMe(user, body) {
  const touched = ['tags', 'public', 'nickname'].filter((k) => k in body);
  if (!touched.length) throw apiError(422, 'USER_INVALID_FIELD', '没有可更新的字段');
  for (const key of Object.keys(body)) {
    if (!['tags', 'public', 'nickname'].includes(key)) {
      throw apiError(422, 'USER_INVALID_FIELD', `不支持的字段：${key}`);
    }
  }
  if ('tags' in body) user.tags = normalizeTags(body.tags);
  if ('public' in body) {
    if (typeof body.public !== 'boolean') {
      throw apiError(422, 'USER_INVALID_FIELD', 'public 必须是布尔值');
    }
    user.public = body.public;
  }
  if ('nickname' in body) {
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    if (!nickname || nickname.length > 20) {
      throw apiError(422, 'USER_INVALID_FIELD', '昵称需 1–20 个字符');
    }
    user.nickname = nickname;
  }
  return { status: 200, body: publicUser(user) };
}

/** 有真实节点的顺序：先按分数降序，同分按最近活跃 */
function radar(me) {
  if (!me.discover) {
    return { nodes: [], demo: false, demo_notice: '', ttl_seconds: 0 };
  }
  const now = Math.floor(Date.now() / 1000);
  const nodes = [];

  // 真实观测优先：只有「我的设备（A 板）亲眼看到」的人才进雷达。
  // 这一条是整套架构的核心 —— 网页不认识蓝牙，它只认后端记下来的观测。
  for (const peer of users.values()) {
    if (peer.id === me.id) continue;
    if (!peer.discover || !peer.public) continue;
    if (peer.seen_by !== me.id) continue;
    const age = now - peer.seen_at;
    if (age > OBS_TTL) continue;
    const { common, union, score } = jaccard(me.tags, peer.tags);
    if (score < 0.2) continue;
    const shared = me.tags.filter((t) => peer.tags.includes(t));
    nodes.push({
      user_id: peer.id,
      nickname: peer.nickname,
      score: Number(score.toFixed(3)),
      reason: shared.length
        ? `${shared.join('、')}（共同 ${common} / 并集 ${union}）`
        : `标签重合不足，但设备确实看到了他（rssi ${peer.seen_rssi}）`,
      method: 'jaccard-v1',
      last_seen: peer.seen_at,
      signal: 'observed',
      rssi: peer.seen_rssi
    });
  }

  if (nodes.length) {
    const oldest = Math.min(...nodes.map((n) => n.last_seen));
    return {
      nodes: nodes.sort((a, b) => b.score - a.score).slice(0, 8),
      demo: false,
      demo_notice: '',
      ttl_seconds: Math.max(1, OBS_TTL - (now - oldest))
    };
  }

  // 桩服务：种子用户当作「正好在附近的人」，让页面有东西可画。
  // 可见性仍按正式后端的 0.20 门槛，分数不为好看而抬 —— 否则页面调出来
  // 是假的，换到 B 组后端上表现会不一样。
  if (SEED) {
    for (const [index, seed] of SEEDS.entries()) {
      const peerId = byUsername.get(seed.username);
      if (!peerId) continue;
      const user = users.get(peerId);
      if (!user.discover || !user.public) continue;
      const { common, union, score } = jaccard(me.tags, user.tags);
      if (score < 0.2) continue;
      const shared = me.tags.filter((t) => user.tags.includes(t));
      const lastSeen = now - (5 + index * 7);
      nodes.push({
        user_id: user.id,
        nickname: user.nickname,
        score: Number(score.toFixed(3)),
        reason: `${shared.join('、')}（共同 ${common} / 并集 ${union}）`,
        method: 'jaccard-v1',
        last_seen: lastSeen,
        signal: 'observed',
        rssi: seed.rssi
      });
    }
  }

  nodes.sort((a, b) => b.score - a.score);
  const visible = nodes.slice(0, 8);
  if (visible.length) {
    const oldest = Math.min(...visible.map((n) => n.last_seen));
    return {
      nodes: visible,
      demo: false,
      demo_notice: '',
      ttl_seconds: Math.max(1, TTL_SECONDS - (now - oldest))
    };
  }

  if (!DEMO) {
    return { nodes: [], demo: false, demo_notice: '', ttl_seconds: 0 };
  }
  if (me.tags.length < 2) {
    return {
      nodes: [],
      demo: true,
      demo_notice: '模拟雷达需要至少两个标准兴趣标签，先到「兴趣标签」补两个。',
      ttl_seconds: 0
    };
  }
  const demoNodes = SEEDS.slice(0, 4).map((seed, index) => ({
    user_id: -(index + 1),
    nickname: seed.nickname,
    score: [0.78, 0.61, 0.49, 0.36][index],
    reason: `${me.tags.slice(0, 2).join('、')}（共同 2 / 并集 5）`,
    method: 'jaccard-v1',
    last_seen: now - (5 + index * 9),
    signal: 'observed',
    rssi: seed.rssi,
    demo: true
  }));
  return {
    nodes: demoNodes,
    demo: true,
    demo_notice: '当前为无硬件模拟数据：没有检测到真实 beacon，节点由后端演示模式生成。',
    ttl_seconds: 30
  };
}

/* ------------------------------- 服务 ------------------------------- */

if (SEED) {
  for (const seed of SEEDS) {
    createUser({
      username: seed.username,
      email: `${seed.username}@seu.edu.cn`,
      password: 'gravity',
      nickname: seed.nickname,
      tags: seed.tags,
      seed: true
    });
  }
  // 种子账号的活跃时间刷新成「刚刚」，否则一启动就过期
  const now = Math.floor(Date.now() / 1000);
  for (const user of users.values()) user.last_seen = now - 3;
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS') {
    res.writeHead(200, corsHeaders(origin));
    res.end();
    return;
  }

  try {
    const ip = req.socket.remoteAddress || 'unknown';
    rateLimit(ip);

    if (path === '/api/v1/health' && req.method === 'GET') {
      return send(
        res,
        200,
        { status: 'ok', service: 'gravity-stub', version: '0.3.0', stub: true },
        origin
      );
    }

    if (path === '/api/v1/auth/register' && req.method === 'POST') {
      const result = register(await readBody(req));
      return send(res, result.status, result.body, origin);
    }

    if (path === '/api/v1/auth/login' && req.method === 'POST') {
      const result = login(await readBody(req));
      return send(res, result.status, result.body, origin);
    }

    if (path === '/api/v1/auth/logout' && req.method === 'POST') {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      tokens.delete(token);
      // 正式契约是 200 + JSON（openapi 里 200 的 schema 为空对象）
      return send(res, 200, { ok: true }, origin);
    }

    if (path === '/api/v1/users/check' && req.method === 'GET') {
      const result = check(url.searchParams);
      return send(res, result.status, result.body, origin);
    }

    if (path === '/api/v1/me') {
      const me = auth(req);
      if (req.method === 'GET') return send(res, 200, publicUser(me), origin);
      if (req.method === 'PUT') {
        const result = updateMe(me, await readBody(req));
        return send(res, result.status, result.body, origin);
      }
    }

    if (path === '/api/v1/device/events' && req.method === 'POST') {
      const token = String(req.headers['x-device-token'] || '');
      const host = [...users.values()].find((u) => u.device_token === token);
      if (!host) {
        throw apiError(401, 'DEVICE_UNAUTHORIZED', '设备令牌无效，检查 X-Device-Token');
      }
      const body = await readBody(req);
      const list = Array.isArray(body.events)
        ? body.events
        : body.beacon_token || body.token
          ? [body]
          : [];
      if (!list.length) {
        throw apiError(422, 'USER_INVALID_FIELD', 'events 不能为空');
      }

      const nowSec = Math.floor(Date.now() / 1000);
      let accepted = 0;
      let matched = 0;
      for (const ev of list) {
        const beacon = String(ev.beacon_token || ev.token || '');
        if (!beacon) continue;
        const rssi = Number.isInteger(ev.rssi) ? ev.rssi : -60;
        const peer = [...users.values()].find((u) => u.beacon_token === beacon);
        // 扫到自己不算；扫到不存在的 token 也不算，但要如实计入 accepted 差额
        if (!peer || peer.id === host.id) continue;
        accepted += 1;
        peer.seen_by = host.id;
        peer.seen_at = nowSec;
        peer.seen_rssi = rssi;
        const { score } = jaccard(host.tags, peer.tags);
        if (score >= 0.2) matched += 1;
      }

      return send(
        res,
        200,
        {
          accepted,
          match_count: matched,
          // LED 只看「有没有值得亮的人」，与网页弹不弹卡是两条独立链路
          feedback: { led: matched > 0 ? 'on' : 'off' },
          ttl_seconds: OBS_TTL
        },
        origin
      );
    }

    if (path === '/api/v1/consent' && req.method === 'PUT') {
      const me = auth(req);
      const body = await readBody(req);
      if (typeof body.enabled !== 'boolean') {
        throw apiError(422, 'USER_INVALID_FIELD', 'enabled 必须是布尔值');
      }
      me.discover = body.enabled;
      return send(res, 200, { enabled: me.discover }, origin);
    }

    if (path === '/api/v1/radar' && req.method === 'GET') {
      const me = auth(req);
      return send(res, 200, radar(me), origin);
    }

    throw apiError(404, 'NOT_FOUND', `没有这个接口：${req.method} ${path}`);
  } catch (error) {
    if (error instanceof HttpError) return fail(res, error, origin);
    console.error('[stub] 未处理异常', error);
    return fail(res, apiError(500, 'INTERNAL', '桩服务内部错误'), origin);
  }
});

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  console.log(`[gravity-stub] http://${shown}:${PORT}/api/v1/health`);
  console.log(`[gravity-stub] 演示雷达：${DEMO ? '开' : '关'}；种子用户：${SEED ? SEEDS.length : 0}`);
  if (SEED) {
    // 硬件联调要用的两个令牌直接打出来，省得再去翻接口
    for (const seed of SEEDS.slice(0, 2)) {
      const id = byUsername.get(seed.username);
      const u = id ? users.get(id) : null;
      if (!u) continue;
      console.log(
        `[gravity-stub] ${u.nickname}  beacon=${u.beacon_token}  device=${u.device_token}`
      );
    }
    console.log('[gravity-stub] 板子上报：POST /api/v1/device/events   X-Device-Token: <device>');
  }
  console.log('[gravity-stub] 这是本地桩，不是 B 组正式后端；数据只存在内存里。');
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[gravity-stub] 端口 ${PORT} 已被占用。换一个：--port 8001`);
  } else {
    console.error('[gravity-stub] 启动失败', error);
  }
  process.exit(1);
});
