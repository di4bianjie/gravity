/**
 * 后端 v0.3.0 浏览器客户端（来自后端 B 组的 frontend/auth-api.js）
 *
 * 原样保留后端的会话与契约逻辑，只加了三处本项目需要的能力，均以
 * 「本地改动」标注，方便下次换新版本时逐条对回来：
 *   1. request 接受外部 AbortSignal —— 雷达轮询卸载时要能真取消
 *   2. token() / expire() —— 页面层需要知道「当前是否已登录」与主动清场
 *   3. saveTags 等业务封装放在 backend.js，本文件只管 HTTP 与契约
 *
 * 约定：baseUrl 是后端 origin，不带 /api/v1；令牌优先存 localStorage（跨关闭网页仍保留），
 * 隐私模式下退回 sessionStorage，1 小时有效。
 */

/**
 * 分享码：仅 Poteto 预览网关需要，独立公网后端不需要。
 * 新后端上线后把 VITE_API_SHARECODE 留空即可，代码无需改动。
 * 硬件 A 板走独立 HTTPS 设备 API，永远不带 sharecode。
 */
const SHARE_CODE = (import.meta.env.VITE_API_SHARECODE || '').trim();
function withShareCode(url) {
  if (!SHARE_CODE) return url;
  return url + (url.includes('?') ? '&' : '?') + 'sharecode=' + encodeURIComponent(SHARE_CODE);
}

export class AuthError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

/** 把后端原始节点转成页面用的形状：user_id 转字符串、last_seen 转毫秒 */
export function adaptRadar(result) {
  const invalid = () => {
    throw new AuthError('雷达响应不符合接口约定。', 'CONTRACT_ERROR');
  };
  if (
    !result ||
    !Array.isArray(result.nodes) ||
    !Number.isInteger(result.ttl_seconds) ||
    result.ttl_seconds < 0 ||
    result.ttl_seconds > 60 ||
    (result.demo !== undefined && typeof result.demo !== 'boolean') ||
    (result.demo_notice !== undefined && typeof result.demo_notice !== 'string')
  ) {
    invalid();
  }
  const ids = new Set();
  const nodes = result.nodes.map((node) => {
    if (
      !node ||
      !Number.isSafeInteger(node.user_id) ||
      ids.has(node.user_id) ||
      typeof node.nickname !== 'string' ||
      !node.nickname.trim() ||
      !Number.isFinite(node.score) ||
      node.score < 0 ||
      node.score > 1 ||
      typeof node.reason !== 'string' ||
      typeof node.method !== 'string' ||
      !node.method ||
      !Number.isSafeInteger(node.last_seen) ||
      node.last_seen < 0 ||
      !Number.isSafeInteger(node.last_seen * 1000) ||
      node.signal !== 'observed' ||
      !Number.isInteger(node.rssi) ||
      node.rssi < -127 ||
      node.rssi > 0 ||
      (node.demo !== undefined && typeof node.demo !== 'boolean')
    ) {
      invalid();
    }
    ids.add(node.user_id);
    // 后端 v2 返回 primary_channel（question/project/skill/interest），
    // 页面四类展示读的是 match_type。字段值域不同，必须在这里显式映射，
    // 不能让页面读到 undefined 后一律显示「同好」。
    // 只映射后端真实返回的字段；页面若自带 match_type（mock）则不覆盖。
    const channel = node.primary_channel;
    const CHANNEL_TO_TYPE = {
      question: 'question',
      project: 'team',
      skill: 'complement',
      interest: 'same'
    };
    const matchType = node.match_type || CHANNEL_TO_TYPE[channel];
    return {
      ...node,
      user_id: String(node.user_id),
      last_seen: node.last_seen * 1000,
      demo: node.demo ?? false,
      match_type: matchType,
      primary_channel: channel
    };
  });
  return { ...result, demo: result.demo ?? false, nodes };
}

/** 空结果 5 秒一轮，有节点 2 秒一轮 */
export function radarPollDelay(result) {
  return result.ttl_seconds === 0 ? 5000 : 2000;
}

/**
 * 令牌要能跨「关掉网页再打开」存活，所以优先用 localStorage。
 * sessionStorage 只在关闭标签页时清空，会让人每次重开都得重新登录。
 * 隐私模式可能禁掉 localStorage，这时退回 sessionStorage，至少本页内可用。
 */
function pickStorage() {
  try {
    const ls = globalThis.localStorage;
    const probe = '__gravity_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    try {
      return globalThis.sessionStorage;
    } catch {
      return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    }
  }
}

