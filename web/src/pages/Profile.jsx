import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useResource, useTask } from '../hooks.js';
import { PageHead, ModeChip } from '../Common.jsx';
import '../desk/desk.css';
import {
  loadDesk,
  saveDesk,
  uid,
  day,
  NOTE_KINDS,
  MISTAKE_STATUS
} from '../desk/store.js';
import {
  Rail,
  Checklist,
  NotesPane,
  ResourcesPane,
  MistakeBox,
  ProgressCard,
  ReviewStrip,
  RecentCard,
  Drawer
} from '../desk/sections.jsx';
import { loadState, buildVector, loadSearchHistory } from '../interest/tags.js';

const TABS = [
  { id: 'list', label: '学习清单' },
  { id: 'notes', label: '笔记与文件' },
  { id: 'res', label: '资源索引' }
];

export default function Profile({
  api,
  mode,
  onBack,
  onToast,
  onGotoCommunity,
  onGotoTags,
  onGotoPrefs,
  onGotoRadar,
  onGotoFriends
}) {
  // 进书桌默认打开「当前主攻」那一组；当页里切换分组照常记在 activeId 上
  const [desk, setDesk] = useState(() => {
    const data = loadDesk();
    const main = data.groups.find((g) => g.main);
    return main ? { ...data, activeId: main.id } : data;
  });
  const [tab, setTab] = useState('list');
  const [drawer, setDrawer] = useState(null); // { type:'note'|'mistake'|'res', id }
  const [renaming, setRenaming] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const renameRef = useRef(null);

  // 写盘失败（多半是截图把 localStorage 撑爆了）不要静默
  useEffect(() => {
    if (!saveDesk(desk)) onToast?.('本机存储写不进去了，可能是截图太多，先删几条再试。');
  }, [desk, onToast]);

  const update = useCallback((fn) => {
    setDesk((prev) => {
      const next = JSON.parse(JSON.stringify(prev));
      fn(next);
      return next;
    });
  }, []);

  const group = desk.groups.find((g) => g.id === desk.activeId) || desk.groups[0];

  const act = useMemo(
    () => ({
      setActive(id) {
        update((d) => {
          d.activeId = id;
        });
        setRenaming(false);
      },
      addGroup(name) {
        update((d) => {
          const g = {
            id: uid(),
            name,
            main: false,
            createdAt: Date.now(),
            points: [],
            tasks: [],
            notes: [],
            resources: []
          };
          d.groups.push(g);
          d.activeId = g.id;
        });
        onToast?.(`已建分组「${name}」。`);
      },
      renameGroup(id, name) {
        update((d) => {
          const g = d.groups.find((x) => x.id === id);
          if (g) g.name = name;
        });
      },
      removeGroup(id) {
        update((d) => {
          if (d.groups.length <= 1) return;
          d.groups = d.groups.filter((g) => g.id !== id);
          d.mistakes = d.mistakes.filter((m) => m.groupId !== id);
          if (d.activeId === id) d.activeId = d.groups[0].id;
        });
        onToast?.('分组已删除。');
      },
      setMain(id) {
        update((d) => {
          d.groups.forEach((g) => {
            g.main = g.id === id;
          });
        });
        onToast?.('下次进书桌，默认打开这个分组。');
      },
      addTask(gid, { title, due }) {
        update((d) => {
          d.groups.find((g) => g.id === gid)?.tasks.push({ id: uid(), title, due, done: false });
        });
      },
      toggleTask(gid, tid) {
        update((d) => {
          const t = d.groups.find((g) => g.id === gid)?.tasks.find((x) => x.id === tid);
          if (t) {
            t.done = !t.done;
            t.doneAt = t.done ? Date.now() : 0;
          }
        });
      },
      removeTask(gid, tid) {
        update((d) => {
          const g = d.groups.find((x) => x.id === gid);
          if (g) g.tasks = g.tasks.filter((t) => t.id !== tid);
        });
      },
      addPoint(gid, title) {
        update((d) => {
          d.groups.find((g) => g.id === gid)?.points.push({ id: uid(), title, done: false });
        });
      },
      togglePoint(gid, pid) {
        update((d) => {
          const p = d.groups.find((g) => g.id === gid)?.points.find((x) => x.id === pid);
          if (p) {
            p.done = !p.done;
            p.doneAt = p.done ? Date.now() : 0;
          }
        });
      },
      removePoint(gid, pid) {
        update((d) => {
          const g = d.groups.find((x) => x.id === gid);
          if (g) g.points = g.points.filter((p) => p.id !== pid);
        });
      },
      addNote(gid, { kind, title }) {
        update((d) => {
          d.groups.find((g) => g.id === gid)?.notes.push({
            id: uid(),
            kind,
            title,
            body: '',
            updatedAt: Date.now()
          });
        });
      },
      saveNote(gid, nid, patch) {
        update((d) => {
          const n = d.groups.find((g) => g.id === gid)?.notes.find((x) => x.id === nid);
          if (n) {
            Object.assign(n, patch);
            n.updatedAt = Date.now();
          }
        });
      },
      removeNote(gid, nid) {
        update((d) => {
          const g = d.groups.find((x) => x.id === gid);
          if (g) g.notes = g.notes.filter((n) => n.id !== nid);
        });
      },
      addRes(gid, { kind, title, url }) {
        update((d) => {
          d.groups.find((g) => g.id === gid)?.resources.push({ id: uid(), kind, title, url });
        });
      },
      removeRes(gid, rid) {
        update((d) => {
          const g = d.groups.find((x) => x.id === gid);
          if (g) g.resources = g.resources.filter((r) => r.id !== rid);
        });
      },
      addMistake({ groupId, body, shot }) {
        const title = body.split('\n')[0].slice(0, 40) || '题目截图';
        update((d) => {
          d.mistakes.unshift({
            id: uid(),
            groupId,
            title,
            body,
            shot,
            status: 'open',
            analysis: '',
            createdAt: Date.now(),
            solvedAt: 0
          });
        });
      },
      setStatus(id, status) {
        update((d) => {
          const m = d.mistakes.find((x) => x.id === id);
          if (m) {
            m.status = status;
            m.solvedAt = status === 'solved' ? Date.now() : 0;
          }
        });
      },
      saveAnalysis(id, patch) {
        update((d) => {
          const m = d.mistakes.find((x) => x.id === id);
          if (m) Object.assign(m, patch);
        });
      },
      removeMistake(id) {
        update((d) => {
          d.mistakes = d.mistakes.filter((m) => m.id !== id);
        });
      },
      saveReview({ learned, stuck, plan }) {
        const date = day(0);
        update((d) => {
          const hit = d.reviews.find((r) => r.date === date);
          if (hit) {
            Object.assign(hit, { learned, stuck, plan, at: Date.now() });
          } else {
            d.reviews.push({ id: uid(), date, learned, stuck, plan, at: Date.now() });
          }
        });
      },
      touchRecent(kind, groupId, refId, title) {
        update((d) => {
          d.recent = [
            { id: uid(), kind, groupId, refId, title, at: Date.now() },
            ...d.recent.filter((r) => !(r.refId && r.refId === refId))
          ].slice(0, 12);
        });
      }
    }),
    [update, onToast]
  );

  // 打开笔记 / 错题 / 资源：先记一笔「最近访问」，再开抽屉
  const openNote = useCallback(
    (note, gid = group.id) => {
      act.touchRecent('笔记', gid, note.id, note.title);
      setDrawer({ type: 'note', id: note.id });
    },
    [act, group.id]
  );

  const openMistake = useCallback(
    (item) => {
      act.touchRecent('错题', item.groupId, item.id, item.title);
      setDrawer({ type: 'mistake', id: item.id });
    },
    [act]
  );

  const openRes = useCallback(
    (res, gid = group.id) => {
      act.touchRecent('资料', gid, res.id, res.title);
      if (res.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer');
        onToast?.('已在新标签页打开。');
      } else {
        setDrawer({ type: 'res', id: res.id });
      }
    },
    [act, group.id, onToast]
  );

  const openRecent = useCallback(
    (entry) => {
      if (!entry.refId) {
        onToast?.('这条是示例记录，原条目已不在了。');
        return;
      }
      if (entry.kind === '笔记') {
        const g = desk.groups.find((x) => x.id === entry.groupId);
        const note = g?.notes.find((n) => n.id === entry.refId);
        if (note) {
          act.setActive(g.id);
          openNote(note, g.id);
          return;
        }
      }
      if (entry.kind === '错题') {
        const item = desk.mistakes.find((m) => m.id === entry.refId);
        if (item) {
          openMistake(item);
          return;
        }
      }
      if (entry.kind === '资料') {
        const g = desk.groups.find((x) => x.id === entry.groupId);
        const res = g?.resources.find((r) => r.id === entry.refId);
        if (res) {
          openRes(res, g.id);
          return;
        }
      }
      onToast?.('这条记录指向的内容已被删除。');
    },
    [desk, act, openNote, openMistake, openRes, onToast]
  );

  useEffect(() => {
    if (renaming) {
      setNameDraft(group.name);
      renameRef.current?.focus();
    }
  }, [renaming, group.name]);

  const openTasks = group.tasks.filter((t) => !t.done).length;
  const donePoints = group.points.filter((p) => p.done).length;

  const drawerNote =
    drawer?.type === 'note'
      ? desk.groups.flatMap((g) => g.notes.map((n) => ({ ...n, gid: g.id }))).find((n) => n.id === drawer.id)
      : null;
  const drawerMistake =
    drawer?.type === 'mistake' ? desk.mistakes.find((m) => m.id === drawer.id) : null;
  const drawerRes =
    drawer?.type === 'res'
      ? desk.groups.flatMap((g) => g.resources.map((r) => ({ ...r, gid: g.id }))).find((r) => r.id === drawer.id)
      : null;

  return (
    <div className="page page--desk">
      <PageHead crumb={['实验室', '个人空间']} onBack={onBack} aside={<ModeChip mode={mode} />} />

      <main className="page__body desk__body">
        <div className="desk-top">
          <div className="desk-top__lead">
            <span className="eyebrow">My desk / 03 · 个人空间</span>
            <h1 className="desk-top__title">
              书桌<span aria-hidden="true">·</span>
              <em>{group.name}</em>
            </h1>
            <p className="desk-top__desc">
              分组收纳笔记与资料，清单盯着任务和考点，错题箱收着还没弄懂的地方。
              这些数据只存在这台电脑的浏览器里。
            </p>
          </div>
          <div className="desk-top__side">
            <span className="desk-kpi__tag">本组</span>
            <div className="desk-kpi">
              <span className="desk-kpi__num">{openTasks}</span>
              <span className="desk-kpi__label">待完成</span>
            </div>
            <div className="desk-kpi">
              <span className="desk-kpi__num">
                {donePoints}
                <i>/{group.points.length}</i>
              </span>
              <span className="desk-kpi__label">考点</span>
            </div>
            <div className="desk-kpi">
              <span className="desk-kpi__num">{group.notes.length}</span>
              <span className="desk-kpi__label">笔记</span>
            </div>
          </div>
        </div>

        {/* 名片提到页头正下方，横跨一整行：这是别人在雷达上看到你的第一眼 */}
        <IdCard
          api={api}
          onToast={onToast}
          onGotoTags={onGotoTags}
          onGotoPrefs={onGotoPrefs}
          onGotoRadar={onGotoRadar}
          onGotoFriends={onGotoFriends}
        />

        <div className="desk-grid">
          <div className="desk-left">
            <Rail desk={desk} act={act} />
            <div className="desk-recent">
              <RecentCard desk={desk} onOpen={openRecent} />
            </div>
          </div>

          <div className="desk-main">
            <div className="group-head">
              <div className="group-head__lead">
                {renaming ? (
                  <form
                    className="group-head__rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = nameDraft.trim();
                      if (value) act.renameGroup(group.id, value);
                      setRenaming(false);
                    }}
                  >
                    <input
                      ref={renameRef}
                      className="input"
                      value={nameDraft}
                      maxLength={16}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={() => setRenaming(false)}
                    />
                  </form>
                ) : (
                  <h2 className="group-head__name">
                    {group.name}
                    {group.main ? <span className="group-head__main">当前主攻</span> : null}
                  </h2>
                )}
                <p className="group-head__meta">
                  {group.points.length} 个考点 · {group.notes.length} 条笔记 ·{' '}
                  {group.resources.length} 项资源
                </p>
              </div>
              <div className="group-head__acts">
                {group.main ? null : (
                  <button type="button" className="linkbtn" onClick={() => act.setMain(group.id)}>
                    设为主攻
                  </button>
                )}
                <button type="button" className="linkbtn" onClick={() => setRenaming(true)}>
                  重命名
                </button>
                <button
                  type="button"
                  className="linkbtn linkbtn--danger"
                  onClick={() => {
                    if (!confirmDel) {
                      setConfirmDel(true);
                      window.setTimeout(() => setConfirmDel(false), 3200);
                      return;
                    }
                    setConfirmDel(false);
                    if (desk.groups.length <= 1) {
                      onToast?.('至少要留一个分组。');
                      return;
                    }
                    act.removeGroup(group.id);
                  }}
                >
                  {confirmDel ? '再点一次确认删除' : '删除分组'}
                </button>
              </div>
            </div>

            <div className="seg" role="tablist" aria-label="书桌分区">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`seg__btn${tab === t.id ? ' is-on' : ''}`}
                  onClick={() => setTab(t.id)}
                >
                  {t.label}
                  <span className="seg__n">
                    {t.id === 'list'
                      ? group.tasks.length + group.points.length
                      : t.id === 'notes'
                        ? group.notes.length
                        : group.resources.length}
                  </span>
                </button>
              ))}
            </div>

            {tab === 'list' ? <Checklist group={group} act={act} /> : null}
            {tab === 'notes' ? (
              <NotesPane group={group} act={act} onOpen={openNote} />
            ) : null}
            {tab === 'res' ? (
              <ResourcesPane
                group={group}
                act={act}
                onOpen={openRes}
                onToast={onToast}
              />
            ) : null}
          </div>

          <div className="desk-side">
            <ProgressCard desk={desk} />
          </div>
        </div>

        <MistakeBox
          desk={desk}
          act={act}
          onOpen={openMistake}
          onToast={onToast}
          onGotoCommunity={onGotoCommunity}
        />

        <ReviewStrip desk={desk} act={act} onToast={onToast} />

        <p className="desk-foot">
          书桌数据保存在本机浏览器（localStorage），换设备或清空站点数据会丢。
          账号同步在后续版本接入。
        </p>
      </main>

      {drawerNote ? (
        <NoteDrawer
          note={drawerNote}
          onClose={() => setDrawer(null)}
          onSave={(patch) => act.saveNote(drawerNote.gid, drawerNote.id, patch)}
          onDelete={() => {
            act.removeNote(drawerNote.gid, drawerNote.id);
            setDrawer(null);
            onToast?.('笔记已删除。');
          }}
        />
      ) : null}

      {drawerMistake ? (
        <MistakeDrawer
          item={drawerMistake}
          onClose={() => setDrawer(null)}
          onSave={(patch) => act.saveAnalysis(drawerMistake.id, patch)}
          onDelete={() => {
            act.removeMistake(drawerMistake.id);
            setDrawer(null);
            onToast?.('错题已删除。');
          }}
          onGotoCommunity={onGotoCommunity}
        />
      ) : null}

      {drawerRes ? (
        <Drawer title={drawerRes.title} meta={`${drawerRes.kind} · 未填链接`} onClose={() => setDrawer(null)}>
          <p className="drawer__note">
            这条资源只记了名字。回到列表里补一个链接，之后点它就能直接打开。
          </p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDrawer(null)}>
            知道了
          </button>
        </Drawer>
      ) : null}
    </div>
  );
}

