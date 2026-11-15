/**
 * 两秒节拍：首次立即请求，之后每 2000ms 一次。
 * - busy：上一次还没结束就跳过本轮，避免请求堆积
 * - stopped：已离开页面的订阅不再写回状态
 * - AbortController：卸载时取消进行中的请求
 */

export function startPolling({
  load,
  onState,
  onExpired = () => {},
  interval = 2000,
  setEvery = setInterval,
  clearEvery = clearInterval,
  now = () => Date.now()
}) {
  let stopped = false;
  let busy = false;
  let controller;
  let timer;

  async function tick() {
    if (stopped || busy) return;
    busy = true;
    controller = new AbortController();

    try {
      const nodes = await load(controller.signal);
      if (stopped) return;
      onState({
        phase: nodes.length ? 'ready' : 'empty',
        nodes,
        checkedAt: now(),
        message: ''
      });
    } catch (error) {
      if (stopped || error?.name === 'AbortError') return;
      const expired = error.status === 401;
      onState({
        phase: expired ? 'expired' : 'error',
        nodes: [],
        checkedAt: null,
        message: error.message || '扫描失败'
      });
      if (expired) {
        stopped = true;
        clearEvery(timer);
        onExpired();
      }
    } finally {
      busy = false;
    }
  }

  onState({ phase: 'loading', nodes: [], checkedAt: null, message: '' });
  timer = setEvery(tick, interval);
  void tick();

  return () => {
    stopped = true;
    clearEvery(timer);
    controller?.abort();
  };
}
