import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead, ModeChip } from '../Common.jsx';
import TagRadar from './TagRadar.jsx';
import {
  loadState,
  saveState,
  buildVector,
  loadSearchHistory,
  fetchMatches,
  logSearch
} from '../interest/tags.js';
import { sendFriendRequest, loadSocial, seedIncomingRequest } from '../interest/social.js';
import { MATCH_TYPES, TYPE_ORDER, typeMeta, typeOf, classifyLocally } from './matchTypes.js';

/**
 * 兴趣雷达主页 /radar
 *
 * 结构：
 *   左 —— 我的标准化标签分布（SVG 雷达图）
 *   中 —— 按相似度降序的匹配列表（可搜索筛选）
 *   右 —— 选中的人：公开资料、共同标签、他的分布叠到图上、发好友申请
 *
 * 两种数据源：
 *   mock —— 本地余弦相似度（演示用，不需要后端）
 *   live —— 后端 GET /api/v1/radar，两秒一轮；空结果降到五秒
 *
 * 后端只回 user_id / nickname / score / reason / method / last_seen / rssi，
 * 没有院系、没有个人分布 —— 所以 live 模式下「叠加对方分布」这张图不画，
 * 而不是拿假数据补空位。
 */
export default function InterestRadar({
  onBack,
  onToast,
  onGotoTags,
  onGotoPrefs,
  onGotoChat,
  onGotoFriends,
  api = null,
  mode = 'mock',
  me = ''
}) {
  const isLive = mode === 'live' && Boolean(api);
  const [state, setState] = useState(() => loadState());
  const [keyword, setKeyword] = useState('');
  /** 类型筛选：all | same | complement | question | team */
  const [typeFilter, setTypeFilter] = useState('all');
  const [matches, setMatches] = useState([]);
  const [phase, setPhase] = useState('loading');
  const [selectedId, setSelectedId] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [social, setSocial] = useState(() => loadSocial());
  /** 后端是不是在给演示节点；整页据此决定角标文案，绝不含糊 */
  const [demo, setDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState('');
  const [hint, setHint] = useState('');
  const aliveRef = useRef(true);

  const history = useMemo(() => loadSearchHistory(), []);

  const vector = useMemo(
    () => buildVector({ rawTags: state.raw, searchHistory: history }),
    [state.raw, history]
  );

  // 只用前 6 个维度画雷达：轴太多会糊成一团，也读不出数值
  const axes = useMemo(
    () =>
      vector.dims
        .slice()
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 6)
        .sort((a, b) => a.id.localeCompare(b.id)),
    [vector]
  );

  /**
   * 给一个人补上「匹配类型」。
   * live 只认后端字段（没有就是同好）；mock 没有后端，用本机「我在找」现算。
   * 两条路都不从 reason 文案里猜类型 —— 猜错比不显示更糟。
   */
  const decorate = useCallback(
    (user) => {
      const local = isLive ? null : classifyLocally(loadState(), user);
      const id = isLive ? typeOf(user) : local?.type || typeOf(user);
      return {
        ...user,
        match_type: id,
        matched: local?.matched || user.matched || [],
        need: local?.need || ''
      };
    },
    [isLive]
  );

  /** 后端节点 → 列表项。reason 形如「微积分、深度学习（共同 2 / 并集 5）」，只做展示拆分 */
  const fromNode = useCallback(
    (node) => {
      const [names] = String(node.reason || '').split('（');
      const tags = names
        .split(/[、,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3);

      return decorate({
        ...node,
        department: '',
        bio: '',
        tags,
        online: false,
        dims: {}
      });
    },
    [decorate]
  );

  const scan = useCallback(async () => {
    setPhase('loading');
    try {
      const result = await fetchMatches({ vector, threshold: state.prefs.threshold });
      setMatches(result.users.map(decorate));
      setPhase(result.users.length ? 'ready' : 'empty');
    } catch (error) {
      setPhase('error');
      onToast?.(error?.message || '匹配结果读取失败。');
    }
  }, [vector, state.prefs.threshold, onToast, decorate]);

  // mock：标签一变就重算，画像更新立刻反映到结果上
  useEffect(() => {
    if (isLive) return undefined;
    const timer = setTimeout(scan, 260);
    return () => clearTimeout(timer);
  }, [isLive, scan]);

  /**
   * live：按后端节拍轮询。
   * 空结果 5 秒一轮、有节点 2 秒一轮；页面切到后台时降到 2 秒空转（不发请求），
   * 卸载或换账号立刻停并 abort，迟到的结果不会再写回。
   */
  useEffect(() => {
    if (!isLive) return undefined;
    let stopped = false;
    let timer = 0;
    let controller = null;

    const tick = async () => {
      if (stopped) return;
      if (document.hidden) {
        timer = window.setTimeout(tick, 2000);
        return;
      }
      controller = new AbortController();
      try {
        const result = await api.radar(controller.signal);
        if (stopped) return;
        setMatches(result.nodes.map(fromNode));
        setDemo(result.demo);
        setDemoNotice(result.demoNotice || '');
        setHint('');
        setPhase(result.nodes.length ? 'ready' : 'empty');
        timer = window.setTimeout(tick, api.pollDelay({ ttl_seconds: result.ttl }));
      } catch (error) {
        if (stopped || error?.name === 'AbortError') return;
        // 401 与普通网络错误都只是"这一轮没读到新数据"：保留已有结果，
        // 显示温和提示后继续轮询，不停止扫描、也不踢用户下线。
        setPhase('error');
        setHint('暂时没读到最新结果，正在自动重试，请稍等。');
        timer = window.setTimeout(tick, 5000);
      }
    };

    setPhase('loading');
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [isLive, api, fromNode]);

  /** 各类型的数量，筛选按钮上要用；点进去是 0 的按钮没有意义 */
  const typeCounts = useMemo(() => {
    const counts = { all: matches.length };
    for (const id of TYPE_ORDER) counts[id] = 0;
    for (const u of matches) counts[typeOf(u)] = (counts[typeOf(u)] || 0) + 1;
    return counts;
  }, [matches]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const byType = typeFilter === 'all' ? matches : matches.filter((u) => typeOf(u) === typeFilter);
    if (!kw) return byType;
    return byType.filter(
      (u) =>
        u.nickname.toLowerCase().includes(kw) ||
        u.department.toLowerCase().includes(kw) ||
        u.tags.some((t) => t.toLowerCase().includes(kw))
    );
  }, [matches, keyword, typeFilter]);

  const selected = matches.find((u) => u.user_id === selectedId) || null;
  const friendIds = new Set(social.friends.map((f) => f.userId));

  async function ask(user) {
    setBusyId(user.user_id);
    try {
      if (isLive) {
        // 正式模式：写进后端的 contact_requests，而不是本机 localStorage
        await api.createContact(
          { user_id: user.user_id, recipient_uid: user.user_id },
          `在兴趣雷达上看到我们都在关注「${user.tags?.[0] || '相关方向'}」。`
        );
        onToast?.('好友申请已发出，对方在「好友」页可以看到。');
        return;
      }
      const result = await sendFriendRequest({
        userId: user.user_id,
        nickname: user.nickname,
        department: user.department,
        note: `在兴趣雷达上看到我们都在关注「${user.tags?.[0] || '相关方向'}」。`
      });
      onToast?.(result.message);
      if (result.ok) setSocial(loadSocial());
    } catch (error) {
      onToast?.(error?.message || '申请发送失败，请稍后重试。');
    } finally {
      setBusyId('');
    }
  }

  /** 正式模式读后端公开资料（只含对方主动公开的字段） */
  async function showProfile(user) {
    if (!isLive) {
      onToast?.('演示模式下没有后端公开资料。');
      return;
    }
    try {
      const data = await api.publicProfile(user.user_id);
      const parts = [data.nickname];
      if (data.school) parts.push(data.school);
      if (data.department) parts.push(data.department);
      if (data.learning_intro) parts.push(data.learning_intro);
      if (data.discussion_intro) parts.push(data.discussion_intro);
      onToast?.(parts.join(' · '));
    } catch (error) {
      onToast?.(error?.message || '公开资料读取失败。');
    }
  }

  function selectUser(id) {
    setSelectedId(id);
    // 选中一个人也算一次行为信号，让画像「动」起来
    const user = matches.find((u) => u.user_id === id);
    if (user?.tags?.[0]) {
      logSearch(user.tags[0]);
    }
  }

  const compare =
    selected && !isLive
      ? Object.fromEntries(
          Object.entries(selected.dims || {}).filter(([k]) => axes.some((a) => a.id === k))
        )
      : null;

  return (
    <div className="page">
      <PageHead
        crumb={['实验室', '兴趣雷达']}
        onBack={onBack}
        aside={
          <>
            <button className="btn btn--quiet btn--sm" type="button" onClick={onGotoFriends}>
              好友 {social.friends.length}
            </button>
            <button className="btn btn--ghost btn--sm" type="button" onClick={onGotoTags}>
              兴趣标签
            </button>
            <button className="btn btn--ghost btn--sm" type="button" onClick={onGotoPrefs}>
              偏好开关
            </button>
            <ModeChip mode={mode} />
          </>
        }
      />

      <main className="page__body radarx__body">
        <div className="radarx__top">
          <div>
            <span className="eyebrow">Interest radar / 06</span>
            <h1 className="radarx__title">
              兴趣<span>雷达</span>
            </h1>
            <p className="radarx__desc">
              左边是你的兴趣分布，右边是和你同频的人。匹配度由系统综合计算，
              页面只负责展示，不会改动结果。
            </p>
          </div>
          <div className="radarx__status">
            {isLive && !demo ? (
              <span className="chip chip--moss">
                <i className="dot dot--live" aria-hidden="true" />
                实测节点 · 连续轮询中
              </span>
            ) : null}
            {isLive && demo ? (
              <span className="chip chip--amber">
                <i className="dot" aria-hidden="true" />
                演示数据 · 暂无真实设备
              </span>
            ) : null}
            {!isLive ? (
              <span className="chip chip--amber">
                <i className="dot" aria-hidden="true" />
                演示匹配 · 体验模式
              </span>
            ) : null}
            {/* 正式模式下可见性由后端 0.20 判定，本机阈值不参与，就别挂个会误导人的数字 */}
            <span className="chip chip--plain">
              {isLive ? '匹配度达标' : `匹配度 ≥ ${(state.prefs.threshold * 100).toFixed(0)}%`}
            </span>
          </div>
        </div>

        {isLive && demoNotice ? (
          <div className="radarx__notice" role="status">
            <p>{demoNotice}</p>
          </div>
        ) : null}

        {isLive && phase === 'error' ? (
          <div className="radarx__notice" role="status">
            <p>{hint || '暂时没读到最新结果，正在自动重试，请稍等。'}</p>
          </div>
        ) : null}

        {!state.raw.length ? (
          <div className="radarx__notice" role="status">
            <p>
              你还没有设置兴趣标签，雷达只能显示空结果。
              <button type="button" className="linkbtn" onClick={onGotoTags}>
                去设置标签 ↗
              </button>
            </p>
          </div>
        ) : null}

        <div className="radarx__grid">
          {/* 左：我的分布 */}
          <section className="xcard" aria-label="我的兴趣分布">
            <header className="xcard__head">
              <h2>我的分布</h2>
              <button type="button" className="linkbtn" onClick={onGotoTags}>
                调整 ↗
              </button>
            </header>
            <TagRadar dims={axes} compare={compare} height={300} />
            <ul className="xlegend">
              {axes.map((d) => (
                <li key={d.id}>
                  <span>{d.label}</span>
                  <span className="mono">{d.value.toFixed(2)}</span>
                </li>
              ))}
            </ul>
            <p className="xcard__note">
              权重随时间衰减：搜索记录半衰期 7 天，手动标签 21 天。
              {isLive ? (
                <>
                  这张分布图由<strong>本机标签</strong>算出，只用于展示；相似度与理由来自后端{' '}
                  <strong>jaccard-v1</strong>。
                </>
              ) : (
                <>
                  <strong>【模拟模式】</strong> 相似度由前端余弦计算，未接入后端。
                </>
              )}
            </p>
          </section>

          {/* 中：匹配列表 */}
          <section className="xcard" aria-label="匹配列表">
            <header className="xcard__head">
              <h2>
                附近的人 <b>{matches.length}</b>
              </h2>
              {!isLive ? (
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => {
                    seedIncomingRequest();
                    setSocial(loadSocial());
                    onToast?.('已生成一条待处理的好友申请，去好友页看看。');
                  }}
                >
                  模拟收到申请
                </button>
              ) : (
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => onGotoFriends?.()}
                >
                  查看好友申请
                </button>
              )}
            </header>

            <input
              className="tagsearch"
              value={keyword}
              placeholder="搜索昵称、院系或标签"
              aria-label="搜索匹配用户"
              onChange={(e) => setKeyword(e.target.value)}
            />

            {/* 四种匹配不是同一件事：同好聊得来，互补能成事，答疑解决问题，组队要谈分工。
                默认全看，让人自己按当天的目的挑一类。 */}
            <div className="mfilter" role="group" aria-label="按匹配类型筛选">
              <button
                type="button"
                className={`mfilter__btn${typeFilter === 'all' ? ' is-on' : ''}`}
                onClick={() => setTypeFilter('all')}
              >
                全部 <b>{typeCounts.all || 0}</b>
              </button>
              {TYPE_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`mfilter__btn mfilter__btn--${id}${
                    typeFilter === id ? ' is-on' : ''
                  }`}
                  onClick={() => setTypeFilter(id)}
                  title={MATCH_TYPES[id].why}
                >
                  {MATCH_TYPES[id].badge} <b>{typeCounts[id] || 0}</b>
                </button>
              ))}
            </div>

            {phase === 'loading' ? (
              <div className="skeleton" role="status" aria-label="正在匹配">
                <span style={{ width: '48%' }} />
                <span style={{ width: '84%' }} />
                <span style={{ width: '66%' }} />
              </div>
            ) : null}

            {phase === 'empty' || !filtered.length ? (
              <div className="tagempty">
                <p>
                  {keyword
                    ? '没有匹配这个关键词的人。'
                    : isLive
                      ? '这一轮没有可见节点。'
                      : '这一轮没有相似度达到阈值的用户。'}
                </p>
                <p className="tagempty__sub">
                  {keyword
                    ? '清空搜索框看看全部。'
                    : !isLive
                      ? '空结果不是故障。可以再加几条标签，或降低阈值。'
                      : demo
                        ? '演示模式已经开着，但还没达到出节点的条件 —— 通常是不够两个标准标签，先到「兴趣标签」补上。'
                        : '真实节点需要在场设备观察到对方的广播；没有硬件时，请让后端把 GRAVITY_RADAR_DEMO 打开再演示。'}
                </p>
              </div>
            ) : null}

            {phase !== 'loading' && filtered.length ? (
              <ul className="mlist" data-guide="match-list">
                {filtered.map((user, i) => (
                  <li key={user.user_id}>
                    <button
                      type="button"
                      className={`mrow${user.user_id === selectedId ? ' is-on' : ''}`}
                      onClick={() => selectUser(user.user_id)}
                      aria-pressed={user.user_id === selectedId}
                    >
                      <span className="mrow__rank">{String(i + 1).padStart(2, '0')}</span>
                      <span className="mrow__main">
                        <span className="mrow__name">
                          {user.nickname}
                          <em className={`mtype mtype--${typeOf(user)}`}>
                            {typeMeta(typeOf(user)).badge}
                          </em>
                          {friendIds.has(user.user_id) ? <em className="mrow__badge">好友</em> : null}
                        </span>
                        {user.department ? (
                          <span className="mrow__dep">{user.department}</span>
                        ) : null}
                        <span className="mrow__tags">
                          {user.tags.map((t) => (
                            <span key={t} className="chip chip--plain">
                              {t}
                            </span>
                          ))}
                        </span>
                      </span>
                      <span className="mrow__score">
                        {user.score.toFixed(2)}
                        <i>相似度</i>
                      </span>
                      <span className="mrow__bar">
                        <i style={{ width: `${Math.round(user.score * 100)}%` }} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {/* 右：对方资料 */}
          <section className="xcard" aria-label="对方公开资料">
            {selected ? (
              <>
                <header className="xcard__head">
                  <h2>{selected.nickname}</h2>
                  {isLive ? (
                    <span className="chip chip--plain">
                      {selected.last_seen ? `${Math.max(0, Math.round((Date.now() - selected.last_seen) / 1000))} 秒前观察到` : '刚观察到'}
                    </span>
                  ) : selected.online ? (
                    <span className="chip chip--moss">
                      <i className="dot dot--live" aria-hidden="true" />
                      在线
                    </span>
                  ) : (
                    <span className="chip chip--plain">离线</span>
                  )}
                </header>

                {selected.department ? <p className="xprofile__dep">{selected.department}</p> : null}
                {selected.bio ? <p className="xprofile__bio">{selected.bio}</p> : null}
                <p className="xprofile__reason">{selected.reason}</p>

                <div className={`matchbox matchbox--${typeOf(selected)}`}>
                  <p className="matchbox__title">{typeMeta(typeOf(selected)).title}</p>
                  <p className="matchbox__why">{typeMeta(typeOf(selected)).why}</p>
                  {selected.need ? (
                    <p className="matchbox__need">
                      你在找「<b>{selected.need}</b>」，他正好能对上
                      {selected.matched.length ? `：${selected.matched.join('、')}` : ''}。
                    </p>
                  ) : null}
                  <p className="matchbox__action">建议：{typeMeta(typeOf(selected)).action}</p>
                </div>

                <dl className="xprofile__kv">
                  <dt>相似度</dt>
                  <dd className="mono">{selected.score.toFixed(2)}</dd>
                  <dt>计算方法</dt>
                  <dd className="mono">{selected.method}</dd>
                  <dt>共同标签</dt>
                  <dd>{selected.tags.join(' · ') || '—'}</dd>
                  {isLive ? (
                    <>
                      <dt>信号强度</dt>
                      <dd className="mono">{selected.rssi} dBm</dd>
                    </>
                  ) : null}
                </dl>

                <div className="xprofile__acts">
                  {!isLive && friendIds.has(selected.user_id) ? (
                    <button
                      className="btn btn--primary btn--sm"
                      type="button"
                      onClick={() => onGotoChat(selected.user_id)}
                    >
                      发消息
                      <span className="arrow" aria-hidden="true">
                        →
                      </span>
                    </button>
                  ) : (
                    <button
                      className="btn btn--primary btn--sm"
                      type="button"
                      disabled={busyId === selected.user_id}
                      onClick={() => ask(selected)}
                    >
                      {busyId === selected.user_id ? '发送中…' : '发送好友申请'}
                    </button>
                  )}
                  <button
                    className="btn btn--quiet btn--sm"
                    type="button"
                    onClick={() => showProfile(selected)}
                  >
                    完整资料
                  </button>
                </div>

                <p className="xcard__note">
                  资料仅包含对方主动公开的部分。是否公开由对方在偏好里控制。
                </p>
              </>
            ) : (
              <div className="tagempty">
                <p>选一个人</p>
                <p className="tagempty__sub">
                  点中间列表里的任意一位，这里会显示他的公开资料，并把他的分布叠到左边的图上。
                </p>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
