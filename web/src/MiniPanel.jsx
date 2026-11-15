/**
 * 实验室小页面（桌面笔记本 / 吊牌自定义字符）
 *
 * 不新增路由、不撑成一整屏：只在三维物件被点开时浮一张窄卡片。
 * 三维场景用 `gravity:panel` 通知打开哪一格，界面用 `gravity:panelclose`
 * 告诉场景「自定义页面被关掉了、这次没提交」。署名与小目标存 localStorage，
 * 刷新后仍在；小目标页左上角固定显示上一次的署名。
 */

import { useEffect, useRef, useState } from 'react';
import { EXTRA_CONFIG } from './three/extras.config.js';

const NOTE = EXTRA_CONFIG.notebook;
const PLAQUE = EXTRA_CONFIG.plaque.custom;
const KEYS = NOTE.storage;

function read(key, fallback = '') {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* 隐私模式写不进去也不影响本次使用 */
  }
}

function readGoals() {
  try {
    const list = JSON.parse(read(KEYS.goals, '[]'));
    if (!Array.isArray(list)) return [];
    return list
      .filter((g) => g && typeof g.text === 'string')
      .slice(0, NOTE.maxGoals)
      .map((g, i) => ({
        id: String(g.id ?? i),
        text: g.text.slice(0, NOTE.maxGoal),
        done: Boolean(g.done)
      }));
  } catch {
    return [];
  }
}

function clamp(raw, max) {
  return Array.from(String(raw ?? '').replace(/[\r\n\t]/g, ' ').trim())
    .slice(0, max)
    .join('');
}

