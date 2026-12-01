/**
 * 一键检查「前端能不能连上后端」。
 *
 * 用法（在 web 目录下）：双击「检查后端.bat」，或者
 *     node check-env.mjs
 *
 * 它会做三件事：
 *   1. 看 web/.env.local 里有没有写后端地址，没有就帮你建一个；
 *   2. 用项目自带的 tools/check-api.mjs 把后端逐项查一遍；
 *   3. 告诉你下一步该做什么。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WEB = process.cwd();
const ENV = path.join(WEB, '.env.local');
const DEFAULT_BASE = 'http://127.0.0.1:8000';

const line = (s = '') => console.log(s);
const title = (s) => { line(); line('='.repeat(52)); line(s); line('='.repeat(52)); };

title('第一步：看配置（web/.env.local）');

let base = '';
if (fs.existsSync(ENV)) {
  const text = fs.readFileSync(ENV, 'utf8');
  const m = text.match(/^\s*VITE_API_BASE\s*=\s*(.*)$/m);
  base = (m?.[1] || '').trim().replace(/^["']|["']$/g, '');
  line('已找到 .env.local');
  line(base ? `  后端地址：${base}` : '  但 VITE_API_BASE 是空的 —— 开发态会走同源代理（默认 127.0.0.1:8000）');
} else {
  line('还没有 .env.local，我帮你建一个（内容可以随时改）');
  fs.writeFileSync(
    ENV,
    [
      '# 后端地址：只填协议+IP+端口，不要带 /api/v1',
      '# 后端在自己电脑上就保持 127.0.0.1；在同学电脑上就换成那台机器的 IP',
      `VITE_API_BASE=${DEFAULT_BASE}`,
      ''
    ].join('\n'),
    'utf8'
  );
  base = DEFAULT_BASE;
  line(`  已写入：VITE_API_BASE=${DEFAULT_BASE}`);
}

const target = base || DEFAULT_BASE;
if (/\/api\/v1/.test(target)) {
  line();
  line('⚠ .env.local 里的地址带了 /api/v1，这是多余的，前端会自己加。请改成只留 http://IP:端口');
}
line();
line(`接下来检查这个地址：${target}`);

title('第二步：逐项体检（共五项）');
if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(target)) {
  line('（地址是本机，检查工具里那句「不在同一网段」的提示可以忽略）');
}
const checker = path.join(WEB, 'tools', 'check-api.mjs');
if (!fs.existsSync(checker)) {
  line('找不到 tools/check-api.mjs —— 说明这个文件没放到 web 目录下。');
  line('把「检查后端.bat」和 check-env.mjs 一起放进 web\\ 再双击。');
  process.exit(1);
}
const run = spawnSync(process.execPath, [checker, '--base', target, '--origin', 'http://127.0.0.1:5180'], {
  stdio: 'inherit'
});

title('第三步：下一步做什么');
if (run.status === 0) {
  line('后端通了。现在做这三件事：');
  line('  1. 双击「接后端.bat」，或者在这里运行：npm run dev:live');
  line('  2. 浏览器打开 http://127.0.0.1:5180 ，注册一个新账号');
  line('  3. 刷新页面，还认得你 = 真的接上了');
} else {
  line('后端还没通。按上面标 ✗ 的那几项，对照下面处理：');
  line('  ✗ 连不上 / ECONNREFUSED → 后端没启动，或者地址写错');
  line('  ✗ 只在本机能开 → 后端绑了 127.0.0.1，让后端改成 0.0.0.0');
  line('  ✗ CORS                 → 让后端把 http://127.0.0.1:5180 加进允许列表');
  line('  ✗ 404                  → 端口对了但路径不对，问后端 /api/v1 前缀和路由');
  line();
  line('这一步卡住不用自己猜：把上面整段输出截图发我。');
}
line();
