import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Brand } from '../Common.jsx';
import { INTRO_SECTIONS } from './copy.js';

/**
 * 网站介绍：整屏分站，GSAP 负责两件事——
 *   1. 卡片与句子的入场（stagger）；
 *   2. 把三维镜头推到对应物件上（focusOn）。
 * 没有滚动轨道，也不需要滚轮：一站一屏，点「下一站」或按 → 就走。
 */
export default function Intro({ onDone, sceneRef, sceneReady }) {
  const [index, setIndex] = useState(0);
  const cardRef = useRef(null);
  const layerRef = useRef(null);
  const busy = useRef(false);
  const section = INTRO_SECTIONS[index];
  const last = index === INTRO_SECTIONS.length - 1;
  const first = index === 0;

  // 整体入场
  useLayoutEffect(() => {
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '.intro__top, .intro__rail, .intro__foot',
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.7, stagger: 0.08, ease: 'power2.out', delay: 0.1 }
      );
    }, layerRef);
    return () => ctx.revert();
  }, []);

  // 卡片换站：淡出由 CSS 收，淡入交给 GSAP，避免两套动画打架
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return undefined;
    const rows = el.querySelectorAll('[data-stagger]');
    const tl = gsap.timeline();
    tl.fromTo(el, { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: 0.55, ease: 'power3.out' });
    if (rows.length) {
      tl.fromTo(
        rows,
        { opacity: 0, y: 14 },
        { opacity: 1, y: 0, duration: 0.5, stagger: 0.06, ease: 'power2.out' },
        0.1
      );
    }
    return () => tl.kill();
  }, [index]);

  // 镜头聚焦：第一站直接落位，之后每站 1.25 秒推过去
  useEffect(() => {
    if (!sceneReady) return;
    sceneRef.current?.focusOn?.(section.focus, {
      duration: first ? 0.2 : 1.3,
      hold: true
    });
  }, [index, section.focus, sceneReady, sceneRef, first]);

  const go = useCallback(
    (next) => {
      if (busy.current) return;
      const target = Math.min(INTRO_SECTIONS.length - 1, Math.max(0, next));
      if (target === index) return;
      busy.current = true;
      const el = cardRef.current;
      const swap = () => {
        setIndex(target);
        window.requestAnimationFrame(() => {
          busy.current = false;
        });
      };
      if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        swap();
        return;
      }
      gsap.to(el, { opacity: 0, y: -14, duration: 0.26, ease: 'power2.in', onComplete: swap });
    },
    [index]
  );

  // 键盘：← → / Enter / Esc
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (last) onDone({ tutorial: false });
        else go(index + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        go(index - 1);
      } else if (event.key === 'Escape') {
        onDone({ skipped: true });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, index, last, onDone]);

  return (
    <div className="intro" ref={layerRef} role="dialog" aria-modal="true" aria-label="Gravity 介绍">
      <div className="intro__top">
        <Brand />
        <div className="intro__top-act">
          <span className="intro__count">
            第 {index + 1} 站 · 共 {INTRO_SECTIONS.length} 站
          </span>
          <button
            className="btn btn--quiet"
            type="button"
            onClick={() => onDone({ skipped: true })}
          >
            跳过介绍
            <span className="arrow" aria-hidden="true">
              →
            </span>
          </button>
        </div>
      </div>

      <div className="intro__stage">
        <article className="intro__card" ref={cardRef} aria-live="polite">
          <span className="intro__zone" data-stagger>
            <i aria-hidden="true" />
            {section.zone}
          </span>

          <h2 className="intro__title" data-stagger>
            {section.title}
          </h2>

          <p className="intro__body" data-stagger>
            {section.body}
          </p>

          {section.note ? (
            <p className="intro__note" data-stagger>
              <span className="intro__note-key" aria-hidden="true">
                ↳
              </span>
              {section.note}
            </p>
          ) : null}

          {section.tag ? (
            <span className="intro__tag" data-stagger>
              {section.tag}
            </span>
          ) : null}

          {last ? (
            <div className="intro__actions" data-stagger>
              <button
                className="btn btn--primary"
                type="button"
                onClick={() => onDone({ tutorial: true })}
              >
                开始操作引导
                <span className="arrow" aria-hidden="true">
                  →
                </span>
              </button>
              <button className="btn btn--ghost" type="button" onClick={() => onDone({ tutorial: false })}>
                直接进入
              </button>
            </div>
          ) : null}
        </article>
      </div>

      <div className="intro__foot">
        <nav className="intro__rail" aria-label="介绍站点">
          {INTRO_SECTIONS.map((item, i) => (
            <button
              key={item.id}
              type="button"
              className={i === index ? 'is-on' : undefined}
              onClick={() => go(i)}
              aria-label={`第 ${i + 1} 站：${item.zone}`}
              aria-current={i === index ? 'step' : undefined}
            >
              <span className="intro__dot" aria-hidden="true" />
              <span className="intro__rail-zone">{item.zone}</span>
            </button>
          ))}
        </nav>

        <div className="intro__nav">
          <button
            className="intro__arrow"
            type="button"
            onClick={() => go(index - 1)}
            disabled={first}
            aria-label="上一站"
          >
            ←
          </button>

          {last ? (
            <button className="btn btn--primary" type="button" onClick={() => onDone({ tutorial: false })}>
              进入实验室
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </button>
          ) : (
            <button className="btn btn--primary" type="button" onClick={() => go(index + 1)}>
              下一站
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </button>
          )}

          <button
            className={`intro__arrow${last ? ' is-off' : ''}`}
            type="button"
            onClick={() => (last ? onDone({ tutorial: false }) : go(index + 1))}
            aria-label="下一站"
            tabIndex={last ? -1 : 0}
          >
            →
          </button>
        </div>
      </div>
    </div>
  );
}
