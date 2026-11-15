/**
 * A 板的替身：按 `POST /api/v1/device/events` 的约定往上报观测。
 *
 * 用途有三个：
 *   1. 板子还没上桌时，先验证「上报 → 后端 → 网页」这条链路；
 *   2. 给 A 的固件一个能对照的最小实现（HTTP 部分就这二十行）；
 *   3. 演示时当提词器：一条命令就能让雷达上出现人。
 *
 * 用法：
 *   node tools/device-sim.mjs --device <我的 device_token> --beacon <对方的 beacon_token>
 *   node tools/device-sim.mjs --device xxx --beacon a,b,c --rssi -62 --interval 2000
 *   node tools/device-sim.mjs --device xxx --beacon yyy --once
 *
 * 令牌从桩服务的启动日志里抄，或者 GET /api/v1/me 里也有。
 */

const args = process.argv.slice(2);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const base = value('base', 'http://127.0.0.1:8000').replace(/\/+$/, '');
const device = value('device', '');
const beacons = value('beacon', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const rssi = Number(value('rssi', '-60'));
const interval = Number(value('interval', '2000'));
const once = flag('once');

if (!device || !beacons.length) {
  console.error('缺参数。示例：');
  console.error('  node tools/device-sim.mjs --device <device_token> --beacon <beacon_token>');
  process.exit(1);
}

async function post() {
  const body = {
    events: beacons.map((beacon_token) => ({
      beacon_token,
      rssi,
      // 板子上的时间戳（毫秒）；后端用自己收到的时间算 TTL，这个只作参考
      ts: Date.now()
    }))
  };
  try {
    const response = await fetch(`${base}/api/v1/device/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': device },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error(`✗ ${response.status}`, data?.error?.message || data);
      return false;
    }
    console.log(
      `✓ accepted=${data.accepted} match=${data.match_count} led=${data.feedback?.led} ttl=${data.ttl_seconds}s`
    );
    return true;
  } catch (error) {
    console.error('✗ 连不上后端：', error.message);
    return false;
  }
}

if (once) {
  await post();
} else {
  console.log(`上报 ${beacons.length} 个 beacon，每 ${interval}ms 一次，Ctrl+C 停`);
  await post();
  setInterval(post, interval);
}
