/**
 * 路由表：一个极小的 History API 封装，不引路由库。
 *
 * 之前只有 /login 与 /register，账号相关的判断写在 auth.js 里。
 * 现在多了四个页面（/radar、/tag-setting、/friends、/chat/:userId），
 * 把「地址 ↔ 页面」的映射收到这里统一管，auth.js 只保留登录注册的业务。
 *
 * 约定：
 *   - 地址是唯一真相。刷新、前进、后退都以 location.pathname 为准重算。
 *   - 带参数的写 'chat/:userId'，解析后放进 params 里。
 *   - 未知地址不报错，返回 null，交给 App 决定落到哪里。
 */

/** 路由定义。顺序有意义：带参数的放最后，按段数从多到少匹配 */
export const ROUTES = [
  { path: '/login', name: 'login', kind: 'auth' },
  { path: '/register', name: 'register', kind: 'auth' },
  { path: '/radar', name: 'radar', kind: 'app' },
  { path: '/tag-setting', name: 'tag-setting', kind: 'app' },
  { path: '/preferences', name: 'preferences', kind: 'app' },
  { path: '/friends', name: 'friends', kind: 'app' },
  { path: '/chat/:userId', name: 'chat', kind: 'app' }
];

/** 这些页面必须登录才能看；没登录时由 App 拉回 /login */
export const NEEDS_AUTH = new Set(['radar', 'tag-setting', 'preferences', 'friends', 'chat']);

function splitPath(pathname) {
  return pathname.split('/').filter(Boolean);
}

function normalizePath(pathname) {
  return pathname.replace(/\/+$/, '') || '/';
}

/** 把 /chat/u_3f91c2 解析成 { name:'chat', path:'/chat/:userId', params:{ userId:'u_3f91c2' } } */
export function matchRoute(pathname = window.location.pathname) {
  const segments = splitPath(normalizePath(pathname));
  for (const route of ROUTES) {
    const pattern = splitPath(route.path);
    if (pattern.length !== segments.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pattern.length; i += 1) {
      const piece = pattern[i];
      if (piece.startsWith(':')) {
        if (!segments[i]) {
          ok = false;
          break;
        }
        params[piece.slice(1)] = decodeURIComponent(segments[i]);
      } else if (piece !== segments[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { name: route.name, path: route.path, kind: route.kind, params };
  }
  return null;
}

/** 当前地址的解析结果；首页（/）返回 null */
export function readLocation() {
  return matchRoute(window.location.pathname);
}

/** 把 { name, params } 拼成真实路径 */
export function hrefOf(name, params = {}) {
  const route = ROUTES.find((r) => r.name === name);
  if (!route) return '/';
  return route.path.replace(/:(\w+)/g, (_, key) => encodeURIComponent(params[key] ?? ''));
}

/**
 * 跳到某个路由。
 *   'push'  —— 新增一条历史记录（页面之间跳转用它）
 *   'replace' —— 覆盖当前记录（登录成功后收回地址栏用它）
 */
export function goTo(name, params = {}, { replace = false } = {}) {
  const target = hrefOf(name, params);
  const current = normalizePath(window.location.pathname);
  if (current === target) return target;
  const state = { gravityRoute: name, ...params };
  if (replace) window.history.replaceState(state, '', target);
  else window.history.pushState(state, '', target);
  return target;
}

/** 回首页：地址栏还原成 /，不留备份历史 */
export function goRoot() {
  if (normalizePath(window.location.pathname) !== '/') {
    window.history.pushState({ gravityRoute: 'home' }, '', '/');
  }
}
