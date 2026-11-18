import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
export default function TagSetting({
  onBack,
  onToast,
  onOpenRadar,
  embedded = false,
  api = null,
  mode = 'mock'
}) {
  const isLive = mode === 'live' && Boolean(api);
  const [state, setState] = useState(() => loadState());
  const [draft, setDraft] = useState('');
  const [keyword, setKeyword] = useState('');
  const [flash, setFlash] = useState('');
  /** 与后端同步的状态：idle / saving / saved / error */
  const [sync, setSync] = useState({ state: 'idle', message: '' });
  /** 「我在找 / 我能帮」两个输入框；kind 决定这条需求算互补、答疑还是组队 */
  const [needDraft, setNeedDraft] = useState('');
  const [offerDraft, setOfferDraft] = useState('');
  const [needKind, setNeedKind] = useState('skill');
  const [syncTick, setSyncTick] = useState(0);
  const hydratedRef = useRef(!isLive);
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

  /** 参与匹配的标准标签：只算勾选启用的，最多 8 类 */
  const syncLabels = useMemo(() => {
    const enabled = state.raw.filter((t) => t.on !== false);
    return normalizeTags({ rawTags: enabled, searchHistory: history })
      .groups.map((g) => g.label)
      .slice(0, 8);
  }, [state.raw, history]);

  // live：进来先读一次后端资料。本地为空而后端有标签时以服务端为准补回来，
  // 否则换台电脑打开会看到「没设过标签」，可雷达那边其实是有数据的。
  useEffect(() => {
    if (!isLive) return undefined;
    let alive = true;
    api
      .me()
      .then((me) => {
        if (!alive) return;
        const serverTags = Array.isArray(me?.tags) ? me.tags : [];
        const local = loadState();
        if (!local.raw.length && serverTags.length) {
          const next = {
            ...local,
            raw: serverTags.map((text) => ({
              id: makeId(),
              text,
              on: true,
              createdAt: Date.now()
            })),
            onboarded: true
          };
          setState(next);
          saveState(next);
        }
        hydratedRef.current = true;
        setSyncTick((n) => n + 1);
      })
      .catch(() => {
        // 读不到就不回填，但别卡住上传：用户改动仍然要能保存
        hydratedRef.current = true;
        setSyncTick((n) => n + 1);
      });
    return () => {
      alive = false;
    };
  }, [api, isLive]);

  // live：改动停下 800ms 后上传。清空也要传 —— tags: [] 是有效值，不能当没改
  useEffect(() => {
    if (!isLive || !hydratedRef.current) return undefined;
    const timer = setTimeout(async () => {
      setSync({ state: 'saving', message: '' });
      try {
        const me = await api.saveTags(syncLabels);
        // 标签已经真的存到后端了，就不必再弹「首次设置标签」那张卡：
        // 否则用户设完标签回到首页，还会被问一遍同样的问题。
        if (syncLabels.length) {
          const local = loadState();
          if (!local.onboarded) saveState({ ...local, onboarded: true });
        }
        setSync({
          state: 'saved',
          message: `${(me?.tags || syncLabels).length} 个标准标签已保存到后端`
        });
      } catch (error) {
        setSync({ state: 'error', message: error?.message || '保存到后端失败' });
        onToast?.('标签保存到后端失败，本地仍保留。');
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [api, isLive, syncLabels, syncTick, onToast]);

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

  /* ---------- 我在找 / 我能帮 ---------- */

  const NEED_KINDS = [
    { id: 'skill', label: '找技能', hint: '我想学的、想让人带的' },
    { id: 'question', label: '问问题', hint: '卡住我的具体问题' },
    { id: 'team', label: '找队友', hint: '项目里缺的那个角色' }
  ];

  const MAX_NEEDS = 6;

  function addNeed() {
    const text = needDraft.trim();
    if (!text) return;
    if (state.needs.length >= MAX_NEEDS) {
      setFlash(`「我在找」最多 ${MAX_NEEDS} 条，删一条再加。`);
      return;
    }
    if (state.needs.some((n) => n.text.toLowerCase() === text.toLowerCase() && n.kind === needKind)) {
      setFlash('这一条已经在列表里了。');
      setNeedDraft('');
      return;
    }
    persist({
      ...state,
      needs: [...state.needs, { id: makeId('n'), text, kind: needKind }]
    });
    setNeedDraft('');
    setFlash('');
  }

  function removeNeed(id) {
    persist({ ...state, needs: state.needs.filter((n) => n.id !== id) });
  }

  function addOffer() {
    const text = offerDraft.trim();
    if (!text) return;
    if (state.offers.length >= MAX_NEEDS) {
      setFlash(`「我能帮」最多 ${MAX_NEEDS} 条。`);
      return;
    }
    if (state.offers.some((o) => o.text.toLowerCase() === text.toLowerCase())) {
      setFlash('这一条已经在列表里了。');
      setOfferDraft('');
      return;
    }
    persist({ ...state, offers: [...state.offers, { id: makeId('o'), text }] });
    setOfferDraft('');
    setFlash('');
  }

  function removeOffer(id) {
    persist({ ...state, offers: state.offers.filter((o) => o.id !== id) });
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
          aside={
            <>
              {isLive ? (
                <span
                  className={`chip ${
                    sync.state === 'error'
                      ? 'chip--amber'
                      : sync.state === 'saved'
                        ? 'chip--moss'
                        : 'chip--plain'
                  }`}
                  role="status"
                >
                  {sync.state === 'saving'
                    ? '同步中…'
                    : sync.state === 'saved'
                      ? '已同步到后端'
                      : sync.state === 'error'
                        ? '未同步'
                        : '待同步'}
                </span>
              ) : null}
              <ModeChip mode={mode} />
            </>
          }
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
            {isLive ? (
              <p className={`tagpage__desc tagpage__sync is-${sync.state}`} role="status">
                {sync.state === 'saving'
                  ? '正在把标准标签同步到后端…'
                  : sync.state === 'saved'
                    ? sync.message
                    : sync.state === 'error'
                      ? `同步失败：${sync.message}`
                      : `参与匹配的 ${syncLabels.length} 个标准标签会自动同步到后端，不需要点保存。`}
              </p>
            ) : null}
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

        {/* 匹配类型靠这一块：只填标签只能算「同好」，
            写了「我在找」才知道你是不是需要互补、答疑或组队 */}
        <section className="tcard needcard" aria-label="我在找与我能帮">
          <header className="tcard__head">
            <h2>雷达怎么帮我</h2>
            <span className="tcard__hint">填了才会出现「互补 / 答疑 / 组队」</span>
          </header>

          <p className="needcard__lead">
            上面的标签说明「你是什么样的人」，这里说明「你现在要什么、能给别人什么」。
            雷达拿它和对方的标签、能力对照，才有机会把「你可能擦肩而过」的人推给你。
            {isLive ? (
              <span className="needcard__live">
                　这一版后端还没有这两个字段，所以只在本机参与演示匹配，不会上传。
              </span>
            ) : null}
          </p>

          <div className="needcard__grid">
            <div className="needcard__col">
              <h3>
                我在找 <b>{state.needs.length}</b>
              </h3>
              <div className="needcard__kinds" role="group" aria-label="这条需求属于哪一类">
                {NEED_KINDS.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    className={`needcard__kind${needKind === k.id ? ' is-on' : ''}`}
                    onClick={() => setNeedKind(k.id)}
                    title={k.hint}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
              <form
                className="tagadd"
                onSubmit={(e) => {
                  e.preventDefault();
                  addNeed();
                }}
              >
                <input
                  className="tagadd__input"
                  value={needDraft}
                  maxLength={40}
                  placeholder={
                    needKind === 'question'
                      ? '例：BLE 广播包解析老是丢包'
                      : needKind === 'team'
                        ? '例：缺一个做前端可视化的人'
                        : '例：想学计算机视觉'
                  }
                  aria-label="我在找什么"
                  onChange={(e) => setNeedDraft(e.target.value)}
                />
                <button className="btn btn--primary btn--sm" type="submit" disabled={!needDraft.trim()}>
                  加上
                </button>
              </form>
              <ul className="needcard__list">
                {state.needs.map((n) => (
                  <li key={n.id}>
                    <span className={`needcard__tag needcard__tag--${n.kind}`}>
                      {n.text}
                      <i>
                        {n.kind === 'question' ? '问题' : n.kind === 'team' ? '队友' : '技能'}
                      </i>
                    </span>
                    <button type="button" className="needcard__x" onClick={() => removeNeed(n.id)} aria-label={`删除 ${n.text}`}>
                      ×
                    </button>
                  </li>
                ))}
                {!state.needs.length ? (
                  <li className="needcard__empty">还没写。写一条，雷达才会去找能接上的人。</li>
                ) : null}
              </ul>
            </div>

            <div className="needcard__col">
              <h3>
                我能帮 <b>{state.offers.length}</b>
              </h3>
              <p className="needcard__hint">别人在找这些时，你会被推给他。写具体一点更有用。</p>
              <form
                className="tagadd"
                onSubmit={(e) => {
                  e.preventDefault();
                  addOffer();
                }}
              >
                <input
                  className="tagadd__input"
                  value={offerDraft}
                  maxLength={40}
                  placeholder="例：能带人做 RAG 评测集"
                  aria-label="我能帮什么"
                  onChange={(e) => setOfferDraft(e.target.value)}
                />
                <button className="btn btn--primary btn--sm" type="submit" disabled={!offerDraft.trim()}>
                  加上
                </button>
              </form>
              <ul className="needcard__list">
                {state.offers.map((o) => (
                  <li key={o.id}>
                    <span className="needcard__tag needcard__tag--offer">{o.text}</span>
                    <button type="button" className="needcard__x" onClick={() => removeOffer(o.id)} aria-label={`删除 ${o.text}`}>
                      ×
                    </button>
                  </li>
                ))}
                {!state.offers.length ? (
                  <li className="needcard__empty">还没写。你不写，别人就没法找到你。</li>
                ) : null}
              </ul>
            </div>
          </div>
        </section>

        {flash ? (
          <p className="tagflash" role="status">
            {flash}
          </p>
        ) : null}
      </main>
    </div>
  );
}
