import { useEffect, useState } from 'react';

/** 介绍看完后的邀请卡：问一次，不追着问 */
export default function Offer({ onStart, onSkip }) {
  const [in_, setIn] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setIn(true), 220);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div className="offer" role="dialog" aria-modal="true" aria-labelledby="offer-title">
      <div className={`offer__card${in_ ? ' is-in' : ''}`}>
        <span className="offer__kicker">
          <i aria-hidden="true" />
          操作引导 · 约 40 秒
        </span>
        <h2 id="offer-title">是否开始一次操作引导？</h2>
        <p>
          共六步。首步说明流程，其后依次是转动视角、悬停器物、进入雷达页、
          选择节点、阅读详情；每步先演示一次，再由你完成。
        </p>
        <div className="offer__actions">
          <button className="btn btn--primary" type="button" onClick={onStart}>
            开始引导
            <span className="arrow" aria-hidden="true">
              →
            </span>
          </button>
          <button className="btn btn--ghost" type="button" onClick={onSkip}>
            跳过，自行浏览
          </button>
        </div>
        <span className="offer__foot">随时可以在右上角的「?」里重新播放。</span>
      </div>
    </div>
  );
}
