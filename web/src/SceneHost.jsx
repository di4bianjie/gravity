import { useEffect, useRef, useState } from 'react';
import { mountScene } from './integrations/d-scene.js';

const allowedPages = new Set(['profile', 'radar', 'community', 'terminal']);

/**
 * 场景容器：只负责「给容器、收导航意图、管生命周期」，不实现建模与拾取。
 * 模块若在卸载之后才加载完成，立即释放刚到达的实例。
 *
 * onScene 会把场景句柄交给上层：介绍镜头（setTourProgress）与新手教程
 * （projectHotspot / highlight）都需要它，页面本身不直接碰 Three.js。
 */
export default function SceneHost({ navigate, onEnter, onReady, onHover, onScene, onInteract }) {
  const container = useRef(null);
  const [status, setStatus] = useState('正在准备实验室。');
  const [failed, setFailed] = useState(false);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  const sceneRef = useRef(onScene);
  sceneRef.current = onScene;
  const interactRef = useRef(onInteract);
  interactRef.current = onInteract;
  const enterRef = useRef(onEnter);
  enterRef.current = onEnter;

  useEffect(() => {
    let alive = true;
    let handle;

    Promise.resolve()
      .then(() =>
        mountScene({
          container: container.current,
          assetUrl: null,
          onNavigate(page) {
            if (!alive || !allowedPages.has(page)) return;
            // 有过渡处理就交给上层（推近 + 揭幕），没有就直接切页
            if (enterRef.current) enterRef.current(page);
            else navigate({ page });
          },
          onStatus(message) {
            if (!alive) return;
            setStatus(message);
          },
          onReady() {
            if (alive) readyRef.current?.('ready');
          },
          onHover(info) {
            if (alive) hoverRef.current?.(info);
          },
          onInteract(info) {
            if (alive) interactRef.current?.(info);
          }
        })
      )
      .then((value) => {
        if (!value || typeof value.dispose !== 'function') {
          throw new Error('场景没有返回 dispose');
        }
        if (alive) {
          handle = value;
          sceneRef.current?.(value);
          // 开发期调试入口：截图脚本靠它读取机位与热区投影
          if (import.meta.env.DEV) window.__gravityScene = value;
        } else {
          value.dispose();
        }
      })
      .catch((error) => {
        if (!alive) return;
        console.warn('[scene]', error);
        setFailed(true);
        setStatus('三维场景无法使用，请使用下方入口继续。');
        readyRef.current?.(null);
      });

    return () => {
      alive = false;
      sceneRef.current?.(null);
      handle?.dispose();
    };
  }, [navigate]);

  return (
    <>
      <div className="home__canvas" ref={container} data-failed={failed || undefined} />
      <p className="sr-only" role="status">
        {status}
      </p>
    </>
  );
}
