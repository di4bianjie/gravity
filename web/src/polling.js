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
  // 最近一次成功的结果。偶发 401 / 网络抖动只是"这一轮没读到新数据"，
  // 不该把页面清空成"节点 0"，也不该让用户下线 —— 继续展示上一轮并自动重试。
  let lastGood = null;
  let failures = 0;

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
      failures = 0;
      lastGood = { nodes, meta, checkedAt: now() };
      onState({ phase: nodes.length ? 'ready' : 'empty', ...lastGood, message: '' });
      schedule(nextDelay(meta));
    } catch (error) {
      if (stopped || error?.name === 'AbortError') return;
      // 401 与普通网络错误一视同仁：保留已有结果、标记 retrying、稍后自动再来。
      // 本地登录态是否过期由 App 层按时间判断，轮询层不再负责踢人。
      failures += 1;
      const shown = lastGood || { nodes: [], meta: {}, checkedAt: null };
      // 后端约定节点 TTL 60 秒：连续轮询失败时，上一轮读到的节点
      // 超过 TTL 就当作过期清掉，不能一直挂在雷达上冒充「附近有人」。
      // 401 也应清：登录态失效后旧节点没有意义，重登录后下一轮会重新拉取。
      const ttlMs = Number(shown.meta?.ttl_seconds ?? shown.meta?.ttl) * 1000;
      const staleMs = ttlMs > 0 ? ttlMs : 60000;
      const age = shown.checkedAt ? now() - shown.checkedAt : Infinity;
      const expired = age > staleMs;
      const nodes = expired ? [] : (Array.isArray(shown.nodes) ? shown.nodes : []);
      onState({
        phase: expired ? 'empty' : 'retrying',
        nodes,
        meta: shown.meta || {},
        checkedAt: expired ? null : shown.checkedAt,
        message: expired ? '扫描已中断，等待重新连接' : ''
      });
      if (expired) lastGood = null;
      const backoff = Math.min(interval * 2 ** Math.min(failures, 2), 8000);
      schedule(backoff);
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
