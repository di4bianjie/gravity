import { useEffect, useRef, useState } from 'react';
import {
  NOTE_KINDS,
  RES_KINDS,
  MISTAKE_STATUS,
  dueLabel,
  timeAgo,
  day,
  weekStart
} from './store.js';

/* ---------- 小组件 ---------- */

function Bar({ value, total, tone = 'accent' }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className={`bar bar--${tone}`} role="presentation">
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

function Chk({ on, onClick, label }) {
  return (
    <button
      type="button"
      className={`chk${on ? ' is-on' : ''}`}
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onClick}
    >
      {on ? '✓' : ''}
    </button>
  );
}

function Empty({ text }) {
  return <p className="empty-line">{text}</p>;
}

/* ---------- 左栏：分组 ---------- */

export function Rail({ desk, act }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const input = useRef(null);

  useEffect(() => {
    if (creating) input.current?.focus();
  }, [creating]);

  function submit(event) {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    act.addGroup(value);
    setName('');
    setCreating(false);
  }

  return (
    <aside className="panel panel--rail">
      <div className="panel__head">
        <h2 className="panel__title">学习分组</h2>
        <span className="panel__num">{desk.groups.length}</span>
      </div>

      <ul className="groups">
        {desk.groups.map((g) => {
          const open =
            g.tasks.filter((t) => !t.done).length + g.points.filter((p) => !p.done).length;
          return (
            <li key={g.id}>
              <button
                type="button"
                className={`group${g.id === desk.activeId ? ' is-on' : ''}`}
                onClick={() => act.setActive(g.id)}
              >
                <span className="group__name">{g.name}</span>
                {g.main ? <span className="group__main">主攻</span> : null}
                <span className="group__n" aria-label={`${open} 项未完成`}>
                  {open}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {creating ? (
        <form className="group-new" onSubmit={submit}>
          <input
            ref={input}
            className="mini__input"
            value={name}
            maxLength={16}
            placeholder="比如：线性代数"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (!name.trim()) setCreating(false);
            }}
          />
          <button className="mini__btn" type="submit">
            建
          </button>
        </form>
      ) : (
        <button className="group-add" type="button" onClick={() => setCreating(true)}>
          <span aria-hidden="true">＋</span> 新建分组
        </button>
      )}

      <p className="panel__foot">分组只是文件夹，删掉不会动到别的组。</p>
    </aside>
  );
}

/* ---------- 清单：任务 + 考点 ---------- */

export function Checklist({ group, act }) {
  const [task, setTask] = useState('');
  const [due, setDue] = useState('');
  // 空日期的原生控件只会显示一串 yyyy/mm/日，看着像没写完的占位符；
  // 所以空着的时候先当普通输入框用、写自己的提示，点下去再换成日期控件并弹日历。
  const [dueOpen, setDueOpen] = useState(false);
  const dueRef = useRef(null);
  const [point, setPoint] = useState('');

  function openDue() {
    setDueOpen(true);
    requestAnimationFrame(() => {
      try {
        dueRef.current?.showPicker?.();
      } catch {
        /* Safari 之类不支持就算了，点开还是能手动选 */
      }
    });
  }

  const tasks = [...group.tasks].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    return (a.due || '9999').localeCompare(b.due || '9999');
  });
  const points = [...group.points].sort((a, b) => Number(a.done) - Number(b.done));
  const donePoints = group.points.filter((p) => p.done).length;

  return (
    <div className="split">
      <section className="pane">
        <div className="pane__head">
          <h3 className="pane__title">任务</h3>
          <span className="pane__meta">
            {group.tasks.filter((t) => !t.done).length} 项待完成
          </span>
        </div>

        <form
          className="mini mini--task"
          onSubmit={(e) => {
            e.preventDefault();
            const value = task.trim();
            if (!value) return;
            act.addTask(group.id, { title: value, due });
            setTask('');
            setDue('');
            // 收完就把日期收回去，不然输入框还亮着、显示一串 yyyy/mm/日
            dueRef.current?.blur();
            setDueOpen(false);
          }}
        >
          <input
            className="mini__input"
            value={task}
            maxLength={48}
            placeholder="作业、预习、订正、报告…"
            onChange={(e) => setTask(e.target.value)}
          />
          <label className="mini__field">
            <span className="mini__tag">截止</span>
            <input
              ref={dueRef}
              className="mini__date"
              type={dueOpen || due ? 'date' : 'text'}
              value={due}
              placeholder="选择日期"
              aria-label="截止时间"
              onFocus={openDue}
              onBlur={() => setDueOpen(false)}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <button className="mini__btn" type="submit">
            添加
          </button>
        </form>

        <ul className="lines">
          {tasks.map((t) => {
            const label = dueLabel(t.due);
            return (
              <li key={t.id} className={`line${t.done ? ' is-done' : ''}`}>
                <Chk
                  on={t.done}
                  label={t.title}
                  onClick={() => act.toggleTask(group.id, t.id)}
                />
                <span className="line__title">{t.title}</span>
                <span className={`due due--${t.done ? 'plain' : label.tone}`}>
                  {label.text}
                </span>
                <button
                  className="line__x"
                  type="button"
                  aria-label={`删除 ${t.title}`}
                  onClick={() => act.removeTask(group.id, t.id)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
        {tasks.length === 0 ? <Empty text="这个分组还没有任务。" /> : null}
      </section>

      <section className="pane">
        <div className="pane__head">
          <h3 className="pane__title">考点清单</h3>
          <span className="pane__meta">
            已掌握 {donePoints} / {group.points.length}
          </span>
        </div>

        <div className="pane__bar">
          <Bar value={donePoints} total={group.points.length} tone="moss" />
        </div>

        <form
          className="mini"
          onSubmit={(e) => {
            e.preventDefault();
            const value = point.trim();
            if (!value) return;
            act.addPoint(group.id, value);
            setPoint('');
          }}
        >
          <input
            className="mini__input"
            value={point}
            maxLength={40}
            placeholder="反函数求导、n 阶导数公式…"
            onChange={(e) => setPoint(e.target.value)}
          />
          <button className="mini__btn" type="submit">
            录入
          </button>
        </form>

        <ul className="lines lines--points">
          {points.map((p) => (
            <li key={p.id} className={`line${p.done ? ' is-done' : ''}`}>
              <Chk on={p.done} label={p.title} onClick={() => act.togglePoint(group.id, p.id)} />
              <span className="line__title">{p.title}</span>
              <span className="due due--plain">{p.done ? '已掌握' : '未掌握'}</span>
              <button
                className="line__x"
                type="button"
                aria-label={`删除 ${p.title}`}
                onClick={() => act.removePoint(group.id, p.id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        {points.length === 0 ? <Empty text="把要背、要推的知识点逐条录进来。" /> : null}
      </section>
    </div>
  );
}

/* ---------- 笔记与文件 ---------- */

export function NotesPane({ group, act, onOpen }) {
  const [kind, setKind] = useState(NOTE_KINDS[0]);
  const [title, setTitle] = useState('');

  const notes = [...group.notes].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <section className="pane pane--wide">
      <div className="pane__head">
        <h3 className="pane__title">笔记与文件</h3>
        <span className="pane__meta">{notes.length} 条 · 错题在下方收纳箱</span>
      </div>

      <form
        className="mini"
        onSubmit={(e) => {
          e.preventDefault();
          const value = title.trim();
          if (!value) return;
          act.addNote(group.id, { kind, title: value });
          setTitle('');
        }}
      >
        <select
          className="mini__select"
          value={kind}
          aria-label="类型"
          onChange={(e) => setKind(e.target.value)}
        >
          {NOTE_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          className="mini__input"
          value={title}
          maxLength={48}
          placeholder="新建一条笔记 / 文献 / 作业"
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="mini__btn" type="submit">
          新建
        </button>
      </form>

      <ul className="cards">
        {notes.map((n) => (
          <li key={n.id}>
            <button className="note" type="button" onClick={() => onOpen(n)}>
              <span className="note__kind">{n.kind}</span>
              <span className="note__title">{n.title}</span>
              <span className="note__meta">{timeAgo(n.updatedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      {notes.length === 0 ? (
        <Empty text="这里还空着。课堂笔记、课程论文、作业文件都可以先占个位。" />
      ) : null}
    </section>
  );
}

/* ---------- 资源索引 ---------- */

export function ResourcesPane({ group, act, onOpen, onToast }) {
  const [kind, setKind] = useState(RES_KINDS[0]);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');

  function host(value) {
    try {
      return new URL(value).host.replace(/^www\./, '');
    } catch {
      return '本地条目';
    }
  }

  return (
    <section className="pane pane--wide">
      <div className="pane__head">
        <h3 className="pane__title">学习资源</h3>
        <span className="pane__meta">绑定到「{group.name}」</span>
      </div>

      <form
        className="mini mini--res"
        onSubmit={(e) => {
          e.preventDefault();
          const value = title.trim();
          if (!value) return;
          act.addRes(group.id, { kind, title: value, url: url.trim() });
          setTitle('');
          setUrl('');
        }}
      >
        <select
          className="mini__select"
          value={kind}
          aria-label="资源类型"
          onChange={(e) => setKind(e.target.value)}
        >
          {RES_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          className="mini__input"
          value={title}
          maxLength={48}
          placeholder="课本、讲义、公式表、检索结果…"
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          className="mini__input mini__url"
          value={url}
          placeholder="链接（可留空）"
          onChange={(e) => setUrl(e.target.value)}
        />
        <button className="mini__btn" type="submit">
          绑定
        </button>
      </form>

      <ul className="cards">
        {group.resources.map((r) => (
          <li key={r.id}>
            <div className="res">
              <button className="res__main" type="button" onClick={() => onOpen(r)}>
                <span className="note__kind">{r.kind}</span>
                <span className="note__title">{r.title}</span>
                <span className="note__meta">{host(r.url)}</span>
              </button>
              <button
                className="res__x"
                type="button"
                aria-label={`删除 ${r.title}`}
                onClick={() => {
                  act.removeRes(group.id, r.id);
                  onToast?.('资源已移除。');
                }}
              >
                ×
              </button>
            </div>
          </li>
        ))}
      </ul>
      {group.resources.length === 0 ? (
        <Empty text="把常用的课本、讲义、公式表挂在这里，下次不用重新检索。" />
      ) : null}
    </section>
  );
}

/* ---------- 错题与疑问 ---------- */

function readShot(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 960;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}

export function MistakeBox({ desk, act, onOpen, onToast, onGotoCommunity }) {
  const [body, setBody] = useState('');
  const [shot, setShot] = useState('');
  const [groupId, setGroupId] = useState(desk.activeId);
  const [filter, setFilter] = useState('all');
  const fileRef = useRef(null);

  useEffect(() => setGroupId(desk.activeId), [desk.activeId]);

  async function takeFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const data = await readShot(file);
    if (data) setShot(data);
  }

  const list = desk.mistakes
    .filter((m) => filter === 'all' || m.status === filter)
    .sort((a, b) => b.createdAt - a.createdAt);

  const counts = {
    all: desk.mistakes.length,
    open: desk.mistakes.filter((m) => m.status === 'open').length,
    ask: desk.mistakes.filter((m) => m.status === 'ask').length,
    solved: desk.mistakes.filter((m) => m.status === 'solved').length
  };

  function groupName(id) {
    return desk.groups.find((g) => g.id === id)?.name || '未分组';
  }

  return (
    <section className="panel panel--mistakes">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">错题与疑问</h2>
          <p className="panel__sub">
            粘一张题目截图，写下卡在哪；弄懂之后把解析补在同一条里。
          </p>
        </div>
        <div className="seg seg--sm" role="tablist" aria-label="按状态筛选">
          {[
            ['all', '全部'],
            ['open', '待解决'],
            ['ask', '需讨论'],
            ['solved', '已弄懂']
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`seg__btn${filter === key ? ' is-on' : ''}`}
              onClick={() => setFilter(key)}
            >
              {label}
              <span className="seg__n">{counts[key]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="mt-grid">
        <div
          className="mt-add"
          onPaste={(e) => {
            const item = [...(e.clipboardData?.items || [])].find((i) =>
              i.type.startsWith('image/')
            );
            if (item) {
              e.preventDefault();
              takeFile(item.getAsFile());
            }
          }}
        >
          <textarea
            className="mt-add__text"
            value={body}
            maxLength={400}
            placeholder="题目条件、你算到哪一步、卡在哪里…&#10;截图可以直接 Ctrl/⌘ + V 粘进来。"
            onChange={(e) => setBody(e.target.value)}
          />

          {shot ? (
            <div className="mt-add__shot">
              <img src={shot} alt="题目截图预览" />
              <button type="button" className="mt-add__drop" onClick={() => setShot('')}>
                移除截图
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mt-add__paste"
              onClick={() => fileRef.current?.click()}
            >
              <span aria-hidden="true">＋</span> 选择题目截图，或直接粘贴
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => takeFile(e.target.files?.[0])}
          />

          <div className="mt-add__foot">
            <select
              className="mini__select"
              value={groupId}
              aria-label="归到哪个分组"
              onChange={(e) => setGroupId(e.target.value)}
            >
              {desk.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                if (!body.trim() && !shot) {
                  onToast?.('先写下问题，或者粘一张截图。');
                  return;
                }
                act.addMistake({ groupId, body: body.trim(), shot });
                setBody('');
                setShot('');
                onToast?.('已收进错题箱，状态是待解决。');
              }}
            >
              收进来
            </button>
          </div>
        </div>

        <div className="mt-list">
          {list.map((m) => (
            <article key={m.id} className={`mt mt--${m.status}`}>
              <div className="mt__top">
                <span className={`tag tag--${m.status}`}>{MISTAKE_STATUS[m.status]}</span>
                <span className="tag tag--plain">{groupName(m.groupId)}</span>
                <span className="mt__time">{timeAgo(m.createdAt)}</span>
              </div>
              <button type="button" className="mt__title" onClick={() => onOpen(m)}>
                {m.title}
              </button>
              {m.shot ? (
                <button type="button" className="mt__shot" onClick={() => onOpen(m)}>
                  <img src={m.shot} alt="题目截图" />
                </button>
              ) : null}
              {m.body && m.body.trim() !== m.title ? (
                <p className="mt__body">{m.body}</p>
              ) : null}
              {m.status === 'solved' && m.analysis ? (
                <p className="mt__analysis">
                  <b>解析</b>
                  {m.analysis}
                </p>
              ) : null}
              <div className="mt__acts">
                {m.status !== 'solved' ? (
                  <button
                    type="button"
                    className="linkbtn"
                    onClick={() => {
                      act.setStatus(m.id, 'solved');
                      onToast?.('标记为已弄懂，记得补上解析。');
                    }}
                  >
                    标记已弄懂
                  </button>
                ) : (
                  <button type="button" className="linkbtn" onClick={() => onOpen(m)}>
                    补充解析
                  </button>
                )}
                {m.status !== 'ask' && m.status !== 'solved' ? (
                  <button
                    type="button"
                    className="linkbtn"
                    onClick={() => {
                      act.setStatus(m.id, 'ask');
                      onToast?.('已标记为「需要去讨论」。');
                    }}
                  >
                    需要讨论
                  </button>
                ) : null}
                {m.status === 'ask' ? (
                  <button type="button" className="linkbtn" onClick={onGotoCommunity}>
                    去学术讨论 ↗
                  </button>
                ) : null}
                <button
                  type="button"
                  className="linkbtn linkbtn--danger"
                  onClick={() => act.removeMistake(m.id)}
                >
                  删除
                </button>
              </div>
            </article>
          ))}
          {list.length === 0 ? <Empty text="这一档暂时是空的。" /> : null}
        </div>
      </div>
    </section>
  );
}

/* ---------- 右栏 ---------- */

export function ProgressCard({ desk }) {
  const start = weekStart();
  const points = desk.groups.flatMap((g) => g.points);
  const tasks = desk.groups.flatMap((g) => g.tasks);
  const weekDone = points.filter((p) => p.done && p.doneAt && p.doneAt >= start).length;
  const solved = desk.mistakes.filter((m) => m.status === 'solved').length;
  const openTasks = tasks.filter((t) => !t.done);
  const nearest = openTasks
    .map((t) => t.due)
    .filter(Boolean)
    .sort()[0];
  const due = nearest ? dueLabel(nearest) : null;

  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">本周进度</h2>
        <span className="panel__num">{weekDone + solved}</span>
      </div>

      <div className="stat">
        <div className="stat__line">
          <span className="stat__num">{weekDone}</span>
          <span className="stat__label">完成考点</span>
          <span className="stat__of">/ {points.length}</span>
        </div>
        <Bar value={weekDone} total={Math.max(points.length, 1)} tone="moss" />
      </div>

      <div className="stat">
        <div className="stat__line">
          <span className="stat__num">{solved}</span>
          <span className="stat__label">解决错题</span>
          <span className="stat__of">/ {desk.mistakes.length}</span>
        </div>
        <Bar value={solved} total={Math.max(desk.mistakes.length, 1)} tone="accent" />
      </div>

      <div className="stat">
        <div className="stat__line">
          <span className="stat__num">{openTasks.length}</span>
          <span className="stat__label">待完成任务</span>
          {due ? <span className={`due due--${due.tone}`}>{due.text}</span> : null}
        </div>
      </div>
    </section>
  );
}

export function ReviewStrip({ desk, act, onToast }) {
  const today = day(0);
  const saved = desk.reviews.find((r) => r.date === today);
  const [learned, setLearned] = useState(saved?.learned || '');
  const [stuck, setStuck] = useState(saved?.stuck || '');
  const [plan, setPlan] = useState(saved?.plan || '');

  useEffect(() => {
    const next = desk.reviews.find((r) => r.date === today);
    setLearned(next?.learned || '');
    setStuck(next?.stuck || '');
    setPlan(next?.plan || '');
  }, [desk.reviews, today]);

  const past = [...desk.reviews]
    .filter((r) => r.date !== today)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 2);

  return (
    <section className="panel panel--review">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">今日复盘</h2>
          <p className="panel__sub">三句话就够，不用写成文章。</p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            act.saveReview({ learned: learned.trim(), stuck: stuck.trim(), plan: plan.trim() });
            onToast?.('今天的复盘已记下。');
          }}
        >
          {saved ? '更新今天' : '记下今天'}
        </button>
      </div>

      <div className="review-row">
        <label className="rv">
          <span>今天学了什么</span>
          <textarea
            className="rv__input"
            maxLength={70}
            value={learned}
            onChange={(e) => setLearned(e.target.value)}
          />
        </label>
        <label className="rv">
          <span>卡住的地方</span>
          <textarea
            className="rv__input"
            maxLength={70}
            value={stuck}
            onChange={(e) => setStuck(e.target.value)}
          />
        </label>
        <label className="rv">
          <span>明天计划</span>
          <textarea
            className="rv__input"
            maxLength={70}
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
          />
        </label>
      </div>

      {past.length ? (
        <ul className="rv-list">
          {past.map((r) => (
            <li key={r.id}>
              <span className="rv-list__date">{r.date.slice(5)}</span>
              <span className="rv-list__text">{r.learned || r.stuck || r.plan}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function RecentCard({ desk, onOpen }) {
  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">最近访问</h2>
        <span className="panel__hint">{desk.recent.length} 条</span>
      </div>
      <ul className="recent">
        {desk.recent.slice(0, 6).map((r) => (
          <li key={r.id}>
            <button type="button" className="recent__row" onClick={() => onOpen(r)}>
              <span className="recent__top">
                <span className="recent__kind">{r.kind}</span>
                <span className="recent__time">{timeAgo(r.at)}</span>
              </span>
              <span className="recent__title">{r.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {desk.recent.length === 0 ? <Empty text="打开过的笔记、错题、资料会排在这里。" /> : null}
    </section>
  );
}

/* ---------- 抽屉 ---------- */

export function Drawer({ title, meta, children, onClose }) {
  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="drawer" role="dialog" aria-modal="true" aria-label={title}>
      <button className="drawer__mask" type="button" aria-label="关闭" onClick={onClose} />
      <div className="drawer__body">
        <header className="drawer__head">
          <div>
            <h2 className="drawer__title">{title}</h2>
            {meta ? <p className="drawer__meta">{meta}</p> : null}
          </div>
          <button type="button" className="drawer__x" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </header>
        <div className="drawer__content">{children}</div>
      </div>
    </div>
  );
}
