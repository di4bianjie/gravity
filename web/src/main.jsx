import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './style.css';

const mode = import.meta.env.VITE_DATA_MODE || 'mock';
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