/* ---------- 抽屉内容 ---------- */

function NoteDrawer({ note, onClose, onSave, onDelete }) {
  const [title, setTitle] = useState(note.title);
  const [kind, setKind] = useState(note.kind);
  const [body, setBody] = useState(note.body || '');
  const [saved, setSaved] = useState(true);

  return (
    <Drawer
      title={title || '未命名笔记'}
      meta={`${note.kind} · ${new Date(note.updatedAt).toLocaleDateString('zh-CN')}`}
      onClose={() => {
        if (!saved) onSave({ title: title.trim() || '未命名笔记', kind, body });
        onClose();
      }}
    >
      <label className="field">
        <span>标题</span>
        <input
          className="input"
          value={title}
          maxLength={60}
          onChange={(e) => {
            setTitle(e.target.value);
            setSaved(false);
          }}
        />
      </label>

      <label className="field">
        <span>类型</span>
        <select
          className="input"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setSaved(false);
          }}
        >
          {NOTE_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>正文（离开后自动保存）</span>
        <textarea
          className="textarea drawer__text"
          value={body}
          placeholder="公式可以写成纯文本，例如 dy/dx = 1 / (dx/dy)"
          onChange={(e) => {
            setBody(e.target.value);
            setSaved(false);
          }}
          onBlur={() => {
            onSave({ title: title.trim() || '未命名笔记', kind, body });
            setSaved(true);
          }}
        />
      </label>

      <div className="drawer__acts">
        <button type="button" className="linkbtn linkbtn--danger" onClick={onDelete}>
          删除这条
        </button>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={() => {
            onSave({ title: title.trim() || '未命名笔记', kind, body });
            setSaved(true);
            onClose();
          }}
        >
          保存并关闭
        </button>
      </div>
    </Drawer>
  );
}

