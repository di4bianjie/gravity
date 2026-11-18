/**
 * 登录态（session）
 *
 * 只做三件事：存用户、读用户、清用户。**令牌不在这里**——
 * 正式后端（v0.3.0）的令牌由 authApi 自己存在 sessionStorage，
 * 页面层拿不到也不需要拿；这里只缓存「当前是谁」给界面渲染。
 *
 * 所以 isLoggedIn 的判据是「有没有用户」而不是「有没有 token」：
 * 令牌过期由后端 401 触发，App 收到后调 clearSession() 回登录页。
 */

const KEY = 'gravity.auth.v1';

function read() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.user || !data.user.username) return null;
    return {
      token: typeof data.token === 'string' ? data.token : '',
      user: data.user,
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

export function setSession({ token = '', user }) {
  if (!user) {
    clearSession();
    return;
  }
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
  return Boolean(read()?.user);
}

export function currentUser() {
  return read()?.user || null;
}
