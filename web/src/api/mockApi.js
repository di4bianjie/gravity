/**
 * 模拟适配器（mock）
 *
 * 只返回浏览器内虚拟数据，任何一处都不冒充正式 /api/v1 已联调。
 * 页面会明确标注「模拟」，失败也不会自动回填假节点。
 *
 * 演示开关（setScenario）用于走通四个必须验证的分支：
 *   normal / empty / error / expired
 */

import { ApiError } from './errors.js';

const BASE_NODES = [
  {
    user_id: 'u_3f91c2',
    nickname: '陈屿',
    department: '仪器科学与工程学院 · 博士二年级',
    score: 0.9312,
    reason:
      '她也在做力觉渲染的延迟补偿，你们最近两周各自读了同一篇 Haptics 论文，笔记里出现了相同的三个关键词。',
    method: 'tag-cosine + ble-proximity',
    signal: 'BLE',
    rssi: -52,
    tags: ['触觉反馈', '具身交互', '力觉渲染'],
    offers: ['触觉反馈', '力觉渲染', 'Unity'],
    bearing: 42,
    distance: 0.32
  },
  {
    user_id: 'u_7b204a',
    nickname: '林知遥',
    department: '计算机科学与工程学院 · 硕士三年级',
    score: 0.8871,
    reason:
      '共同关注检索增强生成。他正在为 RAG 评测集发愁，而你上周刚整理过一份相似的中文评测清单。',
    method: 'tag-cosine + llm-rerank',
    signal: 'BLE',
    rssi: -61,
    tags: ['检索增强', '知识图谱', '评测集'],
    offers: ['RAG 评测集', 'Python 数据分析', '检索增强'],
    bearing: 128,
    distance: 0.58
  },
  {
    user_id: 'u_2c77de',
    nickname: '苏晚',
    department: '建筑学院 · 本科四年级',
    score: 0.8124,
    reason:
      '他的参数化装置与你的 Three.js 实验共用一套几何生成思路，只是把网格换成了真实材料。',
    method: 'tag-cosine',
    signal: 'BLE',
    rssi: -68,
    tags: ['空间叙事', '参数化设计', '三维重建'],
    offers: ['参数化设计', 'Three.js', '装置搭建'],
    bearing: 205,
    distance: 0.44
  },
  {
    user_id: 'u_9a31f0',
    nickname: '何遇',
    department: '生物医学工程学院 · 博士一年级',
    score: 0.7563,
    reason:
      '你们都在用 ESP32 采集生理信号：他做心电，你做设备发现。重叠标签 4 个，其中 2 个是近三十天新增。',
    method: 'tag-cosine + hardware-stack',
    signal: 'BLE',
    rssi: -74,
    tags: ['脑机接口', '信号处理', 'ESP32'],
    offers: ['ESP32', '嵌入式', '信号处理'],
    bearing: 300,
    distance: 0.71
  },
  {
    user_id: 'u_5e08b6',
    nickname: '周迟',
    department: '数学学院 · 硕士二年级',
    score: 0.4218,
    reason:
      '跨学科弱连接：你的兴趣图中有一条通往拓扑数据分析的边，但共同标签只有一个。',
    method: 'graph-embedding',
    signal: 'BLE',
    rssi: -83,
    tags: ['拓扑数据分析', '图论'],
    offers: ['图论', '拓扑数据分析'],
    bearing: 340,
    distance: 0.86
  },
  {
    user_id: 'u_6d12ab',
    nickname: '陆行',
    department: '机械工程学院 · 硕士一年级',
    score: 0.6894,
    reason:
      '你们在同一个创客空间：他做过三轮结构迭代，正缺一个把装置接进网页的人。',
    method: 'tag-cosine + project-board',
    signal: 'BLE',
    rssi: -69,
    tags: ['工业设计', '增材制造'],
    offers: ['结构设计', '3D 打印', '产品原型'],
    bearing: 76,
    distance: 0.51
  },
  {
    user_id: 'u_8f03c7',
    nickname: '沈知微',
    department: '公共卫生学院 · 博士三年级',
    score: 0.7135,
    reason:
      '她长期做实验设计与统计把关，你们楼里另一个组刚请她看过同样的样本量问题。',
    method: 'tag-cosine + method-match',
    signal: 'BLE',
    rssi: -77,
    tags: ['概率统计', '实验设计'],
    offers: ['统计方法', '论文写作', '实验设计'],
    bearing: 262,
    distance: 0.63
  }
];

