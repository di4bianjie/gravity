/**
 * 两秒节拍：首次立即请求，之后按 interval 一次。
 * - busy：上一次还没结束就跳过本轮，避免请求堆积
 * - stopped：已离开页面的订阅不再写回状态
 * - AbortController：卸载时取消进行中的请求
 *
 * load 可以回两种形状：
 *   1. 节点数组（mock 适配器）
 *   2. { nodes, demo, demoNotice, ttl }（正式后端，需按 ttl 调整下一轮间隔）
 * 页面拿到的 state 里始终有 nodes，另有 meta 供角标使用。
 */

export function startPolling({
  load,
  onState,
  onExpired = () => {},
  interval = 2000,
  nextDelay = () => interval,
  setEvery = setTimeout,
  clearEvery = clearTimeout,
  now = () => Date.now()
}) {
  let stopped = false;
  let busy = false;
  let controller;
  let timer;

  function normalize(payload) {
    if (Array.isArray(payload)) return { nodes: payload, meta: {} };
    return {
      nodes: Array.isArray(payload?.nodes) ? payload.nodes : [],
      meta: payload || {}
    };
  }

  function schedule(ms) {
    clearEvery(timer);
    timer = setEvery(tick, ms);
  }

  async function tick() {
    if (stopped || busy) return;
    busy = true;
    controller = new AbortController();

    try {
      const { nodes, meta } = normalize(await load(controller.signal));
      if (stopped) return;
      onState({
        phase: nodes.length ? 'ready' : 'empty',
        nodes,
        meta,
        checkedAt: now(),
        message: ''
      });
      schedule(nextDelay(meta));
    } catch (error) {
      if (stopped || error?.name === 'AbortError') return;
      const expired = error.status === 401;
      onState({
        phase: expired ? 'expired' : 'error',
        nodes: [],
        meta: {},
        checkedAt: null,
        message: error.message || '扫描失败'
      });
      if (expired) {
        stopped = true;
        clearEvery(timer);
        onExpired();
        return;
      }
      schedule(interval);
    } finally {
      busy = false;
    }
  }

  onState({ phase: 'loading', nodes: [], meta: {}, checkedAt: null, message: '' });
  void tick();

  return () => {
    stopped = true;
    clearEvery(timer);
    controller?.abort();
  };
}
