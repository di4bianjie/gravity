/**
 * 书桌的数据层。
 *
 * 只做三件事：造一份像样的初始数据、读写 localStorage、提供一周的边界。
 * 不引状态库——这个页面只有一份数据，useState 加一次 JSON 写就够了。
 */

const KEY = 'gravity.desk.v1';

export const NOTE_KINDS = ['笔记', '文献', '作业'];
export const RES_KINDS = ['课本', '讲义', '公式表', 'AI 资料'];
export const MISTAKE_STATUS = {
  open: '待解决',
  ask: '需讨论',
  solved: '已弄懂'
};

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function day(offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function hoursAgo(h) {
  return Date.now() - h * 3600 * 1000;
}

/** 本周一 00:00，用来数「本周完成的考点」 */
export function weekStart() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7; // 周一 = 0
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

function seed() {
  const g1 = uid();
  const g2 = uid();
  const g3 = uid();
  const g4 = uid();

  const groups = [
    {
      id: g1,
      name: '微积分',
      main: true,
      createdAt: hoursAgo(240),
      points: [
        { id: uid(), title: '反函数求导', done: true, doneAt: hoursAgo(20) },
        { id: uid(), title: '相关变化率', done: true, doneAt: hoursAgo(5) },
        { id: uid(), title: 'n 阶导数公式', done: false },
        { id: uid(), title: '洛必达法则的适用条件', done: false },
        { id: uid(), title: '泰勒展开的余项估计', done: true, doneAt: hoursAgo(52) }
      ],
      tasks: [
        { id: uid(), title: '习题 3.4 第 7–12 题', due: day(1), done: false },
        { id: uid(), title: '订正上周小测的极限题', due: day(3), done: false },
        { id: uid(), title: '预习 4.1 不定积分', due: day(2), done: true, doneAt: hoursAgo(30) }
      ],
      notes: [
        {
          id: uid(),
          kind: '笔记',
          title: '极限与连续 · 课堂笔记',
          body:
            '两个重要极限要能直接写出推导；\n等价无穷小替换只乘除能用，加减要看阶。\n连续性的三个条件按点检查，别整段背。',
          updatedAt: hoursAgo(26)
        },
        {
          id: uid(),
          kind: '笔记',
          title: '求导法则速查',
          body: '反函数求导：dy/dx = 1 / (dx/dy)。\n参数方程：dy/dx = y′(t) / x′(t)。',
          updatedAt: hoursAgo(48)
        }
      ],
      resources: [
        { id: uid(), kind: '课本', title: '高等数学 上册（同济第七版）', url: 'https://book.douban.com/subject/35226462/' },
        { id: uid(), kind: '公式表', title: '求导与积分公式表', url: '' },
        { id: uid(), kind: '讲义', title: '第三章 微分中值定理 讲义', url: '' }
      ]
    },
    {
      id: g2,
      name: 'C++编程',
      main: false,
      createdAt: hoursAgo(180),
      points: [
        { id: uid(), title: '指针与引用的区别', done: true, doneAt: hoursAgo(60) },
        { id: uid(), title: 'RAII 与析构时机', done: false },
        { id: uid(), title: '模板特化', done: false }
      ],
      tasks: [{ id: uid(), title: '实验二：单链表增删改查', due: day(4), done: false }],
      notes: [
        {
          id: uid(),
          kind: '笔记',
          title: '链表实现要点',
          body: '删除节点先摘链再 free；头节点用哨兵省一次判空。',
          updatedAt: hoursAgo(70)
        }
      ],
      resources: [{ id: uid(), kind: '讲义', title: 'C++ Primer 第 3 章 讲义', url: '' }]
    },
    {
      id: g3,
      name: '智能车项目',
      main: false,
      createdAt: hoursAgo(140),
      points: [{ id: uid(), title: '串口中断与主循环的分工', done: false }],
      tasks: [{ id: uid(), title: '电机 PID 调参报告', due: day(5), done: false }],
      notes: [],
      resources: [{ id: uid(), kind: 'AI 资料', title: 'ESP32 定时器与中断速查（检索保存）', url: '' }]
    },
    {
      id: g4,
      name: '英语四级',
      main: false,
      createdAt: hoursAgo(90),
      points: [
        { id: uid(), title: '虚拟语气', done: true, doneAt: hoursAgo(12) },
        { id: uid(), title: '定语从句的省略', done: false }
      ],
      tasks: [{ id: uid(), title: '听力真题 2023 年 12 月', due: day(1), done: false }],
      notes: [],
      resources: [{ id: uid(), kind: 'AI 资料', title: '四级高频词表 800', url: '' }]
    }
  ];

  const mistakes = [
    {
      id: uid(),
      groupId: g1,
      title: 'lim(x→0) (1−cos x)/x² 直接上洛必达',
      body:
        '第二次求导之后变成 −cos x / 2，得到 −1/2，符号错了。\n应该是 0/0 型先做等价无穷小 1−cos x ~ x²/2。',
      shot: '',
      status: 'solved',
      analysis: '等价无穷小替换要背到二阶：1−cos x ~ x²/2。洛必达能用，但两次求导容易丢符号。',
      createdAt: hoursAgo(30),
      solvedAt: hoursAgo(20)
    },
    {
      id: uid(),
      groupId: g1,
      title: '相关变化率：气球半径与体积的连乘关系没理清',
      body: 'dV/dt 已知，求 dr/dt。链式法则 dV/dt = 4πr² · dr/dt，我总是把 r 当成常数。',
      shot: '',
      status: 'ask',
      analysis: '',
      createdAt: hoursAgo(8),
      solvedAt: 0
    },
    {
      id: uid(),
      groupId: g2,
      title: '链表删除节点时野指针',
      body: '先 free 再改 next，导致后面全断。顺序要反过来。',
      shot: '',
      status: 'open',
      analysis: '',
      createdAt: hoursAgo(3),
      solvedAt: 0
    }
  ];

  return {
    groups,
    activeId: g1,
    mistakes,
    reviews: [
      {
        id: uid(),
        date: day(-1),
        learned: '把反函数求导的三种题型各做了两道，基本能自己推。',
        stuck: '泰勒展开的余项还是不会估，做题靠猜。',
        plan: '明天先把 3.4 的题做完，再回头看余项那一节。',
        at: hoursAgo(26)
      }
    ],
    recent: [
      {
        id: uid(),
        kind: '笔记',
        groupId: g1,
        refId: '',
        title: '极限与连续 · 课堂笔记',
        at: hoursAgo(2)
      },
      {
        id: uid(),
        kind: '错题',
        groupId: g1,
        refId: mistakes[1].id,
        title: '相关变化率：气球半径与体积',
        at: hoursAgo(5)
      }
    ]
  };
}

function normalize(data) {
  if (!data || !Array.isArray(data.groups) || data.groups.length === 0) return seed();
  return {
    groups: data.groups.map((g) => ({
      ...g,
      points: g.points || [],
      tasks: g.tasks || [],
      notes: g.notes || [],
      resources: g.resources || []
    })),
    activeId: data.activeId || data.groups[0].id,
    mistakes: data.mistakes || [],
    reviews: data.reviews || [],
    recent: data.recent || []
  };
}

export function loadDesk() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return seed();
    return normalize(JSON.parse(raw));
  } catch {
    return seed();
  }
}

export function saveDesk(data) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function resetDesk() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* 存不了就算了 */
  }
}

export { uid, day };

/** 2026-11-09 → 今天 / 明天 / 逾期 3 天 / 11-12 */
export function dueLabel(due) {
  if (!due) return { text: '无期限', tone: 'plain' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${due}T00:00:00`);
  const diff = Math.round((target - today) / 86400000);
  if (diff < 0) return { text: `逾期 ${-diff} 天`, tone: 'danger' };
  if (diff === 0) return { text: '今天', tone: 'danger' };
  if (diff === 1) return { text: '明天', tone: 'warn' };
  if (diff <= 6) return { text: `${diff} 天后`, tone: 'plain' };
  return { text: due.slice(5), tone: 'plain' };
}

export function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.round(h / 24);
  if (d === 1) return '昨天';
  if (d < 7) return `${d} 天前`;
  const date = new Date(ts);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}
