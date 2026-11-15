/**
 * 正式接口适配器（live）：/api/v1
 *
 * 基线已定义：雷达节点字段、约两秒更新、/api/v1 前缀。
 * 尚未冻结：认证头、包装结构、last_seen 的时间编码、错误语义。
 * 因此这里集中放置「待确认常量」，确认后只改这一个文件，页面不动。
 */

import { createHttp } from './http.js';
import { readRadar, toMillis } from './contract.js';

// 待 B/E 确认：时间编码（'ms' | 's'）与响应包装
const TIME_UNIT = 'ms';
const unwrap = (payload) => (payload && payload.data !== undefined ? payload.data : payload);

export function createLiveApi({ onExpired } = {}) {
  const http = createHttp({ onExpired });
  const get = (path, signal) => http.request('/api/v1' + path, { signal });
  const send = (path, body, method = 'POST') =>
    http.request('/api/v1' + path, { method, body });

  return {
    mode: 'live',

    async radar(signal) {
      const payload = unwrap(await get('/radar/nodes', signal));
      const nodes = readRadar(payload);
      return nodes.map((node) => ({
        ...node,
        last_seen: toMillis(node.last_seen, TIME_UNIT)
      }));
    },

    async questions(query = '', signal) {
      const data = unwrap(await get(`/questions?q=${encodeURIComponent(query)}`, signal));
      return Array.isArray(data) ? data : data?.items || [];
    },

    async answers(qid, signal) {
      const data = unwrap(await get(`/questions/${encodeURIComponent(qid)}/answers`, signal));
      return Array.isArray(data) ? data : data?.items || [];
    },

    ask: (body) => send('/questions', { body }),
    answer: (qid, body) => send(`/questions/${encodeURIComponent(qid)}/answers`, { body }),
    me: (signal) => get('/me', signal),
    saveProfile: (body) => send('/me', body, 'PUT'),

    async search(query, signal) {
      const data = unwrap(await send('/ai/search', { query }, 'POST'));
      return Array.isArray(data) ? data : data?.results || [];
    },

    setToken: http.setToken,
    clearToken: http.clear
  };
}
