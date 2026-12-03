import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead, ModeChip } from '../Common.jsx';
import {
  socialSummary,
  respondRequest,
  removeFriend,
  searchUsers,
  sendFriendRequest,
  seedIncomingRequest
} from '../interest/social.js';

/** 好友加入时间：只给一个短标签，不写完整日期 */
function since(at) {
  if (!at) return '';
  const days = Math.floor((Date.now() - at) / 86400000);
  if (days <= 0) return '今天加的好友';
  if (days === 1) return '昨天加的好友';
  if (days < 30) return `${days} 天前加的好友`;
  return `${Math.round(days / 30)} 个月前加的好友`;
}

/**
 * 好友页 /friends
 *
 * 四段：找同学（搜索）、待处理申请、我的好友、我发出的申请。
 * 搜索支持用户名、邮箱、手机号、昵称与院系，结果里的联系方式一律脱敏。
 */
export default function Friends({ onBack, onToast, onGotoChat, onGotoRadar, me, api = null, mode = 'mock' }) {
  const isLive = mode === 'live' && Boolean(api);
  const [data, setData] = useState(() => socialSummary());
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState([]);
  const [filter, setFilter] = useState('');
  const [confirmKick, setConfirmKick] = useState('');
  const kickTimer = useRef(0);
  const searchRef = useRef(null);

  /** 正式模式：申请和好友关系都来自后端 contact_requests；mock 模式仍用本机目录 */
  const loadData = useCallback(async () => {
    if (!isLive) {
      setData(socialSummary());
      return;
    }
    try {
      const [incomingRaw, outgoingRaw] = await Promise.all([
        api.contacts('incoming'),
        api.contacts('outgoing')
      ]);
      const asReq = (item) => ({
        id: item.id,
        userId: item.userId,
        nickname: item.nickname,
        department: '',
        note: item.message || '',
        username: '',
        revision: item.revision
      });
      const accepted = [...incomingRaw, ...outgoingRaw]
        .filter((item) => item.status === 'accepted')
        .map((item) => ({
          userId: String(item.otherUid),
          nickname: item.nickname,
          department: '',
          addedAt: item.createdAt
        }));
      setData({
        friends: accepted,
        incoming: incomingRaw.filter((i) => i.status === 'pending').map(asReq),
        outgoing: outgoingRaw.filter((i) => i.status === 'pending').map(asReq)
      });
    } catch (error) {
      onToast?.(error?.message || '读取好友申请失败。');
    }
  }, [isLive, api, onToast]);

  useEffect(() => {
    loadData();
    return () => window.clearTimeout(kickTimer.current);
  }, [loadData]);

  const runSearch = useCallback(
    async (keyword) => {
      const q = keyword.trim();
      if (!q) {
        setResults([]);
        setSearched(false);
        return;
      }
      setSearching(true);
      try {
        const result = isLive
          ? await api.searchUsers(q)
          : await searchUsers({ keyword: q, me });
        setResults(result.users);
        setSearched(true);
      } catch (error) {
        onToast?.(error?.message || '搜索失败，稍后重试。');
      } finally {
        setSearching(false);
      }
    },
    [me, onToast, isLive, api]
  );

  async function addFriend(person) {
    setBusy(person.userId);
    try {
      if (isLive) {
        await api.createContact({ user_id: person.uid || person.userId }, '想加个好友，一起交流。');
        onToast?.(`已向「${person.nickname}」发出申请。`);
        await loadData();
      } else {
        const result = await sendFriendRequest({
          userId: person.userId,
          username: person.username,
          nickname: person.nickname,
          department: person.department,
          note: ''
        });
        onToast?.(result.message);
        setData(socialSummary());
      }
      // 重跑一次搜索，把「加好友」换成「已申请」
      if (query.trim()) await runSearch(query);
    } catch (error) {
      onToast?.(error?.message || '发送申请失败，请稍后重试。');
    } finally {
      setBusy('');
    }
  }

  async function respond(req, accept) {
    setBusy(req.id);
    try {
      if (isLive) {
        await api.updateContact(req.id, accept ? 'accept' : 'reject', req.revision);
        onToast?.(accept ? '已同意，好友关系已更新。' : '已拒绝这条申请。');
        await loadData();
        return;
      }
      const result = await respondRequest({ requestId: req.id, accept });
      onToast?.(result.message);
      setData(socialSummary());
      if (query.trim()) await runSearch(query);
    } catch (error) {
      onToast?.(error?.message || '处理申请失败，请稍后重试。');
    } finally {
      setBusy('');
    }
  }

  async function kick(friend) {
    if (confirmKick !== friend.userId) {
      setConfirmKick(friend.userId);
      window.clearTimeout(kickTimer.current);
      kickTimer.current = window.setTimeout(() => setConfirmKick(''), 3200);
      return;
    }
    setConfirmKick('');
    setBusy(friend.userId);
    try {
      const result = await removeFriend({ userId: friend.userId });
      onToast?.(result.message);
      setData(socialSummary());
      if (query.trim()) await runSearch(query);
    } finally {
      setBusy('');
    }
  }

  const { friends, incoming, outgoing } = data;

  const shownFriends = useMemo(() => {
    const kw = filter.trim().toLowerCase();
    if (!kw) return friends;
    return friends.filter(
      (f) =>
        (f.nickname || '').toLowerCase().includes(kw) ||
        (f.username || '').toLowerCase().includes(kw) ||
        (f.department || '').toLowerCase().includes(kw)
    );
  }, [friends, filter]);

  return (
    <div className="page">
      <PageHead
        crumb={['实验室', '好友']}
        onBack={onBack}
        aside={
          <>
            <button className="btn btn--ghost btn--sm" type="button" onClick={onGotoRadar}>
              去雷达找同频的人
            </button>
            <ModeChip mode={mode} />
          </>
        }
      />

      <main className="page__body friends__body">
        <div className="friends__top">
          <div>
            <span className="eyebrow">Friends / 07</span>
            <h1 className="friends__title">
              好友<span>与同学</span>
            </h1>
            <p className="friends__desc">
              知道对方的用户名、邮箱或手机号就能搜到人。通过好友之后才能一对一聊天，
              你的好友列表不会向其他人公开。
            </p>
          </div>
          <div className="friends__kpis">
            <div>
              <b>{friends.length}</b>
              <span>好友</span>
            </div>
            <div>
              <b>{incoming.length}</b>
              <span>待处理</span>
            </div>
            <div>
              <b>{outgoing.length}</b>
              <span>已发出</span>
            </div>
          </div>
        </div>

        {/* ---------- 找同学 ---------- */}
        <section className="fcard fcard--search" aria-label="找同学">
          <header className="fcard__head">
            <h2>找同学</h2>
            <span className="fcard__hint">用户名 · 邮箱 · 手机号 · 昵称</span>
          </header>

          <form
            className="fsearch"
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(query);
            }}
          >
            <input
              ref={searchRef}
              className="fsearch__input"
              value={query}
              placeholder="输入用户名、邮箱或手机号"
              aria-label="搜索同学"
              autoComplete="off"
              data-guide="friend-search"
              onChange={(e) => {
                setQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setResults([]);
                  setSearched(false);
                }
              }}
            />
            <button
              className="btn btn--primary btn--sm"
              type="submit"
              disabled={!query.trim() || searching}
            >
              {searching ? '搜索中…' : '搜索'}
            </button>
          </form>

          <p className="fsearch__note">
            对方必须已经注册。搜到之后只显示脱敏的联系方式
            （<code>ch***@seu.edu.cn</code> / <code>138****0021</code>），
            完整账号不会回传给浏览器。
          </p>

          {searched ? (
            results.length ? (
              <ul className="sreslist">
                {results.map((person) => (
                  <li key={person.userId} className="sres">
                    <span className="sres__face" aria-hidden="true">
                      {person.nickname.slice(0, 1)}
                    </span>
                    <span className="sres__main">
                      <span className="sres__name">
                        {person.nickname}
                        <em>@{person.username}</em>
                      </span>
                      <span className="sres__dep">{person.department}</span>
                      <span className="sres__meta">
                        <b>{person.matchedBy}</b>
                        {person.emailMasked ? <span>{person.emailMasked}</span> : null}
                        {person.phoneMasked ? <span>{person.phoneMasked}</span> : null}
                      </span>
                    </span>
                    <span className="sres__act">
                      {person.friend ? (
                        <>
                          <span className="sres__state">已是好友</span>
                          <button
                            className="btn btn--ghost btn--sm"
                            type="button"
                            onClick={() => onGotoChat(person.userId)}
                          >
                            发消息
                          </button>
                        </>
                      ) : person.pending ? (
                        <span className="sres__state">已申请，等对方处理</span>
                      ) : person.incoming ? (
                        <button
                          className="btn btn--primary btn--sm"
                          type="button"
                          onClick={() => {
                            searchRef.current?.blur();
                            document.querySelector('.fcard--in')?.scrollIntoView({ behavior: 'smooth' });
                          }}
                        >
                          对方已申请
                        </button>
                      ) : (
                        <button
                          className="btn btn--primary btn--sm"
                          type="button"
                          disabled={busy === person.userId}
                          onClick={() => addFriend(person)}
                        >
                          {busy === person.userId ? '发送中…' : '加好友'}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="tagempty tagempty--tight">
                <p>没有找到「{query.trim()}」。</p>
                <p className="tagempty__sub">
                  用户名要完全一致或包含关键字；邮箱、手机号也支持部分匹配。
                  也可以让对方先注册。
                </p>
              </div>
            )
          ) : null}
        </section>

        {incoming.length ? (
          <section className="fcard fcard--in" aria-label="待处理的申请">
            <header className="fcard__head">
              <h2>待处理</h2>
              <span className="chip chip--accent">{incoming.length} 条</span>
            </header>
            <ul className="reqlist">
              {incoming.map((req) => (
                <li key={req.id} className="req">
                  <span className="req__face" aria-hidden="true">
                    {req.nickname.slice(0, 1)}
                  </span>
                  <span className="req__main">
                    <span className="req__name">
                      {req.nickname}
                      {req.username ? <em className="req__user">@{req.username}</em> : null}
                    </span>
                    <span className="req__dep">{req.department}</span>
                    {req.note ? <span className="req__note">{req.note}</span> : null}
                  </span>
                  <span className="req__acts">
                    <button
                      className="btn btn--primary btn--sm"
                      type="button"
                      disabled={busy === req.id}
                      onClick={() => respond(req, true)}
                    >
                      同意
                    </button>
                    <button
                      className="btn btn--quiet btn--sm"
                      type="button"
                      disabled={busy === req.id}
                      onClick={() => respond(req, false)}
                    >
                      拒绝
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="fcard" aria-label="我的好友">
          <header className="fcard__head">
            <h2>我的好友</h2>
            <span className="fcard__hint">{friends.length ? `${friends.length} 人` : ''}</span>
          </header>

          {friends.length > 3 ? (
            <input
              className="fsearch__input fsearch__input--filter"
              value={filter}
              placeholder="在我的好友里筛选"
              aria-label="筛选好友"
              onChange={(e) => setFilter(e.target.value)}
            />
          ) : null}

          {friends.length ? (
            shownFriends.length ? (
              <ul className="frilist">
                {shownFriends.map((f) => (
                  <li key={f.userId} className="fri">
                    <span className="req__face" aria-hidden="true">
                      {f.nickname.slice(0, 1)}
                    </span>
                    <span className="req__main">
                      <span className="req__name">
                        {f.nickname}
                        {f.username ? <em className="req__user">@{f.username}</em> : null}
                      </span>
                      <span className="req__dep">{f.department}</span>
                      <span className="req__since">{since(f.addedAt)}</span>
                    </span>
                    <span className="fri__acts">
                      <button
                        className="btn btn--ghost btn--sm"
                        type="button"
                        onClick={() => onGotoChat(f.userId)}
                      >
                        发消息
                      </button>
                      <button
                        className={`linkbtn linkbtn--danger${confirmKick === f.userId ? ' is-armed' : ''}`}
                        type="button"
                        disabled={busy === f.userId}
                        onClick={() => kick(f)}
                      >
                        {confirmKick === f.userId ? '再点一次确认移除' : '移除'}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="tagempty__sub">好友里没有匹配「{filter}」的人。</p>
            )
          ) : (
            <div className="tagempty">
              <p>还没有好友。</p>
              <p className="tagempty__sub">
                在上面搜索对方的用户名、邮箱或手机号；也可以去兴趣雷达找一个标签重合的人。
              </p>
              <button className="btn btn--primary btn--sm" type="button" onClick={onGotoRadar}>
                打开兴趣雷达
              </button>
            </div>
          )}
        </section>

        {outgoing.length ? (
          <section className="fcard" aria-label="我发出的申请">
            <header className="fcard__head">
              <h2>等待对方处理</h2>
            </header>
            <ul className="reqlist">
              {outgoing.map((req) => (
                <li key={req.id} className="req req--out">
                  <span className="req__face" aria-hidden="true">
                    {req.nickname.slice(0, 1)}
                  </span>
                  <span className="req__main">
                    <span className="req__name">
                      {req.nickname}
                      {req.username ? <em className="req__user">@{req.username}</em> : null}
                    </span>
                    <span className="req__dep">{req.department}</span>
                  </span>
                  <span className="req__state">已发出</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <p className="xcard__note">
          {isLive ? (
            <>
              好友申请与好友关系保存在服务器，换设备不会丢。雷达上发出申请后，对方在这里点「同意」即可成为好友。
              <button type="button" className="linkbtn" onClick={loadData}>刷新列表</button>
            </>
          ) : (
            <>
              搜索目录与好友关系目前保存在本机，换设备会丢。
              <strong>【演示模式】</strong>
              <code>GET /api/v1/users/search</code> · <code>POST /api/v1/friends/requests</code>
              <button
                type="button"
                className="linkbtn"
                onClick={() => {
                  seedIncomingRequest();
                  setData(socialSummary());
                  onToast?.('已生成一条待处理的好友申请。');
                }}
              >
                演示：模拟收到一条申请
              </button>
            </>
          )}
        </p>
      </main>
    </div>
  );
}
