/**
 * 请求层：一处负责超时、取消、401 与响应形状检查。
 * 页面组件不直接调用 fetch。
 */

import { ApiError } from './errors.js';

export function createHttp({ onExpired = () => {}, timeout = 6000, base = '' } = {}) {
  let token = '';

  async function request(path, { method = 'GET', body, signal } = {}) {
    const captured = token;
    const controller = new AbortController();
    let timedOut = false;

    const cancel = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);

    try {
      const headers = {};
      // TODO(B/E)：正式认证头尚未冻结，此处沿用占位写法，确认后只改这一行。
      if (captured) headers.Authorization = `Bearer ${captured}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      const response = await fetch(base + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store'
      });

      if (!response.ok) {
        if (response.status === 401 && captured && token === captured) {
          token = '';
          onExpired();
        }
        throw new ApiError(
          `请求被拒绝（HTTP ${response.status}）`,
          response.status,
          'http'
        );
      }

      if (response.status === 204) return null;

      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new ApiError('成功响应不是 JSON', 0, 'contract');
      }

      try {
        return await response.json();
      } catch {
        throw new ApiError('响应不是可解析的 JSON', 0, 'contract');
      }
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (timedOut) throw new ApiError('等待超时，结果可能未知', 0, 'timeout');
      if (error instanceof ApiError) throw error;
      throw new ApiError('网络请求失败，无法确认服务器结果', 0, 'network');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  return {
    request,
    setToken(value) {
      token = value;
    },
    snapshot() {
      return token;
    },
    clear(expected = token) {
      if (token === expected) token = '';
    }
  };
}
