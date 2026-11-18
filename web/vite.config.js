import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

/**
 * /login、/register、/radar 等在线上是深链接，而托管只做精确文件匹配，不会回退到
 * index.html。构建完把 index.html 复制成 <name>/index.html，这样直接打开（或刷新）
 * 命中的是真实文件，不是 404。地址栏保持不变，前端读路径就能切到对应页面。
 *
 * chat 特殊：/chat/:userId 的 id 是动态的，没法逐个预生成。给它一个兜底文件
 * dist/chat/index.html —— 托管通常会把 /chat/xxx 这种更深一层且不存在的路径
 * 归到最近的目录索引，前端再从地址栏解析 id。
 */
const DEEP_LINKS = ['login', 'register', 'radar', 'tag-setting', 'preferences', 'friends', 'chat'];

function deepLinkPages() {
  let outDir = 'dist';
  let root = process.cwd();
  return {
    name: 'gravity-deep-links',
    apply: 'build',
    // 取实际配置而不是写死 dist：有人改了 build.outDir（比如 --outDir）时，
    // 写死会在打包成功后抛 ENOENT，看起来像构建失败，其实是这一步找错目录。
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    closeBundle() {
      const dir = isAbsolute(outDir) ? outDir : resolve(root, outDir);
      let html;
      try {
        html = readFileSync(join(dir, 'index.html'), 'utf8');
      } catch {
        console.warn(`[gravity-deep-links] 没找到 ${join(dir, 'index.html')}，跳过深链接副本`);
        return;
      }
      for (const name of DEEP_LINKS) {
        mkdirSync(join(dir, name), { recursive: true });
        writeFileSync(join(dir, name, 'index.html'), html);
      }
    }
  };
}

// 数据模式由 VITE_DATA_MODE 决定：mock（浏览器内模拟）| live（正式 /api/v1）
//
// live 且 VITE_API_BASE 留空时，前端请求同源 /api/v1，由这里的代理转到后端，
// 本机调试因此不需要处理跨域。要和另一台电脑的后端联调，把 .env.local 的
// VITE_API_BASE 写成 http://后端IP:8000（此种情况不经过代理）。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.GRAVITY_API_TARGET || 'http://127.0.0.1:8000';

  return {
    plugins: [react(), deepLinkPages()],
    server: {
      port: 5180,
      strictPort: true,
      host: '127.0.0.1',
      proxy: {
        '/api/v1': {
          target,
          changeOrigin: true
        }
      }
    },
    build: {
      outDir: 'dist',
      chunkSizeWarningLimit: 1200
    }
  };
});
