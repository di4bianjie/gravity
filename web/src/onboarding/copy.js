/**
 * 前置流程的全部文案。
 * 语气：陈述事实、交代用法，不用比喻，不自嘲，不卖萌。
 * 所有页面共用这一份，改文案不用动结构。
 */

export const LOADING_NOTES = [
  '正在装载实验室场景……',
  '正在校准环境光照……',
  '正在读取书架分区……',
  '正在初始化匹配矩阵……',
  '正在连接校园节点……',
  '准备完成。'
];

export const LOADING_META = {
  word: 'GRAVITY',
  sub: '学术引力 · 虚拟实验室',
  tip: '三维实验室正在就位'
};

/** 介绍：整屏六站，每站对应一个相机机位（focus） */
export const INTRO_SECTIONS = [
  {
    id: 'door',
    step: '00',
    zone: '门口',
    focus: 'door',
    title: 'Gravity 实验室\n四件器物，四个入口',
    body:
      '这里没有折叠菜单，也没有二级目录。整间屋子就是导航：书架、终端、书桌与雷达，各自通往一个模块。',
    note: '按「下一站」，镜头会依次停到每一件器物前。',
    tag: null
  },
  {
    id: 'shelf',
    step: '01',
    zone: '左墙 · 书架',
    focus: 'shelf',
    title: '书架上存放的\n是尚未解决的问题',
    body:
      '每一格对应一个研究方向。可以查阅他人留下的问题与答复，也可以提交自己的问题，等待方向相近的人回应。',
    note: '点击书架，进入学术讨论社区',
    tag: '学术讨论社区'
  },
  {
    id: 'bench',
    step: '02',
    zone: '窗边 · 终端',
    focus: 'terminal',
    title: '检索系统\n不代替判断',
    body:
      '它把分散的论文、笔记与实验记录整理成可追溯的线索，并标注来源与置信度。结论仍然由使用者给出。',
    note: '点击显示器，打开 AI 辅助检索',
    tag: 'AI 辅助检索'
  },
  {
    id: 'desk',
    step: '03',
    zone: '桌前 · 书桌',
    focus: 'desk',
    title: '研究方向\n集中在这张桌上',
    body:
      '研究方向、关键词与可交流时段记录在这里。雷达只依据这些信息计算匹配度，不读取其他内容。',
    note: '点击书桌，进入个人学术空间',
    tag: '个人学术空间'
  },
  {
    id: 'radar',
    step: '04',
    zone: '桌面正中 · 学术雷达',
    focus: 'radar',
    title: '核心器件：\n学术雷达',
    body:
      '实体装置通过 BLE 发现附近主动参与的用户，匹配结果同时回传装置与网页。当前版本使用模拟数据，界面已作标注。',
    note: '点击雷达，查看匹配结果',
    tag: '学术雷达 · 核心'
  },
  {
    id: 'outro',
    step: '05',
    zone: '屋里 · 全景',
    focus: 'outro',
    title: '介绍结束',
    body:
      '可以自行浏览，也可以跟随一次操作引导：约 40 秒，走完悬停、进入雷达页、阅读节点详情的完整路径。',
    note: null,
    tag: null
  }
];

export const REPLAY_LABEL = { intro: '重播 3D 介绍', tutorial: '重新播放操作引导' };

/** 操作引导：前六步在实验室，后两步在雷达页。focus 决定这一步镜头推到哪里 */
export const TUTORIAL_STEPS = [
  {
    id: 'hello',
    page: 'lab',
    kind: 'talk',
    kicker: '引导 · 第 1 步',
    title: '引导共七步',
    body:
      '这一版新增了四件事：顶栏的「兴趣标签」与「偏好开关」、好友页的「找同学」（用户名 / 邮箱 / 手机号都能搜）、'
      + '雷达里可以直接发好友申请。引导会先交代两个顶栏入口，再依次演示转动视角、悬停器物、进入雷达页、选择节点、阅读详情，全程约 1 分钟。',
    primary: '开始引导',
    secondary: '跳过，自行浏览'
  },
  {
    id: 'look',
    page: 'lab',
    kind: 'demo',
    act: 'drag',
    focusPose: 'door',
    kicker: '第 2 步 / 共 7 步',
    title: '转动视角',
    body: '按住鼠标左键在画面中拖动，视角随之改变；滚轮用于拉近或推远。',
    bodyTouch: '在画面中单指拖动改变视角；双指捏合拉近或推远。',
    wait: 'drag',
    waiting: '在画面中拖动一次',
    done: '视角已解锁。'
  },
  {
    id: 'setup',
    page: 'lab',
    kind: 'talk',
    kicker: '第 3 步 / 共 7 步',
    title: '两个常驻入口：标签与偏好',
    body:
      '顶栏左侧并排两只按钮：「◇ 兴趣标签」与「⚙ 偏好开关」，任何页面都在。'
      + '标签页只需要写你真正在学的词 —— 同义词由系统在后台自动归并，没有「开始分析」按钮，也不用逐条确认合并结果。'
      + '偏好页管蓝牙靠近、公开资料与匹配阈值，关掉之后同样能从这里找回，雷达页页头也留了一个入口。',
    primary: '知道了'
  },
  {
    id: 'hover',
    page: 'lab',
    kind: 'demo',
    act: 'point',
    focus: 'hotspot:radar',
    focusPose: 'radarClose',
    kicker: '第 4 步 / 共 7 步',
    title: '悬停查看',
    body:
      '镜头已推至雷达前。把光标移到雷达上，不需要点击：它会出现标签，标明名称与可执行的操作。',
    wait: 'hover:radar',
    waiting: '将光标移到雷达上',
    done: '标签已出现，这是场景的信息层。'
  },
  {
    id: 'enter',
    page: 'lab',
    kind: 'demo',
    act: 'click',
    focus: 'hotspot:radar',
    focusPose: 'radarClose',
    kicker: '第 5 步 / 共 7 步',
    title: '进入雷达页',
    body:
      '点击雷达先靠近，再点一次才进页面；想一步到位，就用底部的「04 学术雷达」。',
    wait: 'enter:radar',
    waiting: '连点雷达两次，或用底部入口',
    done: null
  },
  {
    id: 'pick',
    page: 'radar',
    kind: 'demo',
    act: 'click',
    focus: '[data-guide="node-list"] button',
    kicker: '第 6 步 / 共 7 步',
    title: '选择节点',
    body:
      '左侧是这一轮扫描的结果，按匹配度从高到低排列。选择一个节点，右侧会显示它的详情。',
    wait: 'select',
    waiting: '选择一个候选节点',
    done: '已选中，详情显示在右侧。'
  },
  {
    id: 'read',
    page: 'radar',
    kind: 'talk',
    focus: '[data-guide="detail"]',
    kicker: '第 7 步 / 共 7 步',
    title: '阅读详情并发申请',
    body:
      '匹配度、匹配依据与共同标签都在这一栏。觉得合适就直接发好友申请；'
      + '如果你已经知道对方的用户名、邮箱或手机号，也可以去好友页的「找同学」直接搜。'
      + '通过之后才能一对一私聊。',
    primary: '结束引导',
    done: '引导结束。'
  }
];
