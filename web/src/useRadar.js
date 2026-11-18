import { useEffect, useState } from 'react';
import { startPolling } from './polling.js';

/**
 * 雷达订阅：节拍由 polling.js 统一负责。
 * 正式后端按 ttl 决定下一轮（空结果 5 秒、有节点 2 秒）；mock 固定 2 秒。
 * nonce 变化时重新建立订阅，用于切换演示场景后立即重新扫描。
 */
export function useRadar(api) {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState({
    phase: 'loading',
    nodes: [],
    meta: {},
    checkedAt: null,
    message: ''
  });

  useEffect(() => {
    return startPolling({
      load: (signal) => api.radar(signal),
      onState: setResult,
      nextDelay: (meta) =>
        api.mode === 'live' && typeof api.pollDelay === 'function'
          ? api.pollDelay({ ttl_seconds: meta?.ttl ?? 0 })
          : 2000
    });
  }, [api, nonce]);

  return { ...result, rescan: () => setNonce((n) => n + 1) };
}
