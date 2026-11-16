// Reusable browser ES module. Pass API_BASE_URL (server origin, without /api/v1).
export class AuthError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

export function adaptRadar(result) {
  const invalid = () => { throw new AuthError('雷达响应不符合接口约定。', 'CONTRACT_ERROR'); };
  if (!result || !Array.isArray(result.nodes) || !Number.isInteger(result.ttl_seconds)
      || result.ttl_seconds < 0 || result.ttl_seconds > 60
      || (result.demo !== undefined && typeof result.demo !== 'boolean')
      || (result.demo_notice !== undefined && typeof result.demo_notice !== 'string')) invalid();
  const ids = new Set();
  const nodes = result.nodes.map(node => {
    if (!node || !Number.isSafeInteger(node.user_id) || ids.has(node.user_id)
        || typeof node.nickname !== 'string' || !node.nickname.trim()
        || !Number.isFinite(node.score) || node.score < 0 || node.score > 1
        || typeof node.reason !== 'string' || typeof node.method !== 'string' || !node.method
        || !Number.isSafeInteger(node.last_seen) || node.last_seen < 0
        || !Number.isSafeInteger(node.last_seen * 1000) || node.signal !== 'observed'
        || !Number.isInteger(node.rssi) || node.rssi < -127 || node.rssi > 0
        || (node.demo !== undefined && typeof node.demo !== 'boolean')) invalid();
    ids.add(node.user_id);
    return { ...node, user_id: String(node.user_id), last_seen: node.last_seen * 1000, demo: node.demo ?? false };
  });
  return { ...result, demo: result.demo ?? false, nodes };
}

export function radarPollDelay(result) { return result.ttl_seconds === 0 ? 5000 : 2000; }

export function createAuthClient({
  baseUrl = '', storage = globalThis.sessionStorage,
  fetchImpl = globalThis.fetch, now = () => Date.now(), timeoutMs = 10000,
} = {}) {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (base) {
    const url = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw new Error('API_BASE_URL 应为服务器地址，如 http://192.168.1.10:8000，不含 /api/v1。');
    }
  }
  const key = `gravity.account.v1:${base || 'same-origin'}`;
  function clearSession() { storage.removeItem(key); }
  function session() {
    const raw = storage.getItem(key);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw);
      if (typeof value.access_token === 'string' && value.access_token && Number.isFinite(value.expires_at)) return value;
    } catch { /* Discard corrupt local state. */ }
    clearSession();
    return null;
  }
  async function request(path, { method = 'GET', body, authenticated = false, responseType = 'json' } = {}) {
    const headers = {};
    const isForm = typeof globalThis.FormData === 'function' && body instanceof globalThis.FormData;
    let usedToken = null;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (authenticated) {
      const saved = session();
      if (!saved || saved.expires_at <= now()) {
        clearSession();
        throw new AuthError('登录已过期，请重新登录。', 'USER_UNAUTHORIZED', 401);
      }
      headers.Authorization = `Bearer ${saved.access_token}`;
      usedToken = saved.access_token;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}/api/v1${path}`, {
        method, headers, body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: controller.signal, credentials: 'omit', cache: 'no-store',
      });
      if (response.status === 401 && authenticated && session()?.access_token === usedToken) clearSession();
      if (response.ok && responseType === 'blob') return await response.blob();
      let data;
      try { data = await response.json(); }
      catch { throw new AuthError('服务器没有返回有效 JSON，请检查后端地址。', 'INVALID_RESPONSE', response.status); }
      if (!response.ok) {
        throw new AuthError(data.error?.message || '请求失败，请稍后重试。', data.error?.code || 'HTTP_ERROR', response.status);
      }
      return data;
    } catch (error) {
      if (error instanceof AuthError) throw error;
      throw new AuthError(controller.signal.aborted ? '请求超时，请检查网络后重试。' : '无法连接服务器，请检查网络、后端地址及跨域配置。', 'NETWORK_ERROR');
    } finally { clearTimeout(timer); }
  }
  return {
    matchingTags() { return request('/matching-tags'); },
    workspaceRequest(path, options = {}) {
      if (typeof path !== 'string' || !/^\/(matching-tags|nearby-matches|matching-feedback|research-projects|interest-tags|study-groups|tasks|topics|notes|resources|mistakes|attachments|questions|answers|contact-requests|users|me)(\/|\?|$)/.test(path)
          || path.includes('..') || path.includes('#')) {
        throw new Error('学习空间接口路径不合法。');
      }
      return request(path, { ...options, authenticated: true });
    },
    async register(identifier, password) {
      const body = typeof identifier === 'object' && identifier !== null ? identifier : { login: identifier, password };
      return request('/auth/register', { method: 'POST', body });
    },
    async checkAvailability(fields) {
      const query = new URLSearchParams(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined));
      return request(`/users/check?${query}`);
    },
    async login(account, password, { legacy = false } = {}) {
      const body = legacy ? { login: account, password } : { account, password };
      const result = await request('/auth/login', { method: 'POST', body });
      if (typeof result.access_token !== 'string' || !result.access_token || result.token_type !== 'bearer' || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
        throw new AuthError('登录响应格式不正确。', 'INVALID_RESPONSE');
      }
      storage.setItem(key, JSON.stringify({ access_token: result.access_token, expires_at: now() + result.expires_in * 1000 }));
      return result;
    },
    me() { return request('/me', { authenticated: true }); },
    updateProfile(profile) { return request('/me', { method: 'PUT', body: profile, authenticated: true }); },
    consent(enabled) { return request('/consent', { method: 'PUT', body: { enabled }, authenticated: true }); },
    async radar() { return adaptRadar(await request('/radar', { authenticated: true })); },
    async restore() { return session() ? request('/me', { authenticated: true }) : null; },
    async logout() {
      const token = session()?.access_token;
      try { await request('/auth/logout', { method: 'POST', authenticated: true }); }
      catch (error) { if (error.status !== 401) throw error; }
      if (session()?.access_token === token) clearSession();
    },
  };
}
