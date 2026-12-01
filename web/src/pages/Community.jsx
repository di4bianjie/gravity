import { useCallback, useState, useMemo } from 'react';
import { useResource, useTask } from '../hooks.js';
import { PageHead, PageTitle, LoadState, EmptyState, ModeChip } from '../Common.jsx';

export default function Community({ api, mode, onBack }) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState('');

  const load = useCallback(
    (signal) => api.questions(query, signal),
    [api, query, version]
  );
  const result = useResource(load);
  const task = useTask();

  async function submit(event) {
    event.preventDefault();
    const ok = await task.run(() => api.ask(draft));
    if (ok) {
      setDraft('');
      setQuery('');
      setInput('');
      setVersion((v) => v + 1);
    }
  }

  // 列表统一归一成数组：数据源（后端/mock）任何一处返回非数组都不该让整页崩掉
  const list = Array.isArray(result.data) ? result.data : [];

  // 标签索引：只用当前列表里真实出现过的标签，不另外编一份
  const tags = useMemo(() => {
    const map = new Map();
    list.forEach((q) => {
      (Array.isArray(q.tags) ? q.tags : []).forEach((t) => map.set(t, (map.get(t) || 0) + 1));
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [list]);

  return (
    <div className="page">
      <PageHead crumb={['实验室', '学术讨论']} onBack={onBack} aside={<ModeChip mode={mode} />} />

      <main className="page__body">
        <PageTitle
          eyebrow="Bookshelf / 01"
          title={
            <>
              书架与<span>讨论</span>
            </>
          }
          desc="从书架上抽出一张便签，就是一个正在被认真对待的问题。这里只展示正文与回答，不渲染任何富文本。"
          aside={<span className="chip">当前 {list.length} 个问题</span>}
        />

        <div className="two-col">
          <section className="card">
            <form
              className="card__head"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(input);
              }}
              style={{ gap: 10 }}
            >
              <label className="field" style={{ flex: 1, marginBottom: 0 }}>
                <span className="sr-only">搜索问题</span>
                <input
                  className="input"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="搜索问题、作者或标签，例如：BLE"
                />
              </label>
              <button className="btn btn--ghost" type="submit">
                检索
              </button>
            </form>

            <LoadState phase={result.phase} message={result.message} onRetry={() => setVersion((v) => v + 1)} />

            {result.phase === 'ready' && list.length === 0 ? (
              <EmptyState
                title="没有匹配的问题"
                desc="读取成功，只是这个关键词下还没有人开口。可以清空搜索，或自己发第一个问题。"
              />
            ) : null}

            {result.phase === 'ready' && list.length > 0 ? (
              <div className="q-list">
                {list.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    className="q-item"
                    onClick={() => setSelected(q)}
                  >
                    <span className="q-item__id">{q.id}</span>
                    <span>
                      <span className="q-item__body">{q.body || q.title || '（无标题）'}</span>
                      <span className="tags">
                        {(Array.isArray(q.tags) ? q.tags : []).map((t) => (
                          <span className="chip" key={t}>
                            {t}
                          </span>
                        ))}
                      </span>
                    </span>
                    <span className="q-item__meta">
                      {Number(q.answers ?? 0)} 回答 · {q.ago || '刚刚'}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}

            <form onSubmit={submit} style={{ marginTop: 20 }}>
              <label className="field">
                <span>新问题</span>
                <textarea
                  className="textarea"
                  required
                  maxLength={2000}
                  value={draft}
                  disabled={task.busy}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="把问题写成一句可以被反驳的陈述，会更容易遇到愿意讨论的人。"
                />
              </label>
              <button className="btn btn--primary" disabled={task.busy} type="submit">
                {task.busy ? '正在发布…' : '发布到书架'}
              </button>
              {task.error ? (
                <p role="alert" style={{ color: 'var(--danger)', fontSize: 13, marginTop: 10 }}>
                  {task.error}
                </p>
              ) : null}
            </form>
          </section>

          <aside className="aside-stack">
            {selected ? (
              <Answers key={selected.id} api={api} question={selected} />
            ) : (
              <>
                <div className="state" style={{ padding: '38px 22px' }}>
                  <span className="state__icon" aria-hidden="true">
                    ▤
                  </span>
                  <h3>还没有抽出一张</h3>
                  <p>点击左侧任意问题，读取它的回答；切换问题时，回答编辑器会按问题编号重建，避免草稿串题。</p>
                </div>

                {tags.length ? (
                  <section className="card tag-index">
                    <div className="card__head">
                      <h2 className="card__title">标签索引</h2>
                      <span className="tag-index__hint">点一个，按标签找</span>
                    </div>
                    <div className="tags">
                      {tags.map(([tag, count]) => (
                        <button
                          key={tag}
                          type="button"
                          className="chip chip--tap"
                          onClick={() => {
                            setInput(tag);
                            setQuery(tag);
                          }}
                        >
                          {tag}
                          <b>{count}</b>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

function Answers({ api, question }) {
  const [body, setBody] = useState('');
  const [version, setVersion] = useState(0);
  const load = useCallback(
    (signal) => api.answers(question.id, signal),
    [api, question.id, version]
  );
  const result = useResource(load);
  const task = useTask();

  async function submit(event) {
    event.preventDefault();
    const ok = await task.run(() => api.answer(question.id, body));
    if (ok) {
      setBody('');
      setVersion((v) => v + 1);
    }
  }

  return (
    <section className="card">
      <div className="card__head">
        <h2 className="card__title" style={{ fontSize: 15, lineHeight: 1.5 }}>
          {question.body}
        </h2>
      </div>

      <LoadState phase={result.phase} message={result.message} />

      {result.phase === 'ready' && result.data.length === 0 ? (
        <p style={{ fontSize: 12.5, color: 'var(--muted)' }}>
          还没有人回答。第一个回答不必完美，只要具体。
        </p>
      ) : null}

      {result.phase === 'ready'
        ? result.data.map((a) => (
            <article className="answer" key={a.id}>
              <span className="answer__who">{a.who}</span>
              <p className="answer__body">{a.body}</p>
            </article>
          ))
        : null}

      <form onSubmit={submit} style={{ marginTop: 16 }}>
        <label className="field">
          <span>我的回答</span>
          <textarea
            className="textarea"
            required
            maxLength={2000}
            disabled={task.busy}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="写下你的经验或反例。"
          />
        </label>
        <button className="btn" disabled={task.busy} type="submit">
          {task.busy ? '正在提交…' : '提交回答'}
        </button>
        {task.error ? (
          <p role="alert" style={{ color: 'var(--danger)', fontSize: 13, marginTop: 10 }}>
            {task.error}
          </p>
        ) : null}
      </form>
    </section>
  );
}