function MistakeDrawer({ item, onClose, onSave, onDelete, onGotoCommunity }) {
  const [body, setBody] = useState(item.body || '');
  const [analysis, setAnalysis] = useState(item.analysis || '');

  return (
    <Drawer
      title={item.title}
      meta={`${MISTAKE_STATUS[item.status]} · ${new Date(item.createdAt).toLocaleDateString('zh-CN')}`}
      onClose={onClose}
    >
      {item.shot ? <img className="drawer__shot" src={item.shot} alt="题目截图" /> : null}

      <label className="field">
        <span>题目 / 疑问</span>
        <textarea
          className="textarea drawer__text"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>

      <label className="field">
        <span>自己的解析（弄懂之后再写）</span>
        <textarea
          className="textarea drawer__text"
          value={analysis}
          placeholder="错在哪一步、正确的思路是什么、下次怎么避免"
          onChange={(e) => setAnalysis(e.target.value)}
        />
      </label>

      <div className="drawer__acts">
        <button type="button" className="linkbtn linkbtn--danger" onClick={onDelete}>
          删除
        </button>
        {item.status !== 'solved' ? (
          <button type="button" className="linkbtn" onClick={onGotoCommunity}>
            去学术讨论提问 ↗
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={() => {
            onSave({ body, analysis });
            onClose();
          }}
        >
          保存
        </button>
      </div>
    </Drawer>
  );
}

/* ---------- 名片（页头下方的横版主卡） ---------- */

const VOCAB = ['Three.js', '人机交互', '知识图谱', '触觉反馈', '硬件原型', '科学可视化', 'ESP32', '科研方法'];

function IdCard({ api, onToast, onGotoTags, onGotoPrefs, onGotoRadar, onGotoFriends }) {
  const load = useCallback((signal) => api.me(signal), [api]);
  const result = useResource(load);
  const task = useTask();
  const [nickname, setNickname] = useState('');
  const [tags, setTags] = useState([]);
  const [isPublic, setPublic] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (result.phase !== 'ready' || touched) return;
    setNickname(result.data?.nickname || '');
    setTags(result.data?.tags || []);
    setPublic(Boolean(result.data?.public));
  }, [result, touched]);

  // 名片上的标签是「公开给别人看的」，与兴趣标签不是同一份数据；
  // 两边的词表并起来，避免用户选完兴趣标签又看不到它
  const interest = useMemo(() => loadState().raw, []);
  const all = useMemo(() => {
    const merged = [...VOCAB, ...interest.map((t) => t.text), ...tags];
    return [...new Set(merged)];
  }, [interest, tags]);

  // 归一后的标准标签：显示在兴趣分布那一栏
  const vector = useMemo(
    () => buildVector({ rawTags: interest, searchHistory: loadSearchHistory() }),
    [interest]
  );
  const top = [...vector.dims].sort((a, b) => b.weight - a.weight).filter((d) => d.weight > 0.01);
  const onCount = interest.filter((t) => t.on).length;
  const profile = result.phase === 'ready' ? result.data || {} : null;
  const name = nickname.trim() || profile?.username || '未署名';

  return (
    <section className="idcard" aria-label="我的名片">
      <div className="idcard__lead">
        <span className="idcard__mono" aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <div className="idcard__id">
          <span className="eyebrow">Name card / 我的名片</span>
          {profile ? (
            <input
              className="idcard__name"
              value={nickname}
              maxLength={24}
              aria-label="公开昵称"
              placeholder="公开昵称"
              onChange={(e) => {
                setNickname(e.target.value);
                setTouched(true);
              }}
            />
          ) : (
            <strong className="idcard__name idcard__name--static">{name}</strong>
          )}
          <span className="idcard__sub">{profile ? profile.department || '暂无院系信息' : '名片读取中…'}</span>
          <span className="idcard__sub idcard__sub--mono">
            {interest.length} 条兴趣 · {onCount} 条在匹配 · {top.length} 个维度
          </span>
        </div>
      </div>

      <div className="idcard__main">
        <div className="idcard__dims-block">
          <p className="section-label">兴趣分布 · 归一后</p>
          {top.length ? (
            <ul className="idcard__dims">
              {top.slice(0, 4).map((d) => (
                <li key={d.id}>
                  <span>{d.label}</span>
                  <i className="idcard__bar">
                    <em style={{ width: `${Math.min(100, d.value * 100)}%` }} />
                  </i>
                  <b>{d.value.toFixed(2)}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="idcard__empty">
              还没有可归一的标签。设几条之后，雷达上才会出现你的形状。
            </p>
          )}
        </div>

        <div className="idcard__pub-block">
          <p className="section-label">名片标签 · 公开给他人的那部分</p>
          <div className="idcard__tags">
            {all.slice(0, 8).map((tag) => (
              <button
                key={tag}
                type="button"
                className={`id-tag${tags.includes(tag) ? ' is-on' : ''}`}
                aria-pressed={tags.includes(tag)}
                disabled={!profile}
                onClick={() => {
                  setTouched(true);
                  setTags((prev) =>
                    prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
                  );
                }}
              >
                {tag}
              </button>
            ))}
          </div>

          <div className="idcard__row">
            <label className="id-pub">
              <input
                type="checkbox"
                checked={isPublic}
                disabled={!profile}
                onChange={(e) => {
                  setPublic(e.target.checked);
                  setTouched(true);
                }}
              />
              允许他人读到昵称与标签
            </label>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={task.busy || !profile}
              onClick={() => {
                task.run(() => api.saveProfile({ nickname, tags, public: isPublic }));
                onToast?.('名片已保存。');
              }}
            >
              {task.busy ? '保存中…' : '保存名片'}
            </button>
          </div>
        </div>
      </div>

      <div className="idcard__acts">
        <p className="section-label">兴趣档案</p>
        {onGotoRadar ? (
          <button type="button" className="idcard__radar" onClick={onGotoRadar}>
            看我的兴趣雷达
            <span className="arrow" aria-hidden="true">
              →
            </span>
          </button>
        ) : null}
        <button type="button" className="idcard__link" onClick={onGotoTags}>
          改兴趣标签
        </button>
        <button type="button" className="idcard__link" onClick={onGotoPrefs}>
          偏好开关（蓝牙 · 公开 · 阈值）
        </button>
        <button type="button" className="idcard__link" onClick={onGotoFriends}>
          好友与申请
        </button>
      </div>
    </section>
  );
}