export default function MiniPanel({ view, onView, onClose, sceneRef }) {
  const [name, setName] = useState(() => read(KEYS.name));
  const [draft, setDraft] = useState(() => read(KEYS.name));
  const [goals, setGoals] = useState(readGoals);
  const [goalDraft, setGoalDraft] = useState('');
  const [text, setText] = useState(() => read(PLAQUE.storageKey));
  const firstInput = useRef(null);

  // 每次切到某一格，重新从本地取一次数据，避免界面开着时被别处改掉
  useEffect(() => {
    if (!view) return undefined;
    setName(read(KEYS.name));
    setDraft(read(KEYS.name));
    setGoals(readGoals());
    setText(read(PLAQUE.storageKey));
    setGoalDraft('');
    const timer = window.setTimeout(() => firstInput.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [view]);

  // Esc：小页面自己收起；场景那边同时按原有约定撤销聚焦
  useEffect(() => {
    if (!view) return undefined;
    function onKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, onClose]);

  if (!view) return null;

  const owner = name ? `${name}的笔记本` : '未署名的笔记本';
  const doneCount = goals.filter((item) => item.done).length;

  function saveName() {
    const value = clamp(draft, NOTE.maxName);
    if (!value) {
      firstInput.current?.focus();
      return;
    }
    write(KEYS.name, value);
    setName(value);
    onView('goals');
  }

  function persist(next) {
    setGoals(next);
    write(KEYS.goals, JSON.stringify(next));
  }

  function addGoal() {
    const value = clamp(goalDraft, NOTE.maxGoal);
    if (!value || goals.length >= NOTE.maxGoals) return;
    persist([
      ...goals,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: value,
        done: false
      }
    ]);
    setGoalDraft('');
  }

  function applyPlaque() {
    const value = clamp(text, PLAQUE.maxChars);
    if (!value) {
      firstInput.current?.focus();
      return;
    }
    write(PLAQUE.storageKey, value);
    // 先写牌面再关页面：场景据此判断「这次是提交而不是取消」
    sceneRef.current?.setPlaqueText?.(value);
    onClose();
  }

  return (
    <aside
      className={`mini-panel mini-panel--${view}`}
      role="dialog"
      aria-modal="false"
      aria-label={
        view === 'goals' ? owner : view === 'sign' ? '笔记本署名' : '自定义吊牌'
      }
    >
      <header className="mini-panel__head">
        {view === 'goals' ? (
          <div className="mini-panel__owner" title="上一次的署名">
            <i className="mini-panel__owner-dot" aria-hidden="true" />
            <span>{owner}</span>
          </div>
        ) : (
          <span className="mini-panel__mark">GRAVITY · LAB</span>
        )}
        <span className="mini-panel__code">
          {view === 'plaque' ? 'SIGN / 03' : view === 'sign' ? 'NOTE / 01' : 'NOTE / 02'}
        </span>
        <button
          type="button"
          className="mini-panel__x"
          aria-label="关闭小页面"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      {view === 'sign' ? (
        <>
          <div className="mini-panel__body">
            <p className="mini-panel__eyebrow">DESK NOTE / 署名</p>
            <h3 className="mini-panel__title">给笔记本起个名字</h3>
            <p className="mini-panel__desc">
              写下名字，之后的小目标页面左上角会一直带着它。
            </p>
            <div className="mini-panel__field">
              <input
                ref={firstInput}
                type="text"
                value={draft}
                maxLength={NOTE.maxName}
                placeholder="例如：小林"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') saveName();
                }}
              />
              <span className="mini-panel__suffix">的笔记本</span>
            </div>
            <p className="mini-panel__preview">
              {draft.trim() ? `${draft.trim()}的笔记本` : 'XXX 的笔记本'}
            </p>
          </div>
          <footer className="mini-panel__foot">
            <span className="mini-panel__tip">再点一次书本可设小目标</span>
            <button type="button" className="mp-btn mp-btn--primary" onClick={saveName}>
              保存并继续
            </button>
          </footer>
        </>
      ) : null}

      {view === 'goals' ? (
        <>
          <div className="mini-panel__body">
            <div className="mini-panel__row">
              <p className="mini-panel__eyebrow">SMALL GOALS / 小目标</p>
              <span className="mini-panel__count">
                {doneCount} / {goals.length} 已完成
              </span>
            </div>
            <ul className="mp-goals">
              {goals.length ? (
                goals.map((item) => (
                  <li key={item.id} className={`mp-goals__item${item.done ? ' is-done' : ''}`}>
                    <label className="mp-check">
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={() =>
                          persist(
                            goals.map((g) =>
                              g.id === item.id ? { ...g, done: !g.done } : g
                            )
                          )
                        }
                      />
                      <span className="mp-check__box" aria-hidden="true">
                        ✓
                      </span>
                    </label>
                    <span className="mp-goals__text">{item.text}</span>
                    <button
                      type="button"
                      className="mp-goals__del"
                      aria-label={`删除目标 ${item.text}`}
                      onClick={() => persist(goals.filter((g) => g.id !== item.id))}
                    >
                      ×
                    </button>
                  </li>
                ))
              ) : (
                <li className="mp-goals__empty">还没有目标，写一条试试。</li>
              )}
            </ul>
            <div className="mini-panel__field mini-panel__field--goal">
              <input
                ref={firstInput}
                type="text"
                value={goalDraft}
                maxLength={NOTE.maxGoal}
                placeholder="写一个小目标"
                onChange={(event) => setGoalDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addGoal();
                }}
              />
              <button type="button" className="mp-add" aria-label="添加小目标" onClick={addGoal}>
                ＋
              </button>
            </div>
          </div>
          <footer className="mini-panel__foot">
            <span className="mini-panel__tip">勾选即完成 · 自动保存</span>
            <button type="button" className="mp-btn" onClick={() => onView('sign')}>
              改署名
            </button>
          </footer>
        </>
      ) : null}

      {view === 'plaque' ? (
        <>
          <div className="mini-panel__body">
            <p className="mini-panel__eyebrow">WALL SIGN / 自定义字符</p>
            <h3 className="mini-panel__title">写点什么挂在墙上</h3>
            <p className="mini-panel__desc">
              最多 {PLAQUE.maxChars} 个字，会替换「学业顺遂」写到牌面上。
            </p>
            <div className="mini-panel__field">
              <input
                ref={firstInput}
                type="text"
                value={text}
                maxLength={PLAQUE.maxChars}
                placeholder={PLAQUE.placeholder}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') applyPlaque();
                }}
              />
              <span className="mini-panel__count">
                {Array.from(text).length}/{PLAQUE.maxChars}
              </span>
            </div>
            <div className="mp-plaque-preview">
              <span>{text.trim() || PLAQUE.placeholder}</span>
            </div>
          </div>
          <footer className="mini-panel__foot">
            <span className="mini-panel__tip">再点一次吊牌翻回 Gravity</span>
            <button type="button" className="mp-btn mp-btn--primary" onClick={applyPlaque}>
              写到吊牌上
            </button>
          </footer>
        </>
      ) : null}
    </aside>
  );
}
