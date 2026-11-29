import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './style.css';

let mode = import.meta.env.VITE_DATA_MODE || 'mock';
// 正式产物绝不允许退化成浏览器内假数据；开发态保留 mock 供离线演示。
if (import.meta.env.PROD && mode !== 'live') {
  mode = 'live';
}
const root = createRoot(document.getElementById('root'));

root.render(
  <React.StrictMode>
    {['mock', 'live'].includes(mode) ? (
      <App mode={mode} />
    ) : (
      <p role="alert">
        未知数据模式。请设置 mock 或 live，不能假定已接入正式 API。
      </p>
    )}
  </React.StrictMode>
);
