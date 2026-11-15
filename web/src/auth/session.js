/**
 * 登录态（session）
 *
 * 只做三件事：存令牌、读令牌、清令牌。判断「是否登录」一律走这里，
 * 页面不自己去读 localStorage。后端给了接口之后，这里换成 httpOnly Cookie
 * 或新的存储字段，只改这一个文件。
 */

const KEY = 'gravity.auth.v1';

function read() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data.token !== 'string' || !data.token) return null;
    return {
      token: data.token,
      user: data.user || { username: '' },
      at: Number(data.at) || 0
    };
  } catch {
    return null;
  }
}

function write(session) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(session));
    return true;
  } catch {
    // 隐私模式或配额满：本次会话照样能用，只是刷新后要重新登录
    return false;
  }
}

export function getSession() {
  return read();
}

export function setSession({ token, user }) {
  write({ token, user, at: Date.now() });
}

export function clearSession() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* 清不掉也不该抛 */
  }
}

/** 给路由用：/login 与 /register 是公开页，其余都需要登录 */
export function isLoggedIn() {
  return Boolean(read()?.token);
}

export function currentUser() {
  return read()?.user || null;
}
