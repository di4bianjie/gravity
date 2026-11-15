/**
 * 认证接口（前端占位版）
 *
 * 现在只有 mock：账号存在浏览器本地，不走网络。
 * 接后端时把下面三个函数换成真实请求即可 —— 编辑器里已经预留了写法，
 * 只改 ENDPOINTS 与那两行 fetch，页面组件一行都不用动：
 *
 *   login({ account, password })                  → { token, user: { id, username, email, phone } }
 *   register({ username, email, phone, password }) → 同上（或只返回 user）
 *   logout()                                      → void
 *
 * 账号标识有三条，任一条都能登录：
 *   - 用户名  唯一，好友搜索靠它；大小写不敏感
 *   - 邮箱    唯一，注册必填
 *   - 手机号  唯一，注册必填
 *
 * 失败一律抛 AuthError，页面只负责把 message 显示出来。
 */

import { ApiError } from '../api/errors.js';

/** 后端接口地址：给接口后改这里，或设 VITE_API_BASE 指向网关 */
export const AUTH_BASE = import.meta.env.VITE_AUTH_BASE || '';
export const ENDPOINTS = {
  login: '/api/v1/auth/login',
  register: '/api/v1/auth/register',
  logout: '/api/v1/auth/logout',
  /** GET /api/v1/users/check?username=&email=&phone= → { username: true, email: true, phone: true } */
  check: '/api/v1/users/check'
};

