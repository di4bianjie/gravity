import { useEffect, useState } from 'react';
import { startPolling } from './polling.js';

/**
 * 雷达订阅：两秒节拍由 polling.js 统一负责。
 * nonce 变化时重新建立订阅，用于切换演示场景后立即重新扫描。
 */
export function useRadar(api) {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState({
    phase: 'loading',
    nodes: [],
    checkedAt: null,
    message: ''
  });

  useEffect(() => {
    return startPolling({
      load: (signal) => api.radar(signal),
      onState: setResult
    });
  }, [api, nonce]);

  return { ...result, rescan: () => setNonce((n) => n + 1) };
}