const QUESTIONS = [
  {
    id: 'q_101',
    body: 'ESP32 的 BLE 扫描在人多时丢包严重，有什么工程上的缓解办法？',
    author: '何遇',
    tags: ['ESP32', 'BLE', '硬件'],
    ago: '12 分钟前',
    answers: [
      {
        id: 'a_1',
        uid: 'u_3f91c2',
        who: '陈屿',
        body: '先把扫描窗口和间隔拉开成 30/300 ms，再按 RSSI 做一次滑动中位数滤波。人多时不要提高占空比，反而更糟。'
      },
      {
        id: 'a_2',
        uid: 'u_9a31f0',
        who: '何遇',
        body: '补充：把 MAC 轮换关掉、广播包里带上稳定的短 ID，后端才好把同一台设备的两帧合并成一次观察。'
      }
    ]
  },
  {
    id: 'q_102',
    body: '虚拟实验室里，物件的「可点击」应该如何被感知到，而不是靠猜？',
    author: '苏晚',
    tags: ['交互设计', 'Three.js'],
    ago: '1 小时前',
    answers: [
      {
        id: 'a_3',
        uid: 'u_2c77de',
        who: '苏晚',
        body: '我在装置里用的是「轻微呼吸感」：静止物件有 1% 的透明度起伏，鼠标靠近才变成完整高亮。比常亮描边安静很多。'
      }
    ]
  },
  {
    id: 'q_103',
    body: '匹配分数 0.93 到底意味着什么？评审老师一定会问这个问题。',
    author: '林知遥',
    tags: ['匹配算法', '答辩'],
    ago: '3 小时前',
    answers: [
      {
        id: 'a_4',
        uid: 'u_7b204a',
        who: '林知遥',
        body: '建议只解释成「在本次候选集内的相对排序」，不要解释成概率。我们没有做校准，说成概率会站不住。'
      },
      {
        id: 'a_5',
        uid: 'u_5e08b6',
        who: '周迟',
        body: '同意。可以补一句：分数由 B 的服务计算，前端只做四位小数展示，不重算。'
      }
    ]
  },
  {
    id: 'q_104',
    body: '有人一起做「论文里的负结果」这个专题吗？',
    author: '周迟',
    tags: ['跨学科', '科研方法'],
    ago: '昨天',
    answers: []
  }
];

const ME = {
  user_id: 'u_me',
  nickname: '未命名的探索者',
  department: '东南大学 · 信息科学与工程学院',
  tags: ['Three.js', '人机交互', '知识图谱'],
  public: true,
  discover: false
};

const DEFAULTS = { scenario: 'normal' };
let scenario = DEFAULTS.scenario;
let tick = 0;

export function setScenario(next) {
  scenario = next;
}

export function resetScenario() {
  scenario = DEFAULTS.scenario;
  tick = 0;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildNodes() {
  tick += 1;
  return BASE_NODES.filter((_, i) => (tick + i * 5) % 23 !== 0).map((node, i) => {
    const drift = Math.sin(tick * 0.55 + i * 1.7) * 0.011;
    const score = Math.min(0.995, Math.max(0.05, node.score + drift));
    return {
      ...node,
      score: Number(score.toFixed(4)),
      // 模拟「最近观察时刻」：每轮刷新，秒级抖动
      last_seen: Date.now() - (i * 2600 + (tick % 5) * 420),
      rssi: node.rssi + Math.round(Math.sin(tick + i) * 3)
    };
  });
}

export function createMockApi() {
  return {
    mode: 'mock',

    async radar(signal) {
      await sleep(240);
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

      if (scenario === 'error') {
        throw new ApiError('模拟：与扫描服务的连接中断', 0, 'network');
      }
      if (scenario === 'expired') {
        throw new ApiError('模拟：本次会话已失效（401）', 401, 'http');
      }
      if (scenario === 'empty') return [];

      return buildNodes();
    },

    async questions(query = '') {
      await sleep(180);
      const q = query.trim();
      const list = q
        ? QUESTIONS.filter(
            (item) =>
              item.body.includes(q) ||
              item.tags.some((t) => t.includes(q)) ||
              item.author.includes(q)
          )
        : QUESTIONS;
      return list.map(({ answers, ...rest }) => ({
        ...rest,
        answers: answers.length
      }));
    },

    async answers(qid) {
      await sleep(160);
      const found = QUESTIONS.find((q) => q.id === qid);
      if (!found) throw new ApiError('问题不存在', 404, 'http');
      return found.answers;
    },

    async ask(body) {
      await sleep(320);
      const item = {
        id: 'q_' + (105 + Math.floor(Math.random() * 400)),
        body,
        author: ME.nickname,
        tags: ['新问题'],
        ago: '刚刚',
        answers: []
      };
      QUESTIONS.unshift(item);
      return { id: item.id };
    },

    async answer(qid, body) {
      await sleep(320);
      const found = QUESTIONS.find((q) => q.id === qid);
      if (!found) throw new ApiError('问题不存在', 404, 'http');
      const item = {
        id: 'a_' + (10 + Math.floor(Math.random() * 400)),
        uid: ME.user_id,
        who: ME.nickname,
        body
      };
      found.answers.push(item);
      return item;
    },

    async me() {
      await sleep(120);
      return { ...ME };
    },

    async saveProfile(next) {
      await sleep(260);
      Object.assign(ME, next);
      return { ...ME };
    },

    /** 模拟 AI 检索：本地规则命中的简短说明，不冒充真实模型输出 */
    async search(query) {
      await sleep(520);
      const q = query.trim();
      if (!q) throw new ApiError('请先输入检索问题', 400, 'contract');
      return [
        {
          mark: '01',
          text: `围绕「${q}」，校内可对话的人有 3 位：陈屿（力觉渲染）、林知遥（检索增强）、周迟（图分析）。他们的共同点是把问题拆成了可测量的中间变量。`
        },
        {
          mark: '02',
          text: '文献线索：先看 2024 年后引用数上升最快的 5 篇，再看它们共同引用的那 1 篇早期工作 —— 通常那就是这个方向的起点。'
        },
        {
          mark: '03',
          text: '下一步建议：把问题改写成一句可以被反驳的陈述，再去找愿意反驳它的人。这是雷达匹配能帮上忙的地方。'
        }
      ];
    }
  };
}
