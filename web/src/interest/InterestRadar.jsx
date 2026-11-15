import { useCallback, useEffect, useMemo, useState } from 'react';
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

/**
 * 兴趣雷达主页 /radar
 *
 * 结构：
 *   左 —— 我的标准化标签分布（SVG 雷达图）
 *   中 —— 按相似度降序的匹配列表（可搜索筛选）
 *   右 —— 选中的人：公开资料、共同标签、他的分布叠到图上、发好友申请
 *
 * 数据：vector 与 matches 都来自 tags.js。
 * 真实环境下 fetchMatches 会换成 GET /api/v1/ai/match。
 */
export default function InterestRadar({
  onBack,
  onToast,
  onGotoTags,
  onGotoPrefs,
  onGotoChat,
  onGotoFriends
}) {
  const [state, setState] = useState(() => loadState());
  const [keyword, setKeyword] = useState('');
  const [matches, setMatches] = useState([]);
  const [phase, setPhase] = useState('loading');
  const [selectedId, setSelectedId] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [social, setSocial] = useState(() => loadSocial());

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

  const scan = useCallback(async () => {
    setPhase('loading');
    try {
      const result = await fetchMatches({ vector, threshold: state.prefs.threshold });
      setMatches(result.users);
      setPhase(result.users.length ? 'ready' : 'empty');
    } catch (error) {
      setPhase('error');
      onToast?.(error?.message || '匹配结果读取失败。');
    }
  }, [vector, state.prefs.threshold, onToast]);

  // 标签变了就重新扫一遍，画像更新要立刻反映到结果上
  useEffect(() => {
    const timer = setTimeout(scan, 260);
    return () => clearTimeout(timer);
  }, [scan]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) return matches;
    return matches.filter(
      (u) =>
        u.nickname.toLowerCase().includes(kw) ||
        u.department.toLowerCase().includes(kw) ||
        u.tags.some((t) => t.toLowerCase().includes(kw))
    );
  }, [matches, keyword]);

  const selected = matches.find((u) => u.user_id === selectedId) || null;
  const friendIds = new Set(social.friends.map((f) => f.userId));

  async function ask(user) {
    setBusyId(user.user_id);
    try {
      const result = await sendFriendRequest({
        userId: user.user_id,
        nickname: user.nickname,
        department: user.department,
        note: `在兴趣雷达上看到我们都在关注「${user.tags?.[0] || '相关方向'}」。`
      });
      onToast?.(result.message);
      if (result.ok) setSocial(loadSocial());
    } finally {
      setBusyId('');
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

  const compare = selected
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
            <ModeChip mode="mock" />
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
              左边是你的标签分布，右边是同频的人。相似度由服务端算，
              页面只按它排序，不改分数。
            </p>
          </div>
          <div className="radarx__status">
            <span className="chip chip--amber">
              <i className="dot" aria-hidden="true" />
              模拟匹配 · 未接入 AI
            </span>
            <span className="chip chip--plain">
              阈值 {state.prefs.threshold.toFixed(2)}
            </span>
          </div>
        </div>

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
              <strong>【等待后端AI接口对接】</strong> 当前由前端模拟。
            </p>
          </section>

          {/* 中：匹配列表 */}
          <section className="xcard" aria-label="匹配列表">
            <header className="xcard__head">
              <h2>
                同频的人 <b>{matches.length}</b>
              </h2>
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
            </header>

            <input
              className="tagsearch"
              value={keyword}
              placeholder="搜索昵称、院系或标签"
              aria-label="搜索匹配用户"
              onChange={(e) => setKeyword(e.target.value)}
            />

            {phase === 'loading' ? (
              <div className="skeleton" role="status" aria-label="正在匹配">
                <span style={{ width: '48%' }} />
                <span style={{ width: '84%' }} />
                <span style={{ width: '66%' }} />
              </div>
            ) : null}

            {phase === 'empty' || !filtered.length ? (
              <div className="tagempty">
                <p>{keyword ? '没有匹配这个关键词的人。' : '这一轮没有相似度达到阈值的用户。'}</p>
                <p className="tagempty__sub">
                  {keyword
                    ? '清空搜索框看看全部。'
                    : '空结果不是故障。可以再加几条标签，或降低阈值。'}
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
                          {friendIds.has(user.user_id) ? <em className="mrow__badge">好友</em> : null}
                        </span>
                        <span className="mrow__dep">{user.department}</span>
                        <span className="mrow__tags">
                          {user.tags.map((t) => (
                            <span key={t} className="chip chip--plain">
                              {t}
                            </span>
                          ))}
                        </span>
                      </span>
                      <span className="mrow__score">
                        {user.score.toFixed(4)}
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
                  {selected.online ? (
                    <span className="chip chip--moss">
                      <i className="dot dot--live" aria-hidden="true" />
                      在线
                    </span>
                  ) : (
                    <span className="chip chip--plain">离线</span>
                  )}
                </header>

                <p className="xprofile__dep">{selected.department}</p>
                <p className="xprofile__bio">{selected.bio}</p>
                <p className="xprofile__reason">{selected.reason}</p>

                <dl className="xprofile__kv">
                  <dt>相似度</dt>
                  <dd className="mono">{selected.score.toFixed(4)}</dd>
                  <dt>计算方法</dt>
                  <dd className="mono">{selected.method}</dd>
                  <dt>共同标签</dt>
                  <dd>{selected.tags.join(' · ') || '—'}</dd>
                </dl>

                <div className="xprofile__acts">
                  {friendIds.has(selected.user_id) ? (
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
                    onClick={() => onToast?.('公开资料读取需要 /users/{uid} 的授权规则，待后端确认。')}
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
