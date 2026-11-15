import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead, ModeChip } from '../Common.jsx';
import { loadThread, sendMessage, loadSocial } from '../interest/social.js';
import { fetchMatches, loadState, buildVector, loadSearchHistory } from '../interest/tags.js';

/**
 * 一对一私聊 /chat/:userId
 *
 * 消息只在好友之间允许；不是好友时给一个明确的出口，不是空白页。
 * 刷新还在（本地存储），但没有实时推送 —— 页面上写明这一点。
 */

function timeText(at) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function Chat({ userId, onBack, onToast, onGotoFriends }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [peer, setPeer] = useState(null);
  const [phase, setPhase] = useState('loading');
  const bottom = useRef(null);

  const social = loadSocial();
  const friend = social.friends.find((f) => f.userId === userId);

  // 昵称与院系：好友表里有就用，没有就去匹配池里捞（刚加完好友还没刷新时）
  useEffect(() => {
    let alive = true;
    async function resolvePeer() {
      if (friend) {
        setPeer({ nickname: friend.nickname, department: friend.department });
        return;
      }
      const state = loadState();
      const vector = buildVector({ rawTags: state.raw, searchHistory: loadSearchHistory() });
      const result = await fetchMatches({ vector });
      if (!alive) return;
      const found = result.users.find((u) => u.user_id === userId);
      setPeer(
        found
          ? { nickname: found.nickname, department: found.department }
          : { nickname: userId, department: '未知院系' }
      );
    }
    resolvePeer();
    return () => {
      alive = false;
    };
  }, [userId, friend]);

  useEffect(() => {
    let alive = true;
    loadThread(userId).then((list) => {
      if (!alive) return;
      setMessages(list);
      setPhase('ready');
    });
    return () => {
      alive = false;
    };
  }, [userId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const submit = useCallback(
    async (event) => {
      event?.preventDefault();
      const text = draft.trim();
      if (!text || busy) return;
      setBusy(true);
      setDraft('');
      // 先上屏再等回执：本机消息没有延迟，等网络会让输入框卡住
      setMessages((prev) => [
        ...prev,
        { id: `tmp_${Date.now()}`, from: 'me', text, at: Date.now() }
      ]);
      try {
        const result = await sendMessage({ userId, text });
        if (!result.ok) onToast?.(result.message);
        else setMessages((prev) => prev.concat(result.reply ? [result.reply] : []));
      } catch (error) {
        onToast?.(error?.message || '发送失败。');
      } finally {
        setBusy(false);
      }
    },
    [draft, busy, userId, onToast]
  );

  if (!friend) {
    return (
      <div className="page">
        <PageHead crumb={['实验室', '好友', '聊天']} onBack={onBack} aside={<ModeChip mode="mock" />} />
        <main className="page__body chat__body">
          <div className="tagempty">
            <p>你们还不是好友。</p>
            <p className="tagempty__sub">
              私聊只在好友之间开放。先去好友页处理申请，或到雷达上找同频的人。
            </p>
            <button className="btn btn--primary btn--sm" type="button" onClick={onGotoFriends}>
              去好友页
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="page page--chat">
      <PageHead
        crumb={['实验室', '好友', peer?.nickname || '聊天']}
        onBack={onBack}
        aside={<ModeChip mode="mock" />}
      />

      <main className="page__body chat__body">
        <header className="chat__peer">
          <span className="chat__face" aria-hidden="true">
            {(peer?.nickname || '?').slice(0, 1)}
          </span>
          <span>
            <b>{peer?.nickname || '…'}</b>
            <em>{peer?.department || ''}</em>
          </span>
          <button className="btn btn--quiet btn--sm" type="button" onClick={onGotoFriends}>
            好友列表
          </button>
        </header>

        <div className="chat__scroll" role="log" aria-live="polite">
          {phase === 'loading' ? (
            <div className="skeleton" role="status" aria-label="正在读取消息">
              <span style={{ width: '46%' }} />
              <span style={{ width: '68%' }} />
            </div>
          ) : null}

          {messages.map((m) => (
            <div key={m.id} className={`bubble bubble--${m.from}`}>
              <p>{m.text}</p>
              <time>{timeText(m.at)}</time>
            </div>
          ))}

          {!messages.length && phase === 'ready' ? (
            <p className="tagempty__sub">还没有消息。说点具体的事，比打招呼更容易聊下去。</p>
          ) : null}

          <span ref={bottom} />
        </div>

        <form className="chat__compose" onSubmit={submit}>
          <input
            className="chat__input"
            value={draft}
            maxLength={500}
            placeholder="写点什么…（Enter 发送）"
            aria-label="消息输入框"
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="btn btn--primary btn--sm" type="submit" disabled={!draft.trim() || busy}>
            发送
          </button>
        </form>

        <p className="xcard__note">
          消息只存在本机，刷新还在，但没有实时推送。
          <strong>【等待后端接口对接】</strong>
          <code>GET/POST /api/v1/chat/{'{userId}'}/messages</code>
        </p>
      </main>
    </div>
  );
}
