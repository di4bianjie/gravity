import { useEffect } from 'react';
import TagRadar from './TagRadar.jsx';
import { typeMeta, typeOf } from './matchTypes.js';

/**
 * 靠近提醒：雷达里出现了「分数够高、之前没提醒过」的人时弹一张卡。
 *
 * 判定完全在后端：前端只是轮询 /api/v1/radar，看 nodes 里有没有新面孔，
 * 不做距离计算、不接蓝牙。灯和网页是两条独立链路 —— 板子的 LED 由 A 板
 * 按后端 feedback 自己闪，网页这张卡可能早一步也可能晚一步，不同步是正常的。
 *
 * 触发条件写在 App.jsx 的 ALERT_MIN_SCORE / ALERT_COOLDOWN / ALERT_GAP 三个常量上。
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
          {/* 硬件没有蜂鸣器：真实反馈是 A 板的 LED 闪烁；演示节点更不能写成「设备已响应」 */}
          <span className="nealr__kicker">
            {peer.demo ? '靠近提醒 · 演示数据' : '靠近提醒 · 设备指示灯已亮'}
          </span>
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
            <em className={`mtype mtype--${typeOf(peer)}`}>{typeMeta(typeOf(peer)).badge}</em>
            {peer.department ? <em>{peer.department}</em> : null}
          </span>
          <span className="nealr__score mono" title="相似度，0–1">
            {peer.score.toFixed(2)}
          </span>
        </div>

        <TagRadar dims={dims} compare={compare} height={230} />

        <p className="nealr__reason">{peer.reason}</p>
        <p className="nealr__note">
          这一类是「{typeMeta(typeOf(peer)).title}」：{typeMeta(typeOf(peer)).why}
          {peer.need ? ` 你在找「${peer.need}」。` : ''}
        </p>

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
          匹配由后端判定，网页只读 <code>/api/v1/radar</code>，不做距离计算。
          设备灯与网页是两条独立链路，先后不一致属于正常现象。
        </p>
      </section>
    </div>
  );
}
