import { useState } from 'react';
import { PageHead, PageTitle, ModeChip } from '../Common.jsx';
import { useTask } from '../hooks.js';

const SUGGESTIONS = [
  '有什么办法降低 BLE 扫描的丢包？',
  '帮我找一个做过触觉反馈的人',
  '虚拟实验室里怎么让人知道物件可点？'
];

export default function Terminal({ api, mode, onBack }) {
  const [value, setValue] = useState('');
  const [asked, setAsked] = useState('');
  const [lines, setLines] = useState([]);
  const task = useTask();

  async function submit(event) {
    event.preventDefault();
    const query = value.trim();
    if (!query) return;
    setAsked(query);
    const ok = await task.run(async () => {
      const results = await api.search(query);
      setLines(results);
    });
    if (!ok) setLines([]);
  }

  return (
    <div className="page">
      <PageHead crumb={['实验室', 'AI 检索']} onBack={onBack} aside={<ModeChip mode={mode} />} />

      <main className="page__body">
        <PageTitle
          eyebrow="Terminal / 02"
          title={
            <>
              检索<span>台</span>
            </>
          }
          desc="把问题说清楚，比把问题说漂亮更有用。检索台只做三件事：找文献线索、找做过这件事的人、帮你把问题改写成可被反驳的句子。"
          aside={<span className="chip">模型接口待 B 冻结</span>}
        />

        <div className="two-col">
          <section>
            <form onSubmit={submit} className="card" style={{ padding: 18 }}>
              <label className="field">
                <span>向检索台提问</span>
                <input
                  className="input"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="例如：ESP32 的 BLE 扫描在人多时丢包严重，有什么工程上的缓解办法？"
                  disabled={task.busy}
                />
              </label>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn--primary" type="submit" disabled={task.busy}>
                  {task.busy ? '正在检索…' : '开始检索'}
                </button>
                <span style={{ fontSize: 12, color: 'var(--muted-2)' }}>
                  按 Enter 也可以
                </span>
              </div>
              <div className="suggestions">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="suggestion"
                    onClick={() => setValue(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </form>

            {task.error ? (
              <p role="alert" style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 14 }}>
                {task.error}
              </p>
            ) : null}

            {asked ? (
              <div className="terminal-output" aria-live="polite">
                <p className="section-label" style={{ marginTop: 8 }}>
                  检索结果 · {asked}
                </p>
                {lines.map((line) => (
                  <div className="terminal-line" key={line.mark}>
                    <span className="terminal-line__mark">{line.mark}</span>
                    <span>{line.text}</span>
                  </div>
                ))}
                {mode === 'mock' && lines.length ? (
                  <p style={{ fontSize: 12, color: 'var(--muted-2)', lineHeight: 1.8 }}>
                    以上为本地预置的模拟回答，用于验证页面结构与阅读节奏；不调用任何模型，
                    也不代表真实检索结果。
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>

          <aside className="card">
            <div className="card__head">
              <h2 className="card__title">它能看见什么</h2>
            </div>
            <dl className="profile-row">
              <dt>可见</dt>
              <dd>公开的问题、公开标签、以及主动同意被发现的人</dd>
            </dl>
            <dl className="profile-row">
              <dt>不可见</dt>
              <dd>未公开的资料、撤回发现的设备、任何设备 MAC 与精确位置</dd>
            </dl>
            <dl className="profile-row">
              <dt>不做</dt>
              <dd>不替你发送消息，不替你提交申请，不把分数解释成成功率</dd>
            </dl>
            <p style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.9, marginTop: 16 }}>
              检索是入口，不是结论。真正的下一步，通常是把检索到的那个人约到桌前。
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
}