export function createAuthClient({
  baseUrl = '',
  storage = pickStorage(),
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = 10000
} = {}) {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (base) {
    const url = new URL(base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    ) {
      throw new Error('API_BASE_URL 应为服务器地址，如 http://192.168.1.10:8000，不含 /api/v1。');
    }
  }
  const key = `gravity.account.v1:${base || 'same-origin'}`;

  function clearSession() {
    try {
      storage.removeItem(key);
    } catch {
      /* 清不掉也不该让页面崩 */
    }
  }

  function readSession() {
    let raw = null;
    try {
      raw = storage.getItem(key);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (
        typeof value.access_token === 'string' &&
        value.access_token &&
        Number.isFinite(value.expires_at)
      ) {
        return value;
      }
    } catch {
      /* 本地状态坏了就当没有 */
    }
    clearSession();
    return null;
  }

  async function request(path, { method = 'GET', body, authenticated = false, signal, keepSessionOn401 = false, noShareCode = false } = {}) {
    const headers = {};
    let usedToken = null;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated) {
      const saved = readSession();
      if (!saved || saved.expires_at <= now()) {
        clearSession();
        throw new AuthError('登录已过期，请重新登录。', 'USER_UNAUTHORIZED', 401);
      }
      // 后端 v0.4.0 起认证头改为 X-Gravity-User-Token，值就是 access_token，
      // 不加 Bearer 前缀；旧版用 Authorization: Bearer，这里按后端新约定发送。
      headers.Authorization = `Bearer ${saved.access_token}`;
      // 同时带两个头：兼容 v0.5.0(Bearer) 和后端所说的 v0.4.0(X-Gravity-User-Token)
      headers['X-Gravity-User-Token'] = saved.access_token;
      usedToken = saved.access_token;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    // 本地改动 1：把调用方的取消信号并进来，离开页面时不再等 10 秒
    const relay = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', relay, { once: true });
    }

    try {
      const url = noShareCode ? `${base}/api/v1${path}` : withShareCode(`${base}/api/v1${path}`);
      const finalUrl = usedToken ? url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(usedToken) : url;
      const response = await fetchImpl(finalUrl, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store'
      });
      if (response.status === 401 && authenticated && !keepSessionOn401) {
        // 公网多实例偶发 401：只有本地令牌确实过期才清，别把用户误踢出去
        const saved = readSession();
        if (saved?.access_token === usedToken && saved.expires_at <= now()) clearSession();
      }
      let data;
      // 本地改动 3：204 无正文也要当成功。退出接口在部分实现里回 204，
      // 原逻辑会把它读成「服务器没有返回有效 JSON」，从而误报退出失败。
      if (response.status === 204) {
        data = {};
      } else {
        try {
          data = await response.json();
        } catch {
          throw new AuthError(
            '服务器没有返回有效 JSON，请检查后端地址。',
            'INVALID_RESPONSE',
            response.status
          );
        }
      }
      if (!response.ok) {
        throw new AuthError(
          data.error?.message || '请求失败，请稍后重试。',
          data.error?.code || 'HTTP_ERROR',
          response.status
        );
      }
      return data;
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (error instanceof AuthError) throw error;
      throw new AuthError(
        controller.signal.aborted
          ? '请求超时，请检查网络后重试。'
          : '无法连接服务器，请检查网络、后端地址及跨域配置。',
        'NETWORK_ERROR'
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', relay);
    }
  }

  return {
    baseUrl: base,

    async register(identifier, password) {
      const body =
        typeof identifier === 'object' && identifier !== null
          ? identifier
          : { login: identifier, password };
      return request('/auth/register', { method: 'POST', body });
    },

    async checkAvailability(fields) {
      const query = new URLSearchParams(
        Object.entries(fields).filter(([, value]) => value !== null && value !== undefined)
      );
      // 后端查重接口严格校验 query 只能有 username/email/phone，
      // 带上 sharecode 会被 422 拒绝。这里跳过自动注入。
      return request(`/users/check?${query}`, { noShareCode: true });
    },

    async login(account, password, { legacy = false } = {}) {
      const body = legacy ? { login: account, password } : { account, password };
      const result = await request('/auth/login', { method: 'POST', body });
      if (
        typeof result.access_token !== 'string' ||
        !result.access_token ||
        result.token_type !== 'bearer' ||
        !Number.isFinite(result.expires_in) ||
        result.expires_in <= 0
      ) {
        throw new AuthError('登录响应格式不正确。', 'INVALID_RESPONSE');
      }
      try {
        storage.setItem(
          key,
          JSON.stringify({
            access_token: result.access_token,
            expires_at: now() + result.expires_in * 1000
          })
        );
      } catch {
        /* 存储被禁用或已满：本次仍算登录成功，只是关页后要重新登录 */
      }
      return result;
    },

    me(signal) {
      return request('/me', { authenticated: true, signal });
    },

    updateProfile(profile) {
      return request('/me', { method: 'PUT', body: profile, authenticated: true });
    },

    consent(enabled) {
      return request('/consent', { method: 'PUT', body: { enabled }, authenticated: true });
    },

    async radar(signal) {
      return adaptRadar(await request('/radar', { authenticated: true, signal }));
    },

    /**
     * 学术问答（书架讨论区）：后端 GET /questions 只接受分页参数，
     * 关键词在本地过滤，避免把不存在的 q 参数发给后端。
     */
    async questions({ q = '', offset = 0, limit = 50 } = {}, signal) {
      const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      const data = await request(`/questions?${params}`, { authenticated: true, signal });
      const items = Array.isArray(data) ? data : data?.items || [];
      const kw = String(q || '').trim().toLowerCase();
      if (!kw) return items;
      return items.filter((item) =>
        `${item.title || ''} ${item.body || ''} ${item.author_nickname || ''}`
          .toLowerCase()
          .includes(kw)
      );
    },

    async ask({ title, body, sourceMistakeId = null } = {}) {
      const payload = { title, body };
      if (sourceMistakeId !== null && sourceMistakeId !== undefined) {
        payload.source_mistake_id = sourceMistakeId;
      }
      return request('/questions', { method: 'POST', body: payload, authenticated: true });
    },

    async answers(qid, signal) {
      const data = await request(`/questions/${encodeURIComponent(qid)}/answers`, {
        authenticated: true,
        signal
      });
      return Array.isArray(data) ? data : data?.items || [];
    },

    async answer(qid, body) {
      return request(`/questions/${encodeURIComponent(qid)}/answers`, {
        method: 'POST',
        body: { body },
        authenticated: true
      });
    },

    /** 公开资料：只含对方主动公开的字段，未公开的用户返回 404 */
    async publicProfile(uid, signal) {
      return request(`/users/${encodeURIComponent(uid)}`, { authenticated: true, signal });
    },

    /** 找同学：按用户名 / 邮箱 / 手机号 / 昵称搜索，联系方式由后端脱敏 */
    async searchUsers(q, by = 'username', { offset = 0, limit = 20, signal } = {}) {
      const text = String(q || '').trim();
      if (!text) return [];
      const params = new URLSearchParams({
        q: text, by, offset: String(offset), limit: String(limit)
      });
      const data = await request(`/users/search?${params}`, { authenticated: true, signal });
      return Array.isArray(data) ? data : data?.items || [];
    },

    /** 发起好友/交流申请。recipient_uid 是后端的数字 uid。 */
    async createContact({ recipientUid, recipient_uid = recipientUid, message = '' } = {}) {
      if (!Number.isFinite(Number(recipient_uid)) || Number(recipient_uid) < 1) {
        throw new AuthError('对方的用户编号无效，无法发送申请。', 'INVALID_RECIPIENT');
      }
      return request('/contact-requests', {
        method: 'POST',
        body: { recipient_uid: Number(recipient_uid), message: String(message).slice(0, 500) },
        authenticated: true
      });
    },

    /** direction: incoming（找我） | outgoing（我发的） */
    async contacts(direction = 'incoming', { offset = 0, limit = 50, signal } = {}) {
      const params = new URLSearchParams({
        direction: direction === 'outgoing' ? 'outgoing' : 'incoming',
        offset: String(offset),
        limit: String(limit)
      });
      const data = await request(`/contact-requests?${params}`, { authenticated: true, signal });
      return Array.isArray(data) ? data : data?.items || [];
    },

    /** action: accept | reject | cancel；revision 来自列表项，防并发覆盖 */
    async updateContact(itemId, action, revision) {
      return request(`/contact-requests/${encodeURIComponent(itemId)}`, {
        method: 'PUT',
        body: { action, revision: Number(revision) },
        authenticated: true
      });
    },

    /** 好友私聊：读取与某人的会话（后端按时间正序返回） */
    async messages(peerUid, { offset = 0, limit = 100, signal } = {}) {
      const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      const data = await request(`/messages/${encodeURIComponent(peerUid)}?${params}`, {
        authenticated: true,
        signal
      });
      return Array.isArray(data) ? data : data?.items || [];
    },

    /** 发消息：只有好友能发，后端返回 201 */
    async sendMessage({ recipientUid, recipient_uid = recipientUid, body }) {
      if (!Number.isFinite(Number(recipient_uid)) || Number(recipient_uid) < 1) {
        throw new AuthError('对方的用户编号无效。', 'INVALID_RECIPIENT');
      }
      const text = String(body || '').trim();
      if (!text) throw new AuthError('消息不能为空。', 'EMPTY_MESSAGE');
      return request('/messages', {
        method: 'POST',
        body: { recipient_uid: Number(recipient_uid), body: text },
        authenticated: true
      });
    },

    /** 把对方发来的消息标为已读 */
    async markRead(peerUid) {
      return request(`/messages/read/${encodeURIComponent(peerUid)}`, {
        method: 'PUT',
        authenticated: true
      });
    },

    async restore() {
      const saved = readSession();
      if (!saved) return null;
      try {
        return await request('/me', { authenticated: true, keepSessionOn401: true });
      } catch (error) {
        // 公网多实例偶发 401：本地令牌还有效，先用本地会话兜底，不把人踢出去
        if (error?.status === 401 && saved.user) return { token: saved.access_token, user: saved.user };
        throw error;
      }
    },

    async logout() {
      const token = readSession()?.access_token;
      try {
        await request('/auth/logout', { method: 'POST', authenticated: true });
      } catch (error) {
        if (error.status !== 401) throw error;
      }
      if (readSession()?.access_token === token) clearSession();
    },

    /** 本地改动 2：页面层判断登录态，不再自己读存储 */
    token() {
      const saved = readSession();
      return saved && saved.expires_at > now() ? saved.access_token : '';
    },
    expireAt() {
      return readSession()?.expires_at || 0;
    },
    clear() {
      clearSession();
    }
  };
}