export class AuthError extends Error {
  constructor(message, field = '') {
    super(message);
    this.name = 'AuthError';
    this.field = field;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ *
 * 校验规则：与后端的约束保持一致，两边都读这一份
 * ------------------------------------------------------------------ */

/** 用户名允许中英文、数字、下划线、连字符，3–20 位；不允许空格 */
export const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_-]{3,20}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** 中国大陆手机号；国际号码接后端后再放宽 */
export const PHONE_RE = /^1[3-9]\d{9}$/;

export function normalizeUsername(value = '') {
  return value.trim();
}

export function normalizeEmail(value = '') {
  return value.trim().toLowerCase();
}

export function normalizePhone(value = '') {
  return value.replace(/[\s-]/g, '');
}

/** 邮箱 / 手机号在列表里的展示形式：只露头尾，避免整条抄走 */
export function maskEmail(email = '') {
  const [name, domain] = String(email).split('@');
  if (!domain) return '';
  if (name.length <= 2) return `${name.slice(0, 1)}***@${domain}`;
  return `${name.slice(0, 2)}***@${domain}`;
}

export function maskPhone(phone = '') {
  const p = String(phone);
  if (p.length < 7) return p;
  return `${p.slice(0, 3)}****${p.slice(-4)}`;
}

export function validate({ mode, username, account, password, confirm, email, phone }) {
  const errors = {};
  const name = normalizeUsername(username);
  const mail = normalizeEmail(email);
  const tel = normalizePhone(phone);

  if (mode === 'register') {
    if (!name) errors.username = '请输入用户名';
    else if (name.length < 3) errors.username = '用户名至少 3 个字符';
    else if (name.length > 20) errors.username = '用户名最多 20 个字符';
    else if (!USERNAME_RE.test(name)) errors.username = '只能用中文、字母、数字、下划线或连字符';
  } else {
    const key = (account || '').trim();
    if (!key) errors.account = '请输入用户名、邮箱或手机号';
  }

  if (!password) errors.password = '请输入密码';
  else if (password.length < 6) errors.password = '密码至少 6 位';

  if (mode === 'register') {
    if (!mail) errors.email = '请输入邮箱';
    else if (!EMAIL_RE.test(mail)) errors.email = '邮箱格式不正确';
    if (!tel) errors.phone = '请输入手机号';
    else if (!PHONE_RE.test(tel)) errors.phone = '请输入 11 位中国大陆手机号';

    if (!confirm) errors.confirm = '请再输入一次密码';
    else if (confirm !== password) errors.confirm = '两次输入的密码不一致';
  }

  return errors;
}

/* ------------------------------------------------------------------ *
 * mock：账号存在 localStorage，刷新后还能登录
 * ------------------------------------------------------------------ */

const USERS_KEY = 'gravity.auth.users.v1';

function readUsers() {
  try {
    const raw = window.localStorage.getItem(USERS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeUsers(list) {
  try {
    window.localStorage.setItem(USERS_KEY, JSON.stringify(list));
  } catch {
    /* 存不下就算了，本次注册依然返回成功 */
  }
}

/**
 * 演示账号：第一次打开时预置，方便直接登录看效果。
 * 三条标识都填上，登录页随便用哪一条都能进。
 */
const DEMO = {
  id: 'u_demo',
  username: 'demo',
  email: 'demo@gravity.edu',
  phone: '13800000000',
  password: 'gravity'
};

function seedDemo() {
  const list = readUsers();
  if (list.some((u) => u.username === DEMO.username)) return;
  writeUsers([{ ...DEMO, createdAt: Date.now() }, ...list]);
}

function makeToken(username) {
  return `mock.${btoa(unescape(encodeURIComponent(username)))}.${Date.now().toString(36)}`;
}

/** 旧版本注册的账号没有邮箱 / 手机号，补齐成空串，页面不会读到 undefined */
function normalizeUser(user) {
  return {
    id: user.id || `u_${user.username}`,
    username: user.username,
    email: user.email || '',
    phone: user.phone || ''
  };
}

function findDuplicates({ username, email, phone }, exceptUsername = '') {
  const list = readUsers().filter((u) => u.username !== exceptUsername);
  const name = normalizeUsername(username).toLowerCase();
  const mail = normalizeEmail(email);
  const tel = normalizePhone(phone);
  return {
    username: Boolean(name) && list.some((u) => u.username.toLowerCase() === name),
    email: Boolean(mail) && list.some((u) => normalizeEmail(u.email) === mail),
    phone: Boolean(tel) && list.some((u) => normalizePhone(u.phone) === tel)
  };
}

export function createMockAuth() {
  seedDemo();
  return {
    mode: 'mock',

    async login({ account, password }) {
      await sleep(420);
      const key = String(account || '').trim();
      const lower = key.toLowerCase();
      const tel = normalizePhone(key);
      const user = readUsers().find(
        (u) =>
          u.username.toLowerCase() === lower ||
          normalizeEmail(u.email) === lower ||
          (tel && normalizePhone(u.phone) === tel)
      );
      if (!user) throw new AuthError('这个账号还没有注册', 'account');
      if (user.password !== password) throw new AuthError('密码不对，再试一次', 'password');
      const safe = normalizeUser(user);
      return { token: makeToken(safe.username), user: safe };
    },

    async register({ username, email, phone, password }) {
      await sleep(520);
      const name = normalizeUsername(username);
      const mail = normalizeEmail(email);
      const tel = normalizePhone(phone);
      const dup = findDuplicates({ username: name, email: mail, phone: tel });
      if (dup.username) throw new AuthError('这个用户名已被占用，换一个', 'username');
      if (dup.email) throw new AuthError('这个邮箱已经注册过', 'email');
      if (dup.phone) throw new AuthError('这个手机号已经注册过', 'phone');

      const user = {
        id: `u_${Math.random().toString(36).slice(2, 9)}`,
        username: name,
        email: mail,
        phone: tel,
        password,
        createdAt: Date.now()
      };
      writeUsers([...readUsers(), user]);
      return { token: makeToken(name), user: normalizeUser(user) };
    },

    async logout() {
      await sleep(120);
    },

    /** 注册页查重：返回每个字段是否已被占用 */
    async check({ username, email, phone, except } = {}) {
      await sleep(180);
      const dup = findDuplicates({ username, email, phone }, except || '');
      return {
        username: !dup.username,
        email: !dup.email,
        phone: !dup.phone
      };
    }
  };
}

/**
 * 本机注册过的账号（去掉密码），供好友搜索合并展示。
 * 接后端后这段作废，搜索直接走后端用户表。
 */
export function listLocalUsers() {
  return readUsers().map((u) => normalizeUser(u));
}

/* ------------------------------------------------------------------ *
 * live：给接口后把 createLiveAuth() 传进 App 即可（默认仍走 mock）
 * ------------------------------------------------------------------ */

async function post(path, body) {
  let response;
  try {
    response = await fetch(AUTH_BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'include'
    });
  } catch {
    throw new AuthError('连不上服务器，请稍后重试');
  }

  if (!response.ok) {
    // 后端若返回 { message, field }，直接把文字透给用户；否则按状态码兜底
    let detail = null;
    try {
      detail = await response.json();
    } catch {
      /* 非 JSON 响应，用状态码兜底 */
    }
    const message =
      detail?.message ||
      (response.status === 409 ? '这个用户名已被占用' : '账号或密码不正确');
    throw new AuthError(message, detail?.field || '');
  }

  const data = await response.json();
  return data?.data !== undefined ? data.data : data;
}

export function createLiveAuth() {
  return {
    mode: 'live',
    login: (body) => post(ENDPOINTS.login, body),
    register: (body) => post(ENDPOINTS.register, body),
    logout: () => post(ENDPOINTS.logout, {}).catch(() => {}),
    check: (body) => post(ENDPOINTS.check, body).catch(() => null)
  };
}

export function createAuth(mode = 'mock') {
  return mode === 'live' ? createLiveAuth() : createMockAuth();
}

/* ------------------------------------------------------------------ *
 * 路由：/login 与 /register
 * 之前全靠内存里的 page 状态，刷新会丢；账号页需要真的地址，
 * 这里用 History API 做最小的两页映射，不引路由库。
 * ------------------------------------------------------------------ */

export const AUTH_ROUTES = { '/login': 'login', '/register': 'register' };

function normalizePath(pathname) {
  const p = pathname.replace(/\/+$/, '') || '/';
  return p;
}

/** 当前地址是不是账号页 */
export function readRoute() {
  const path = normalizePath(window.location.pathname);
  return AUTH_ROUTES[path] || null;
}

/**
 * 切到账号页：pushState 让浏览器前进后退有记录，
 * 地址栏也真的变成 /login 或 /register。
 */
export function gotoRoute(view) {
  const path = view === 'register' ? '/register' : '/login';
  if (normalizePath(window.location.pathname) !== path) {
    window.history.pushState({ gravityView: view }, '', path);
  }
  return view;
}

/** 登录成功后回到应用：地址栏还原成站点根路径 */
export function leaveRoute() {
  if (readRoute()) window.history.replaceState({}, '', '/');
}
