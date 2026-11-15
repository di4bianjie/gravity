import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
  return {
    name: 'gravity-deep-links',
    apply: 'build',
    closeBundle() {
      const outDir = join(process.cwd(), 'dist');
      const html = readFileSync(join(outDir, 'index.html'), 'utf8');
      for (const name of DEEP_LINKS) {
        mkdirSync(join(outDir, name), { recursive: true });
        writeFileSync(join(outDir, name, 'index.html'), html);
      }
    }
  };
}

// 数据模式由 VITE_DATA_MODE 决定：mock（浏览器内模拟）| live（正式 /api/v1）
// 正式接口前缀 /api/v1 由 B 提供；开发代理目标已按 2026-11-15 会议决定定为 8000。
// 若 B 临时换端口，只设 GRAVITY_API_TARGET，不改此文件。
export default defineConfig({
  plugins: [react(), deepLinkPages()],
  server: {
    port: 5180,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/api/v1': {
        target: process.env.GRAVITY_API_TARGET || 'http://127.0.0.1:8000',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200
  }
});
