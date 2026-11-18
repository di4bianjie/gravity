/**
 * 后端连通性体检。
 *
 * 存在的理由：联调时最常见的一句话是「我这边打不开」，但原因至少有四种——
 * 服务没起、只绑了 127.0.0.1、端口不对、CORS 没放行前端 origin。这几种在浏览器里
 * 表现一样，在命令行里不一样，所以一次全查清楚，再决定要不要改代码。
 *
 * 用法：
 *   node tools/check-api.mjs --base http://10.198.119.17:8000
 *   node tools/check-api.mjs --base http://10.198.119.17:8000 --origin http://127.0.0.1:5180
 *   node tools/check-api.mjs --base http://10.198.119.17:8000 --wait     # 一直等，直到后端起来
 *
 * 只读，不写任何数据。
 */

import { networkInterfaces } from 'node:os';

const args = process.argv.slice(2);
const value = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const raw = value('base', 'http://127.0.0.1:8000');
const origin = value('origin', 'http://127.0.0.1:5180');
const wait = args.includes('--wait');
const interval = Number(value('interval', '5'));

let base;
try {
  const url = new URL(raw);
  if (url.pathname !== '/' || url.search || url.hash) {
    console.error(`✗ 地址只能是 origin，不要带路径：${raw}`);
    console.error(`  正确写法：${url.origin}`);
    process.exit(1);
  }
  base = url.origin;
} catch {
  console.error(`✗ 地址格式不对：${raw}`);
  process.exit(1);
}

const results = [];
const add = (ok, title, detail = '') => {
  results.push({ ok, title, detail });
  console.log(`${ok ? '✓' : '✗'} ${title}${detail ? `\n    ${detail}` : ''}`);
};

async function get(path, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(`${base}${path}`, { headers, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

// --wait：对方说「等我启动服务你再测」时用。省得人肉反复敲命令。
if (wait) {
  console.log(`等后端起来：${base}/api/v1/health（每 ${interval} 秒一次，Ctrl+C 停）`);
  let attempt = 0;
  for (;;) {
    attempt += 1;
    let ok = false;
    try {
      const response = await fetch(`${base}/api/v1/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000)
      });
      ok = response.ok;
    } catch {
      ok = false;
    }
    if (ok) {
      console.log(`✓ 第 ${attempt} 次探测通了\n`);
      break;
    }
    console.log(`… 第 ${attempt} 次没通（${new Date().toLocaleTimeString('zh-CN')}）`);
    await new Promise((r) => setTimeout(r, interval * 1000));
  }
}

const targetHost = new URL(base).hostname;
const locals = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);
const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(targetHost);
const same24 =
  isIp &&
  locals.some((ip) => ip.split('.').slice(0, 3).join('.') === targetHost.split('.').slice(0, 3).join('.'));

console.log(`体检目标：${base}    前端 origin：${origin}`);
console.log(`本机 IPv4：${locals.join(' / ') || '（没找到）'}`);
if (isIp && !same24) {
  console.log(
    `⚠ 本机与 ${targetHost} 不在同一 /24 网段。内网 IP 通常跨不了网段，` +
      `先确认两边连的是同一个网络（校园网 / 同一个手机热点）。`
  );
}
console.log('');

/* 1 服务是否活着，版本对不对 */
let health = null;
try {
  const response = await get('/api/v1/health');
  const text = await response.text();
  try {
    health = JSON.parse(text);
  } catch {
    add(false, 'health 返回的不是 JSON', text.slice(0, 120));
  }
  if (health) {
    const versionOk = health.version === '0.3.0';
    add(
      response.ok && health.status === 'ok',
      `服务在线，version=${health.version ?? '缺失'}`,
      versionOk ? '' : '版本不是 0.3.0，接口形状可能和前端预期不同，先和后端确认'
    );
  }
} catch (error) {
  const code = error?.cause?.code || error?.code || '';
  if (error.name === 'AbortError') {
    add(
      false,
      '连接超时',
      '三种可能：服务没起、防火墙挡了 8000、或者你和后端不在同一个网络里（内网 IP 出不了校园网）'
    );
  } else if (String(code).includes('ECONNREFUSED')) {
    add(false, '连接被拒绝', '端口上没有服务：检查后端是否启动、端口是否 8000');
  } else {
    add(false, '连不上', `${code || error.message}；若是另一台电脑，确认后端绑的是 0.0.0.0 而不是 127.0.0.1`);
  }
}

/* 2 CORS 预检：浏览器真正会先发的那一个请求 */
try {
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    },
    cache: 'no-store'
  });
  const allow = response.headers.get('access-control-allow-origin');
  if (!allow) {
    add(false, 'CORS 预检没有返回 Allow-Origin', '后端没把前端 origin 加进白名单，浏览器会直接拦掉所有请求');
  } else if (allow !== '*' && allow !== origin) {
    add(false, `CORS 放行的是 ${allow}，不是 ${origin}`, `把 ${origin} 加进 GRAVITY_ALLOWED_ORIGINS 后重启后端`);
  } else {
    add(true, `CORS 放行 ${allow}`);
  }
} catch (error) {
  add(false, 'CORS 预检请求失败', error.message);
}

/* 3 受保护接口是否按规矩回 401，而不是 500 或 404 */
try {
  const response = await get('/api/v1/me');
  const ok = response.status === 401;
  add(
    ok,
    `未带令牌访问 /me 返回 ${response.status}`,
    ok ? '' : '期望 401。若是 404，说明后端版本或前缀不对；若是 500，是后端问题'
  );
} catch (error) {
  add(false, '/me 不可达', error.message);
}

/* 4 查重接口：注册页每次失焦都会打它，路径错了会一直 404 */
try {
  const response = await get('/api/v1/users/check?username=__probe__');
  const body = await response.json().catch(() => null);
  const ok = response.ok && body && typeof body.username === 'boolean';
  add(ok, '查重接口返回 {username: boolean}', ok ? '' : `实际返回 ${response.status} ${JSON.stringify(body).slice(0, 80)}`);
} catch (error) {
  add(false, '查重接口不可达', error.message);
}

/* 5 雷达：预览模式至少要知道它是空还是有节点 */
try {
  const response = await get('/api/v1/radar');
  add(response.status === 401, `未带令牌访问 /radar 返回 ${response.status}`, response.status === 401 ? '' : '期望 401');
} catch (error) {
  add(false, '/radar 不可达', error.message);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length) {
  console.log('\n结论：先解决上面标 ✗ 的项，再去页面里注册。');
  console.log('前四项都通过后，这样起前端：');
  console.log(`  echo "VITE_API_BASE=${base}" > .env.local`);
  console.log('  npm run dev:live');
  process.exitCode = 1;
} else {
  console.log(`\n结论：后端可用。写配置后启动：`);
  console.log(`  echo "VITE_API_BASE=${base}" > .env.local`);
  console.log('  npm run dev:live');
}
