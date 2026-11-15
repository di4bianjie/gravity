import { useEffect, useRef, useState } from 'react';
import { LOADING_META, LOADING_NOTES } from './copy.js';

/**
 * 载入层：把「等」这件事讲清楚。
 * 进度不是假的百分比——场景没就绪就停在 90%，只有真的点亮了才走到 100%。
 */
export default function Loading({ ready, failed, mode, onDone }) {
  const [progress, setProgress] = useState(0.04);
  const [note, setNote] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const readyRef = useRef(ready || failed);
  readyRef.current = ready || failed;
  const failedRef = useRef(failed);
  failedRef.current = failed;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t0 = performance.now();
    let finish;
    const id = window.setInterval(() => {
      const seconds = (performance.now() - t0) / 1000;
      if (readyRef.current && seconds > 1.35) {
        window.clearInterval(id);
        setProgress(1);
        setLeaving(true);
        finish = window.setTimeout(() => doneRef.current?.(), 780);
        return;
      }
      setProgress((p) => Math.min(0.9, p + (0.9 - p) * 0.055 + 0.003));
    }, 90);

    return () => {
      window.clearInterval(id);
      if (finish) window.clearTimeout(finish);
    };
  }, []);

  useEffect(() => {
    if (progress >= 0.9) return undefined;
    const id = window.setInterval(() => {
      setNote((n) => Math.min(LOADING_NOTES.length - 1, n + 1));
    }, 1400);
    return () => window.clearInterval(id);
  }, [progress >= 0.9]); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = Math.round(progress * 100);
  const current = failedRef.current
    ? '三维场景未能加载，请使用下方入口进入。'
    : progress >= 1
      ? '场景已就绪。'
      : LOADING_NOTES[note];

  return (
    <div
      className={`loader${leaving ? ' loader--done' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="loader__grid" aria-hidden="true" />

      <svg className="loader__dial" viewBox="0 0 320 320" aria-hidden="true">
        <circle cx="160" cy="160" r="150" className="loader__ring loader__ring--outer" />
        <circle cx="160" cy="160" r="112" className="loader__ring" />
        <circle cx="160" cy="160" r="74" className="loader__ring" />
        <circle cx="160" cy="160" r="36" className="loader__ring" />
        <line x1="160" y1="4" x2="160" y2="316" className="loader__axis" />
        <line x1="4" y1="160" x2="316" y2="160" className="loader__axis" />
        {[0, 45, 90, 135].map((deg) => (
          <line
            key={deg}
            x1="160"
            y1="10"
            x2="160"
            y2="24"
            className="loader__tick"
            transform={`rotate(${deg} 160 160)`}
          />
        ))}
        <g className="loader__sweep">
          <path d="M160 160 L160 8 A152 152 0 0 1 268 52 Z" className="loader__wedge" />
          <line x1="160" y1="160" x2="160" y2="8" className="loader__needle" />
        </g>
        <circle cx="160" cy="160" r="3" className="loader__core" />
      </svg>

      <div className="loader__inner">
        <span className="loader__word" aria-label={LOADING_META.word}>
          {LOADING_META.word.split('').map((letter, i) => (
            <i key={`${letter}-${i}`} style={{ animationDelay: `${i * 70}ms` }} aria-hidden="true">
              {letter}
            </i>
          ))}
        </span>
        <span className="loader__sub">{LOADING_META.sub}</span>

        <div
          className="loader__meter"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <i style={{ width: `${pct}%` }} />
        </div>

        <div className="loader__row">
          <span className="loader__note">{current}</span>
          <span className="loader__pct">{String(pct).padStart(3, '0')}</span>
        </div>

        <span className="loader__tip">{LOADING_META.tip}</span>
      </div>

      <div className="loader__foot">
        <span>东南大学 · 校园学术交流平台</span>
        <span>{mode === 'live' ? 'LIVE · /api/v1' : 'MOCK · 模拟数据'}</span>
      </div>
    </div>
  );
}
