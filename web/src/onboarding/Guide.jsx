import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { TUTORIAL_STEPS } from './copy.js';

const easeOut = (t) => 1 - (1 - t) ** 3;

/** 伪光标：从当前位置沿弧线飞到目标，必要时演一次拖动或点击 */
function GuideCursor({ point, act, stepId }) {
  const [at, setAt] = useState(point);
  const [visible, setVisible] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [trailFrom, setTrailFrom] = useState(null);
  const [ripple, setRipple] = useState(0);
  const pos = useRef(point);
  const raf = useRef(0);
  const shown = at || point;

  useEffect(() => {
    if (!point) return undefined;
    let cancelled = false;
    setVisible(true);

    const run = (from, to, ms, arc = 0) =>
      new Promise((resolve) => {
        const t0 = performance.now();
        const tick = (now) => {
          if (cancelled) return resolve();
          const t = Math.min(1, (now - t0) / ms);
          const e = easeOut(t);
          const next = {
            x: from.x + (to.x - from.x) * e,
            y: from.y + (to.y - from.y) * e - Math.sin(Math.PI * t) * arc
          };
          pos.current = next;
          setAt(next);
          if (t < 1) raf.current = requestAnimationFrame(tick);
          else resolve();
        };
        raf.current = requestAnimationFrame(tick);
      });

    (async () => {
      const from = pos.current || point;
      if (act === 'drag') {
        const start = { x: point.x - Math.min(190, window.innerWidth * 0.16), y: point.y + 108 };
        await run(from, start, 460, -18);
        if (cancelled) return;
        setTrailFrom(start);
        setDragging(true);
        await new Promise((r) => setTimeout(r, 120));
        await run(start, point, 900, 26);
        if (cancelled) return;
        setDragging(false);
        setTimeout(() => !cancelled && setTrailFrom(null), 420);
      } else {
        await run(from, point, 820, -26);
        if (cancelled) return;
        if (act === 'click') setRipple((n) => n + 1);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf.current);
    };
  }, [stepId, point, act]);

  if (!shown) return null;

  return (
    <div className="guide-cursor-layer" aria-hidden="true">
      {trailFrom ? (
        <svg className="guide-trail">
          <line x1={trailFrom.x} y1={trailFrom.y} x2={shown.x} y2={shown.y} strokeDasharray="8 10" />
        </svg>
      ) : null}

      <div
        className={`guide-cursor${visible ? ' is-in' : ''}${dragging ? ' is-drag' : ''}${ripple ? ' is-click' : ''}`}
        style={{ transform: `translate3d(${shown.x}px, ${shown.y}px, 0)` }}
      >
        <span className="guide-cursor__tag">{dragging ? '按住' : '演示'}</span>
        <svg width="28" height="35" viewBox="0 0 24 30" className="guide-cursor__arrow">
          <path
            d="M2.5 2.2 L2.5 24.4 L8.4 18.9 L12.1 27.4 L15.9 25.8 L12.2 17.4 L20.2 17.4 Z"
            fill="var(--accent)"
            stroke="#ffffff"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
        {ripple ? <span className="guide-cursor__spot" key={`r${ripple}`} /> : null}
      </div>
    </div>
  );
}

export default function Guide({ page, sceneRef, onDone, onExit, onGoto }) {
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState(null);
  const [anchor, setAnchor] = useState(null);
  const [praise, setPraise] = useState('');
  const [side, setSide] = useState('left');
  const card = useRef(null);
  const touch = window.matchMedia?.('(pointer: coarse)')?.matches;
  const step = TUTORIAL_STEPS[index];
  const last = index === TUTORIAL_STEPS.length - 1;
  const stepRef = useRef(step);
  stepRef.current = step;
  const advanceTimer = useRef(0);

  const advance = useCallback((praised) => {
    const current = stepRef.current;
    window.clearTimeout(advanceTimer.current);
    if (praised && current.done) {
      setPraise(current.done);
      advanceTimer.current = window.setTimeout(() => {
        setPraise('');
        setIndex((i) => Math.min(TUTORIAL_STEPS.length - 1, i + 1));
      }, 1250);
      return;
    }
    setPraise('');
    setIndex((i) => Math.min(TUTORIAL_STEPS.length - 1, i + 1));
  }, []);

  // 镜头聚焦：讲解某一步时把镜头推到对应机位，讲完全景交还。
  // 从雷达页回到实验室时场景是重新挂载的，句柄晚几十毫秒才到，所以这里做一次短轮询。
  useEffect(() => {
    if (step.page !== 'lab') return undefined;
    const pose = step.focusPose || 'door';
    let tries = 0;
    const apply = () => {
      const scene = sceneRef.current;
      if (!scene?.focusOn) return false;
      scene.focusOn(pose, { duration: 1.15, hold: pose !== 'door' });
      return true;
    };
    if (apply()) return undefined;
    const id = window.setInterval(() => {
      tries += 1;
      if (apply() || tries > 24) window.clearInterval(id);
    }, 200);
    return () => window.clearInterval(id);
  }, [step.id, step.page, step.focusPose, page, sceneRef]);

  // 离开教程时把镜头还给用户
  useEffect(() => {
    return () => {
      sceneRef.current?.release?.();
    };
  }, [sceneRef]);

  // 目标位置：DOM 选择器或三维热区投影，每 320ms 校一次（镜头可能还在动）
  useEffect(() => {
    let alive = true;

    function resolve() {
      if (!alive) return;
      const focus = step.focus;
      if (!focus) {
        setTarget(null);
        return;
      }
      if (focus.startsWith('hotspot:')) {
        const point = sceneRef.current?.projectHotspot?.(focus.slice(8));
        if (!point) {
          setTarget(null);
          return;
        }
        setTarget((prev) => {
          const next = { x: point.x - 34, y: point.y - 34, w: 68, h: 68 };
          if (prev && Math.abs(prev.x - next.x) < 2 && Math.abs(prev.y - next.y) < 2) return prev;
          return next;
        });
        return;
      }
      const el = document.querySelector(focus);
      if (!el) {
        setTarget(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setTarget((prev) => {
        if (
          prev &&
          Math.abs(prev.x - r.left) < 1.5 &&
          Math.abs(prev.y - r.top) < 1.5 &&
          Math.abs(prev.w - r.width) < 1.5 &&
          Math.abs(prev.h - r.height) < 1.5
        ) {
          return prev;
        }
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
    }

    resolve();
    const id = window.setInterval(resolve, 320);
    window.addEventListener('resize', resolve);
    window.addEventListener('scroll', resolve, { passive: true });
    return () => {
      alive = false;
      window.clearInterval(id);
      window.removeEventListener('resize', resolve);
      window.removeEventListener('scroll', resolve);
    };
  }, [step.focus, page, sceneRef]);

  // 用户真实操作 -> 过关
  useEffect(() => {
    if (!step.wait) return undefined;
    const ok = () => advance(true);

    if (step.wait === 'drag') {
      window.addEventListener('gravity:drag', ok);
      return () => window.removeEventListener('gravity:drag', ok);
    }
    if (step.wait === 'hover:radar') {
      const onHover = (event) => {
        if (event.detail?.page === 'radar') ok();
      };
      window.addEventListener('gravity:hover', onHover);
      return () => window.removeEventListener('gravity:hover', onHover);
    }
    if (step.wait === 'select') {
      window.addEventListener('gravity:select', ok);
      return () => window.removeEventListener('gravity:select', ok);
    }
    return undefined;
  }, [step.wait, advance]);

  // 进入雷达页 = 这一步完成
  useEffect(() => {
    if (step.wait === 'enter:radar' && page === 'radar') {
      const id = window.setTimeout(() => advance(true), 620);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [page, step.wait, advance]);

  // 教程跨页；用户跑去看别的页面就先收起来
  useEffect(() => {
    if (step.wait === 'enter:radar') return;
    if (step.page !== page) onExit();
  }, [page, step.page, step.wait, onExit]);

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  // 卡片放哪边：目标在左半屏就放右下，反之左下
  useEffect(() => {
    const measure = () => {
      if (!target) {
        setSide('left');
        return;
      }
      setSide(target.x + target.w / 2 < window.innerWidth * 0.54 ? 'right' : 'left');
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [target]);

  // 卡片换步：GSAP 轻微入场，避免生硬替换
  useEffect(() => {
    const el = card.current;
    if (!el) return undefined;
    const tl = gsap.fromTo(
      el,
      { opacity: 0, y: 16 },
      { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out' }
    );
    return () => tl.kill();
  }, [index]);

  // 每一步只锁定一个光标落点，避免目标轮询让假光标来回抖
  useEffect(() => {
    setAnchor(null);
  }, [step.id]);

  useEffect(() => {
    if (anchor) return;
    if (step.act === 'drag' && !target) {
      setAnchor({ x: window.innerWidth * 0.56, y: window.innerHeight * 0.42 });
      return;
    }
    if (target) {
      setAnchor({ x: target.x + target.w * 0.58, y: target.y + target.h * 0.5 });
      return;
    }
    if (step.kind === 'talk') {
      // 讲解型步骤没有可指的目标：让光标停在卡片右上角外侧，像卡片是它举着的
      const box = card.current?.getBoundingClientRect();
      setAnchor({
        x: box ? Math.min(box.right + 26, window.innerWidth - 56) : window.innerWidth / 2,
        y: box ? Math.max(box.top + 46, 140) : window.innerHeight / 2
      });
    }
  }, [anchor, target, step.act, step.kind]);

  function skipStep() {
    if (step.wait === 'enter:radar') {
      const dock = document.querySelector('[data-guide="dock-radar"]');
      if (dock) dock.click();
      else onGoto('radar');
      return;
    }
    if (step.wait === 'select') {
      const first = document.querySelector('[data-guide="node-list"] button');
      if (first) first.click();
    }
    advance(false);
  }

  return (
    <div className="guide" role="dialog" aria-modal="true" aria-label="操作引导">
      <div className="guide__veil" aria-hidden="true" />

      {target ? (
        <span
          className="guide__focus"
          style={{
            left: target.x - 14,
            top: target.y - 14,
            width: target.w + 28,
            height: target.h + 28
          }}
          aria-hidden="true"
        >
          <i /><i /><i /><i />
        </span>
      ) : null}

      <header className="guide__hud">
        <span className="guide__who">
          <i aria-hidden="true" />
          操作引导
        </span>
        <span className="guide__dots" aria-hidden="true">
          {TUTORIAL_STEPS.map((item, i) => (
            <i key={item.id} className={i <= index ? 'is-on' : undefined} />
          ))}
        </span>
        <button className="guide__quit" type="button" onClick={onExit}>
          退出引导 <span aria-hidden="true">Esc</span>
        </button>
      </header>

      <GuideCursor point={anchor} act={step.act} stepId={step.id} />

      <section className={`coach coach--${side}`} ref={card} aria-live="polite">
        <header className="coach__head">
          <span className="coach__kicker">{step.kicker}</span>
          <span className="coach__count">
            {index + 1} / {TUTORIAL_STEPS.length}
          </span>
        </header>

        <h3 className="coach__title">{step.title}</h3>
        <p className="coach__body">{touch && step.bodyTouch ? step.bodyTouch : step.body}</p>

        {step.wait && !praise ? (
          <p className="coach__wait">
            <span className="coach__pulse" aria-hidden="true" />
            {touch && step.waitingTouch ? step.waitingTouch : step.waiting}
          </p>
        ) : null}

        {praise ? <p className="coach__praise">✓ {praise}</p> : null}

        <footer className="coach__foot">
          {step.secondary ? (
            <button className="btn btn--quiet" type="button" onClick={onExit}>
              {step.secondary}
            </button>
          ) : (
            <button className="btn btn--quiet" type="button" onClick={skipStep}>
              跳过这一步
            </button>
          )}

          {step.primary ? (
            <button
              className="btn btn--primary"
              type="button"
              onClick={() => (last ? onDone() : advance(false))}
            >
              {step.primary}
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </button>
          ) : (
            <button className="btn btn--ghost" type="button" onClick={onExit}>
              退出引导
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
