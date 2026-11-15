import { useEffect } from 'react';
import TagRadar from './TagRadar.jsx';

/**
 * 靠近提醒：两名用户兴趣相似度超阈值且物理靠近时弹出
 *
 * 真实链路（后端判定后这里才被打开）：
 *   设备/后端检测到 PAIR_BEEP → 前端收到匹配成功 → 下发 BEEP 指令 + 弹这个窗
 * 现在由 mock 触发（雷达页的「模拟靠近」按钮），走的是同一套 UI。
 */
export default function NearAlert({ peer, dims, onClose, onOpen, onMute }) {
  // Esc 关闭：弹窗出现时用户最可能想按的就是这个
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!peer) return null;

  const compare = peer.dims || null;

  return (
    <div className="nealr" role="dialog" aria-modal="true" aria-label="发现学术同好">
      <div className="nealr__veil" onClick={onClose} aria-hidden="true" />
      <section className="nealr__card">
        <header className="nealr__head">
          <span className="nealr__pulse" aria-hidden="true" />
          <span className="nealr__kicker">靠近提醒 · 设备已蜂鸣</span>
          <button className="nealr__x" type="button" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>

        <h2 className="nealr__title">
          发现一位学术同好
        </h2>

        <div className="nealr__who">
          <span className="nealr__face" aria-hidden="true">
            {peer.nickname.slice(0, 1)}
          </span>
          <span>
            <b>{peer.nickname}</b>
            <em>{peer.department}</em>
          </span>
          <span className="nealr__score mono">{peer.score.toFixed(4)}</span>
        </div>

        <TagRadar dims={dims} compare={compare} height={230} />

        <p className="nealr__reason">{peer.reason}</p>

        <footer className="nealr__acts">
          <button className="btn btn--primary btn--sm" type="button" onClick={onOpen}>
            查看资料
            <span className="arrow" aria-hidden="true">
              →
            </span>
          </button>
          <button className="btn btn--quiet btn--sm" type="button" onClick={onMute}>
            关闭靠近提醒
          </button>
        </footer>

        <p className="nealr__note">
          提醒由后端或设备侧判定「相似 + 靠近」后发给网页，前端不做距离计算。
        </p>
      </section>
    </div>
  );
}
