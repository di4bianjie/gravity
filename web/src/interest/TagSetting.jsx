import { useCallback, useMemo, useRef, useState } from 'react';
import { PageHead, ModeChip } from '../Common.jsx';
import {
  VOCAB,
  loadState,
  saveState,
  makeId,
  normalizeTags,
  buildVector,
  loadSearchHistory
} from '../interest/tags.js';

/**
 * 兴趣标签设置页 /tag-setting
 *
 * 两块：
 *   1. 我的标签 —— 手动添加、勾选启用、删除、搜索筛选
 *   2. 标准标签 —— 后台归一后的结果，也就是雷达用的坐标轴
 *
 * 注意：同义词归一是**后台在分析数据时做的一步**，不是这里的按钮。
 * 页面不提供「开始分析 / 接受合并 / 保持原样」，用户只写原始词，
 * 归一结果直接用于向量与匹配；这张表只是把结果如实显示出来。
 *
 * 状态全部落在 localStorage（loadState / saveState），
 * 归一与向量走 tags.js —— 那里才认识后端接口。
 */
export default function TagSetting({ onBack, onToast, onOpenRadar, embedded = false }) {
  const [state, setState] = useState(() => loadState());
  const [draft, setDraft] = useState('');
  const [keyword, setKeyword] = useState('');
  const [flash, setFlash] = useState('');
  const inputRef = useRef(null);

  const history = useMemo(() => loadSearchHistory(), []);

  // 后台归一步骤的模拟：同步算出标准标签，界面上不出现「分析」按钮
  const normalized = useMemo(
    () => normalizeTags({ rawTags: state.raw, searchHistory: history }),
    [state.raw, history]
  );

  const groupById = useMemo(
    () => Object.fromEntries(normalized.groups.map((g) => [g.id, g])),
    [normalized]
  );

  const vector = useMemo(
    () => buildVector({ rawTags: state.raw, searchHistory: history }),
    [state.raw, history]
  );

  // 每次改动都写盘；写不进去要说出来，不能静默失败
  const persist = useCallback(
    (next) => {
      setState(next);
      if (!saveState(next)) onToast?.('本机存储写不进去，可能是浏览器隐私模式。');
    },
    [onToast]
  );

  const trimmed = draft.trim();
  const exists = state.raw.some((t) => t.text.toLowerCase() === trimmed.toLowerCase());

  function addTag(text = trimmed) {
    const value = text.trim();
    if (!value) return;
    if (state.raw.some((t) => t.text.toLowerCase() === value.toLowerCase())) {
      setFlash(`「${value}」已经在列表里了。`);
      setDraft('');
      return;
    }
    if (value.length > 24) {
      setFlash('标签最多 24 个字。');
      return;
    }
    persist({
      ...state,
      raw: [{ id: makeId(), text: value, on: true, createdAt: Date.now() }, ...state.raw]
    });
    setDraft('');
    setFlash('');
    inputRef.current?.focus();
  }

  function removeTag(id) {
    persist({ ...state, raw: state.raw.filter((t) => t.id !== id) });
  }

  function toggleTag(id) {
    persist({
      ...state,
      raw: state.raw.map((t) => (t.id === id ? { ...t, on: !t.on } : t))
    });
  }

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return state.raw;
    return state.raw.filter((t) => t.text.toLowerCase().includes(kw));
  }, [state.raw, keyword]);

  const suggestions = useMemo(() => {
    const taken = new Set(state.raw.map((t) => t.text.toLowerCase()));
    return VOCAB.filter((v) => !taken.has(v.label.toLowerCase())).slice(0, 10);
  }, [state.raw]);

  const onCount = state.raw.filter((t) => t.on).length;
  const mergedCount = normalized.groups.filter((g) => g.merged).length;
  const ranked = vector.dims
    .slice()
    .sort((a, b) => b.weight - a.weight)
    .filter((d) => d.weight > 0.01);

  return (
    <div className={embedded ? 'tagpage tagpage--embedded' : 'page tagpage'}>
      {embedded ? null : (
        <PageHead
          crumb={['实验室', '兴趣标签']}
          onBack={onBack}
          aside={<ModeChip mode="mock" />}
        />
      )}

      <main className="page__body tagpage__body">
        <div className="tagpage__top">
          <div>
            <span className="eyebrow">Interest tags / 05</span>
            <h1 className="tagpage__title">
              兴趣<span>标签</span>
            </h1>
            <p className="tagpage__desc">
              你写的是原始词，雷达用的是归一后的标准标签。同名不同写法（「高数」与「微积分」）
              会在后台自动并到同一个维度，不需要你逐条确认。
            </p>
          </div>
          <div className="tagpage__kpis">
            <div>
              <b>{state.raw.length}</b>
              <span>条标签</span>
            </div>
            <div>
              <b>{onCount}</b>
              <span>已启用</span>
            </div>
            <div>
              <b>{ranked.length}</b>
              <span>命中维度</span>
            </div>
          </div>
        </div>

        <div className="tagpage__grid tagpage__grid--two">
          {/* ---------- 左：我的标签 ---------- */}
          <section className="tcard" aria-label="我的标签">
            <header className="tcard__head">
              <h2>我的标签</h2>
              <span className="tcard__hint">勾选 = 参与匹配</span>
            </header>

            <form
              className="tagadd"
              onSubmit={(e) => {
                e.preventDefault();
                addTag();
              }}
            >
              <input
                ref={inputRef}
                className="tagadd__input"
                value={draft}
                maxLength={24}
                placeholder="输入自定义标签，回车添加"
                aria-label="自定义标签"
                onChange={(e) => {
                  setDraft(e.target.value);
                  setFlash('');
                }}
                data-guide="tag-input"
              />
              <button className="btn btn--primary btn--sm" type="submit" disabled={!trimmed}>
                {exists ? '重复' : '添加'}
              </button>
            </form>

            {state.raw.length > 3 ? (
              <input
                className="tagsearch"
                value={keyword}
                placeholder="搜索我的标签"
                aria-label="搜索标签"
                onChange={(e) => setKeyword(e.target.value)}
              />
            ) : null}

            {state.raw.length === 0 ? (
              <div className="tagempty">
                <p>还没有标签。</p>
                <p className="tagempty__sub">
                  先从下面挑两个和你最近的课或项目沾边的词，后面随时能改。
                </p>
              </div>
            ) : filtered.length === 0 ? (
              <p className="tagempty__sub">没有匹配「{keyword}」的标签。</p>
            ) : (
              <ul className="taglist" data-guide="tag-list">
                {filtered.map((tag) => (
                  <li key={tag.id}>
                    <label className={`tagrow${tag.on ? ' is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={tag.on}
                        onChange={() => toggleTag(tag.id)}
                        aria-label={`启用 ${tag.text}`}
                      />
                      <span className="tagrow__text">{tag.text}</span>
                    </label>
                    <button
                      type="button"
                      className="tagrow__del"
                      onClick={() => removeTag(tag.id)}
                      aria-label={`删除 ${tag.text}`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {suggestions.length ? (
              <div className="tagsug">
                <p className="section-label">从词表里选</p>
                <div className="tagsug__row">
                  {suggestions.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className="tagchip"
                      onClick={() => addTag(v.label)}
                    >
                      + {v.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          {/* ---------- 右：后台归一的落点 ---------- */}
          <section className="tcard" aria-label="匹配用的标准标签">
            <header className="tcard__head">
              <h2>匹配用的标准标签</h2>
              <span className="tcard__hint">雷达图的坐标轴</span>
            </header>

            <p className="tcard__body">
              保存标签时，系统会在后台把它们映射到统一词表：同义词合并、写错的说法归位。
              这张表就是归一的结果，权重里还带了时间衰减 —— 近期搜索影响大，
              很久以前加的标签影响小但不归零。
            </p>

            <p className="tagsum">
              <span>
                <b>{state.raw.length}</b> 条原始词
              </span>
              <span className="tagsum__arrow" aria-hidden="true">
                →
              </span>
              <span>
                <b>{normalized.groups.length}</b> 个标准标签
              </span>
              {mergedCount ? (
                <em>其中 {mergedCount} 组发生过合并</em>
              ) : null}
            </p>

            <ul className="veclist">
              {ranked
                .slice(0, 8)
                .map((d) => {
                  const group = groupById[d.id];
                  return (
                    <li key={d.id}>
                      <span className="veclist__label">
                        {d.label}
                        {group?.merged ? (
                          <i className="veclist__merge" title={group.members.join(' / ')}>
                            并 {group.members.length}
                          </i>
                        ) : null}
                      </span>
                      <span className="veclist__bar">
                        <i style={{ width: `${Math.min(100, d.value * 100)}%` }} />
                      </span>
                      <span className="veclist__num">{d.value.toFixed(2)}</span>
                    </li>
                  );
                })}
            </ul>

            {ranked.length === 0 ? (
              <p className="tagempty__sub">
                还没有能对上标准词表的标签。左边加几条，这里会自动出现对应的维度。
              </p>
            ) : null}

            <div className="tcard__foot">
              <button className="btn btn--primary btn--sm" type="button" onClick={onOpenRadar}>
                去看兴趣雷达
                <span className="arrow" aria-hidden="true">
                  →
                </span>
              </button>
              <span className="tcard__note">
                归一步骤在后台完成，不提供手动开关。
              </span>
            </div>
          </section>
        </div>

        {flash ? (
          <p className="tagflash" role="status">
            {flash}
          </p>
        ) : null}
      </main>
    </div>
  );
}
