import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHead, ModeChip } from '../Common.jsx';
import { loadThread, sendMessage, loadSocial } from '../interest/social.js';
import { fetchMatches, loadState, buildVector, loadSearchHistory } from '../interest/tags.js';

/**
 * 一对一私聊 /chat/:userId
 *
 * 消息只在好友之间允许；不是好友时给一个明确的出口，不是空白页。
 * 正式模式消息存后端（跨设备可见）；演示模式存本机（换设备会丢）。
 */

function timeText(at) {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function Chat({ userId, onBack, onToast, onGotoFriends, api = null, mode = 'mock' }) {
  const isLive = mode === 'live' && Boolean(api);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [peer, setPeer] = useState(null);
  const [friend, setFriend] = useState(null);
  const [checking, setChecking] = useState(isLive);
  const [phase, setPhase] = useState('loading');
  const bottom = useRef(null);

  // 好友关系：正式模式读后端 contact_requests（accepted），演示模式读本机
  useEffect(() => {
    let alive = true;
    async function resolveFriend() {
      if (!isLive) {
        const local = loadSocial().friends.find((f) => f.userId === userId);
        if (!alive) return;
        setFriend(local || null);
        setPeer(
          local
            ? { nickname: local.nickname, department: local.department }
            : { nickname: userId, department: '未知院系' }
        );
        setChecking(false);
        return;
      }
      try {
        const [incoming, outgoing] = await Promise.all([
          api.contacts('incoming'),
          api.contacts('outgoing')
        ]);
        const hit = [...incoming, ...outgoing].find(
          (item) => item.status === 'accepted' && String(item.otherUid) === String(userId)
        );
        if (!alive) return;
        setFriend(hit || null);
        setPeer(
          hit
            ? { nickname: hit.nickname, department: '' }
            : { nickname: userId, department: '未知院系' }
        );
      } catch (error) {
        if (alive) onToast?.(error?.message || '读取好友关系失败。');
      } finally {
        if (alive) setChecking(false);
      }
    }
    resolveFriend();
    return () => {
      alive = false;
    };
  }, [isLive, api, userId, onToast]);

  useEffect(() => {
    let alive = true;
    async function loadMessages() {
      try {
        if (isLive) {
          const list = await api.messages(userId);
          if (!alive) return;
          setMessages(list);
          await api.markRead(userId).catch(() => {});
        } else {
          const list = await loadThread(userId);
          if (!alive) return;
          setMessages(list);
        }
      } catch (error) {
        if (alive) onToast?.(error?.message || '消息读取失败。');
      } finally {
        if (alive) setPhase('ready');
      }
    }
    loadMessages();
    return () => {
      alive = false;
    };
  }, [isLive, api, userId, onToast]);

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
      try {
        if (isLive) {
          // 正式模式：以服务器回执为准，避免失败时显示一条不存在的消息
          const sent = await api.sendMessage(userId, text);
          setMessages((prev) => prev.concat(sent));
        } else {
          // 演示模式：先上屏，本机消息没有延迟
          setMessages((prev) => [
            ...prev,
            { id: `tmp_${Date.now()}`, from: 'me', text, at: Date.now() }
          ]);
          const result = await sendMessage({ userId, text });
          if (!result.ok) onToast?.(result.message);
          else setMessages((prev) => prev.concat(result.reply ? [result.reply] : []));
        }
      } catch (error) {
        onToast?.(error?.message || '发送失败。');
      } finally {
        setBusy(false);
      }
    },
    [draft, busy, userId, onToast, isLive, api]
  );

  if (checking) {
    return (
      <div className="page">
        <PageHead crumb={['实验室', '好友', '聊天']} onBack={onBack} aside={<ModeChip mode={mode} />} />
        <main className="page__body chat__body">
          <div className="tagempty"><p>正在确认好友关系…</p></div>
        </main>
      </div>
    );
  }

  if (!friend) {
    return (
      <div className="page">
        <PageHead crumb={['实验室', '好友', '聊天']} onBack={onBack} aside={<ModeChip mode={mode} />} />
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
        aside={<ModeChip mode={mode} />}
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
          {isLive ? (
            <>会话保存在服务器，换设备登录同一账号仍能看到。新消息需要刷新或重进会话才会出现。</>
          ) : (
            <>
              消息只存在本机，刷新还在，但换设备会丢。
              <strong>【演示模式】</strong>
              <code>POST /api/v1/messages</code>
            </>
          )}
        </p>
      </main>
    </div>
  );
}
