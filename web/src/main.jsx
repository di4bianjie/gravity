import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './style.css';

/**
 * 顶层错误边界：任何一个页面组件抛异常，只把这一块换成可恢复的提示，
 * 而不是让整个 React 树卸载、屏幕上只剩一片黑。
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false, detail: '' };
  }

  static getDerivedStateFromError(error) {
    return { failed: true, detail: error?.message || '' };
  }

  componentDidCatch(error) {
    // 打印到控制台便于排查，但不影响用户看到的内容
    console.error('[Gravity] 页面渲染出错：', error);
  }

  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          style={{
            minHeight: '60vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            padding: 32,
            textAlign: 'center',
            fontFamily: 'var(--font-sans, system-ui, sans-serif)',
            color: '#2C2C2A'
          }}
        >
          <h2 style={{ fontSize: 18, fontWeight: 500, margin: 0 }}>这个页面刚刚出了点状况</h2>
          <p style={{ fontSize: 13, color: '#5F5E5A', margin: 0, maxWidth: 420, lineHeight: 1.7 }}>
            其他页面不受影响。可以点下面的按钮回到实验室，或刷新重试。
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={() => {
                this.setState({ failed: false, detail: '' });
                window.location.hash = '';
                window.location.reload();
              }}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: '0.5px solid #5F5E5A',
                background: 'transparent',
                cursor: 'pointer',
                fontSize: 13
              }}
            >
              刷新页面
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ failed: false, detail: '' });
                window.location.href = window.location.pathname + (window.location.search || '');
              }}
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: '0.5px solid #185FA5',
                background: '#185FA5',
                color: '#fff',
                borderColor: '#185FA5',
                cursor: 'pointer',
                fontSize: 13
              }}
            >
              回到实验室
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

let mode = import.meta.env.VITE_DATA_MODE || 'mock';
// 正式产物绝不允许退化成浏览器内假数据；开发态保留 mock 供离线演示。
if (import.meta.env.PROD && mode !== 'live') {
  mode = 'live';
}
const root = createRoot(document.getElementById('root'));

root.render(
  <React.StrictMode>
    <ErrorBoundary>
      {['mock', 'live'].includes(mode) ? (
        <App mode={mode} />
      ) : (
        <p role="alert">
          未知数据模式。请设置 mock 或 live，不能假定已接入正式 API。
        </p>
      )}
    </ErrorBoundary>
  </React.StrictMode>
);
