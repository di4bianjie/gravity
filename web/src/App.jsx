import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Lab from './pages/Lab.jsx';
import Radar from './pages/Radar.jsx';
import Community from './pages/Community.jsx';
import Terminal from './pages/Terminal.jsx';
import Profile from './pages/Profile.jsx';
import { createMockApi } from './api/mockApi.js';
import { createBackend } from './api/backend.js';
import Loading from './onboarding/Loading.jsx';
import Guide from './onboarding/Guide.jsx';
import Offer from './onboarding/Offer.jsx';
import Auth from './auth/Auth.jsx';
import { createAuth, readRoute, gotoRoute, leaveRoute } from './auth/auth.js';
import { getSession, setSession, clearSession } from './auth/session.js';
import { readLocation, goTo, goRoot, NEEDS_AUTH } from './nav/routes.js';
import InterestRadar from './interest/InterestRadar.jsx';
import TagSetting from './interest/TagSetting.jsx';
import PreferencesPage from './interest/PreferencesPage.jsx';
import Friends from './interest/Friends.jsx';
import Chat from './interest/Chat.jsx';
import Onboard from './interest/Onboard.jsx';
import NearAlert from './interest/NearAlert.jsx';
import { classifyLocally, typeOf } from './interest/matchTypes.js';
import {
  loadState,
  saveState,
  makeId,
  buildVector,
  loadSearchHistory
} from './interest/tags.js';
import './auth/auth.css';
import './interest/interest.css';

/**
 * live 模式的标签以服务端为准。
 *
 * 换台电脑登录时本机 localStorage 是空的：左侧分布图会全 0，雷达页还会挂一句
 * 「你还没有设置兴趣标签」，可后端明明有标签。所以拿到 me 之后，本机为空时
 * 用服务端的标准标签回填一份，页面各处（分布图、提示语、向量）才对得上。
 */
function seedLocalTags(user) {
  if (!user) return;
  const local = loadState();
  const patch = {};

  if (!local.raw.length && Array.isArray(user.tags) && user.tags.length) {
    patch.onboarded = true;
    patch.raw = user.tags.map((text) => ({
      id: makeId(),
      text,
      on: true,
      createdAt: Date.now()
    }));
  }

  // 「靠近匹配」的真值在后端 discover 上，本机只是缓存。登录时对齐一次，
  // 否则换台电脑打开会显示「已开启」但实际 discover=false（或反过来）。
  if (typeof user.discover === 'boolean' && local.prefs.bluetooth !== user.discover) {
    patch.prefs = { ...local.prefs, bluetooth: user.discover };
  }

  if (Object.keys(patch).length) saveState({ ...local, ...patch });
}

/**
 * 靠近提醒的三个数。放在这里而不是散在 effect 里，是因为它们是产品决定，
 * 不是实现细节，改的时候应该一眼看得到。
 *
 *   ALERT_MIN_SCORE  低于这个相似度不打扰。后端可见门槛是 0.20，但弹窗会打断人，
 *                    门槛要比「列表可见」高，否则会一直弹不相关的人。
 *   ALERT_COOLDOWN   同一个人 10 分钟内只弹一次。他在附近坐着不动，
 *                    不该每两秒提醒你一遍。
 *   ALERT_GAP        两张卡之间至少隔 90 秒，避免关掉一张立刻又弹下一张。
 */
const ALERT_MIN_SCORE = 0.5;
const ALERT_COOLDOWN = 10 * 60 * 1000;
const ALERT_GAP = 90 * 1000;

/**
 * 本地会话的有效期，必须与后端令牌一致（后端 security.py 的 LOGIN_SECONDS）。
 * 后端默认 30 天；这里同口径，避免「令牌还没过期、本地却先判失效」把人踢回登录页。
 */
const SESSION_TTL = 30 * 24 * 3600 * 1000;

const KEY_INTRO = 'gravity.intro.v1';
const KEY_GUIDE = 'gravity.guide.v1';

function readFlag(key) {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key) {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    /* 隐私模式下存不了，下次再看一遍，不算错误 */
  }
}

const params = new URLSearchParams(window.location.search);
/** ?intro=1 强制看介绍，?guide=1 直接进教程——给演示和截图用 */
const FORCE_INTRO = params.get('intro') === '1';
const FORCE_GUIDE = params.get('guide') === '1';

export default function App({ mode }) {
  // 会话过期 / 令牌失效的统一出口。goAuth 定义在下面，先用 ref 占位，
  // 避免 createBackend 闭包拿到未初始化的回调。
  const expiredRef = useRef(() => {});

  const api = useMemo(() => {
    if (mode !== 'live') return createMockApi();
    try {
      return createBackend({ onExpired: () => expiredRef.current() });
    } catch (error) {
      // 没配 VITE_API_BASE 时不静默退回 mock —— 那会让人以为已经接上了
      console.error('[gravity] 后端初始化失败：', error);
      return null;
    }
  }, [mode]);

  // live 模式下同一份对象既是数据源也是认证入口（后端客户端两者都管）
  const auth = useMemo(() => {
    if (mode === 'live') return api;
    return createAuth('mock');
  }, [mode, api]);

  const [session, setSessionState] = useState(() => getSession());
  // 地址栏是 /login 或 /register 时才进账号页；否则看有没有登录态
  const [view, setView] = useState(() => readRoute());
  // 应用内的深链接（/radar、/tag-setting、/friends、/chat/:id）。
  // 首页返回 null —— 首页仍然是三维场景，不是一条路由。
  const [route, setRoute] = useState(() => {
    const loc = readLocation();
    return loc && loc.kind === 'app' ? loc : null;
  });
  const [authNotice, setAuthNotice] = useState('');
  const [page, setPage] = useState('lab');
  const [sceneReady, setSceneReady] = useState(false);
  const [sceneFailed, setSceneFailed] = useState(false);
  const [booting, setBooting] = useState(true);
  const [introPlaying, setIntroPlaying] = useState(
    () => FORCE_INTRO || (!FORCE_GUIDE && !readFlag(KEY_INTRO))
  );
  const [asking, setAsking] = useState(false);
  const [guideOn, setGuideOn] = useState(false);
  const [toast, setToast] = useState('');
  const [veil, setVeil] = useState(false);
  const [onboard, setOnboard] = useState(false);
  const [nearPeer, setNearPeer] = useState(null);
  /** 手动点了「关闭靠近提醒」后置真，用来停掉轮询（持久值仍写在 prefs 里） */
  const [alertOff, setAlertOff] = useState(false);
  /** user_id → 上次弹卡时间；放 ref 是因为轮询闭包要读最新值，且不该触发重渲染 */
  const alertedRef = useRef(new Map());
  const lastPopRef = useRef(0);
  const nearPeerRef = useRef(null);
  nearPeerRef.current = nearPeer;

  const sceneRef = useRef(null);
  const askedRef = useRef(FORCE_GUIDE);
  const pendingRoute = useRef(null);
  const toastTimer = useRef(0);
  const enterTimer = useRef(0);
  const veilRef = useRef(false);

  const navigate = useCallback(({ page: next }) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  /**
   * 从实验室进模块：先把镜头朝物件推近，再让下一屏在暗场里换上来。
   * 场景还在的时候才有推近；没有（比如从书桌里跳讨论区）就只走揭幕。
   */
  const enterPage = useCallback((next) => {
    if (!next || veilRef.current) return;
    veilRef.current = true;
    const handle = sceneRef.current;
    // 两段式点击：第一次点击已经把镜头推到物件跟前了，这里不再推第二遍，
    // 直接压暗换页 —— 否则近景里再推一次既看不出位移，还要多等近一秒。
    const staged = handle?.stagedPage?.() === next;
    const hasScene = Boolean(handle?.focusObject);
    setVeil(true);
    if (hasScene && !staged) handle.focusObject(next, { duration: 0.9 });

    window.clearTimeout(enterTimer.current);
    enterTimer.current = window.setTimeout(
      () => {
        setPage(next);
        window.scrollTo({ top: 0, behavior: 'auto' });
        window.setTimeout(() => {
          veilRef.current = false;
          setVeil(false);
        }, 120);
      },
      hasScene ? (staged ? 320 : 790) : 260
    );
  }, []);

  const goHome = useCallback(() => {
    setPage('lab');
    setRoute(null);
    setNearPeer(null);
    goRoot();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleReady = useCallback((message) => {
    if (message) setSceneReady(true);
    else setSceneFailed(true);
  }, []);

  const showToast = useCallback((message) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 4200);
  }, []);

  const askLater = useCallback(() => {
    if (askedRef.current || readFlag(KEY_GUIDE)) return;
    askedRef.current = true;
    setAsking(true);
  }, []);

  const finishIntro = useCallback(({ tutorial } = {}) => {
    writeFlag(KEY_INTRO);
    setIntroPlaying(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
    sceneRef.current?.endTour();
    if (tutorial) {
      setAsking(false);
      setGuideOn(true);
    }
  }, []);

  const finishGuide = useCallback(() => {
    writeFlag(KEY_GUIDE);
    setGuideOn(false);
    showToast('引导已结束。右上角的「?」可以重新播放。');
  }, [showToast]);

  const exitGuide = useCallback(() => {
    writeFlag(KEY_GUIDE);
    setGuideOn(false);
    showToast('引导已退出。右上角的「?」可以随时重新播放。');
  }, [showToast]);

  const startGuide = useCallback(() => {
    setAsking(false);
    setPage('lab');
    window.scrollTo({ top: 0, behavior: 'auto' });
    setGuideOn(true);
  }, []);

  const replayIntro = useCallback(() => {
    setAsking(false);
    setGuideOn(false);
    setPage('lab');
    setIntroPlaying(true);
  }, []);

  /* ---------------- 账号 ---------------- */

  const goAuth = useCallback((next, notice = '') => {
    setAuthNotice(notice);
    setAsking(false);
    setGuideOn(false);
    setIntroPlaying(false);
    document.body.classList.remove('is-locked');
    setView(gotoRoute(next));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // live：启动时拿令牌换一次资料。refresh 后还认得人，靠的就是这一步。
  const [restoring, setRestoring] = useState(() => mode === 'live' && Boolean(api));

  useEffect(() => {
    if (mode !== 'live' || !api) {
      setRestoring(false);
      return undefined;
    }
    let alive = true;
    api
      .restore()
      .then((result) => {
        if (!alive) return;
        if (result) {
          setSession(result);
          setSessionState(result);
          seedLocalTags(result.user);
        } else {
          // 没有令牌或令牌已失效：清干净，回登录页由路由决定
          clearSession();
          setSessionState(null);
        }
      })
      .catch((error) => {
        if (!alive) return;
        // 后端暂时不可达：不动本地会话，只提示，雷达会自己重试
        showToast(error?.message || '服务暂时连不上，稍后会自动重试。');
      })
      .finally(() => {
        if (alive) setRestoring(false);
      });
    return () => {
      alive = false;
    };
  }, [mode, api, showToast]);

  // 401 的统一出口：令牌过期或被撤销 → 清会话、回登录页
  useEffect(() => {
    expiredRef.current = () => {
      const saved = getSession();
      // session.js 存的是 at（毫秒），不是 expires_at；本地还在 1 小时有效期内就别踢人
      const stillValid = saved?.user && (!saved.at || saved.at + SESSION_TTL > Date.now());
      if (stillValid) {
        showToast('服务暂时没认出登录，已为你保留登录状态。');
        return;
      }
      clearSession();
      setSessionState(null);
      setRoute(null);
      setOnboard(false);
      goAuth('login', '登录已过期，请重新登录。');
    };
  }, [goAuth, showToast]);

  // 登录成功：写下会话，地址栏还原成 /，回到首页储物柜
  const handleAuthSuccess = useCallback((result) => {
    setSession(result);
    setSessionState(result);
    seedLocalTags(result?.user);
    setAuthNotice('');
    leaveRoute();
    setView(null);
    setPage('lab');
    // 载入层已经播过一遍了。从账号页回来时若再从头播一次，用户会对着遮罩干等两秒，
    // 期间连账号按钮都点不到；直接收掉，场景自己在后台就绪。
    setBooting(false);
    window.scrollTo({ top: 0, behavior: 'auto' });

    // 登录前点过「兴趣雷达」这类页面：直接送过去，别让人再点一次
    const pending = pendingRoute.current;
    pendingRoute.current = null;
    if (pending) {
      goTo(pending.name, pending.params);
      setRoute({ name: pending.name, path: '', kind: 'app', params: pending.params });
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  /**
   * 进深链接页面。
   * 没登录就先记下去向，登录成功后直接送到那儿。
   */
  const goPage = useCallback(
    (name, params = {}) => {
      if (!session && NEEDS_AUTH.has(name)) {
        pendingRoute.current = { name, params };
        goAuth('login', '这部分需要先登录，登录后会自动回到你要去的页面。');
        return;
      }
      goTo(name, params);
      setRoute({ name, path: '', kind: 'app', params });
      setAsking(false);
      setGuideOn(false);
      setOnboard(false);
      setPage('lab');
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [session, goAuth]
  );

  const logout = useCallback(async () => {
    try {
      await auth.logout();
    } catch (error) {
      // 网络失败不假装退出成功：保留会话，让人重试
      showToast(error?.message || '退出失败，检查网络后重试。');
      return;
    }
    clearSession();
    setSessionState(null);
    setPage('lab');
    setRoute(null);
    setNearPeer(null);
    pendingRoute.current = null;
    goAuth('login', '已退出登录。');
  }, [auth, goAuth, showToast]);

  // 浏览器前进 / 后退：以地址栏为准重算，账号页与应用页分别处理
  useEffect(() => {
    function onPop() {
      const authRoute = readRoute();
      const loc = readLocation();

      if (authRoute) {
        setAuthNotice('');
        setView(authRoute);
        setRoute(null);
        return;
      }
      setView(null);

      if (loc && loc.kind === 'app') {
        // 回到某个深链接页
        if (!session) {
          pendingRoute.current = { name: loc.name, params: loc.params };
          goAuth('login', '这部分需要先登录。');
          return;
        }
        setRoute(loc);
        setPage('lab');
        return;
      }

      // 回到首页
      setRoute(null);
      setNearPeer(null);
      setPage('lab');
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [session, goAuth]);

  // 没登录却停在账号路由（比如直接访问 /login）：保持账号页，不闪一下首页
  const showAuth = Boolean(view);

  /* ---------------- 首次设置：教程第一步 ---------------- */

  /**
   * 登录后如果还没设过兴趣标签，先把这一步让给他：
   * 没有标签，雷达是空的，后面的引导也就都是空转。
   * 条件同时要求「已登录 + 没走过 + 不在账号页/引导中」。
   */
  useEffect(() => {
    if (!session || showAuth) return undefined;
    if (onboard || guideOn || introPlaying || asking || booting) return undefined;
    if (loadState().onboarded) return undefined;
    const timer = setTimeout(() => {
      setAsking(false);
      setOnboard(true);
    }, 900);
    return () => clearTimeout(timer);
  }, [session, showAuth, onboard, guideOn, introPlaying, asking, booting]);

  const finishOnboard = useCallback(
    (skipped = false) => {
      const state = loadState();
      saveState({ ...state, onboarded: true });
      setOnboard(false);
      showToast(
        skipped
          ? '可以先逛逛。想设标签时，去顶栏的「兴趣标签」。'
          : '标签已保存。之后可随时在顶栏「兴趣标签」或书桌名片里修改。'
      );
    },
    [showToast]
  );

  /* ---------------- 靠近提醒：由雷达数据驱动 ---------------- */

  /**
   * 这一版把「网页提醒」接成真的了：谁进雷达、什么时候弹，都看雷达返回什么。
   *
   * 规则（刻意写得保守，宁可少弹不要骚扰）：
   *   · 分数 ≥ ALERT_MIN_SCORE 才弹；同一个人 ALERT_COOLDOWN 内只弹一次；
   *   · 两张卡之间至少隔 ALERT_GAP，且已经有一张卡开着时不再弹第二张；
   *   · 停在雷达页时不弹 —— 那一页本身就在列表里显示，再盖一张卡是重复打扰；
   *   · 载入层、教程、引导、账号页都不弹，避免盖住人家正在做的事；
   *   · 后台标签页不发请求，回到前台再说。
   *
   * mock 与 live 走同一个函数：mockApi.radar 回数组，后端回 {nodes,demo,ttl}，
   * 这里归一成 nodes 就行。这样演示版也能看到这张卡，而不是只有接了后端才有。
   */
  useEffect(() => {
    if (!api || !session) return undefined;
    if (showAuth || onboard || guideOn || introPlaying || alertOff) return undefined;
    if (route?.name === 'radar') return undefined;
    if (!loadState().prefs.bluetooth) return undefined;

    let stopped = false;
    let timer = 0;
    let controller = null;

    function maybeAlert(nodes, demo) {
      const now = Date.now();
      if (nearPeerRef.current) return;
      if (now - lastPopRef.current < ALERT_GAP) return;
      if (!loadState().prefs.bluetooth) return;

      const pick = nodes
        .filter((n) => Number(n.score) >= ALERT_MIN_SCORE)
        .filter((n) => {
          const seenAt = alertedRef.current.get(n.user_id);
          return !seenAt || now - seenAt > ALERT_COOLDOWN;
        })
        .sort((a, b) => b.score - a.score)[0];
      if (!pick) return;

      alertedRef.current.set(pick.user_id, now);
      lastPopRef.current = now;
      // 类型：live 用后端字段，mock 用本机「我在找」现算（与雷达页同一套规则）
      const local = mode === 'live' ? null : classifyLocally(loadState(), pick);
      setNearPeer({
        ...pick,
        department: pick.department || '',
        demo: Boolean(demo),
        match_type: mode === 'live' ? typeOf(pick) : local?.type || typeOf(pick),
        matched: local?.matched || [],
        need: local?.need || ''
      });
    }

    async function tick() {
      if (stopped) return;
      if (document.hidden) {
        timer = window.setTimeout(tick, 4000);
        return;
      }
      controller = new AbortController();
      try {
        const raw = await api.radar(controller.signal);
        if (stopped) return;
        const nodes = Array.isArray(raw) ? raw : raw?.nodes || [];
        // mock 的节点一律算演示数据；live 则照抄后端标记，不替它下结论
        const demo = mode !== 'live' ? true : Boolean(raw?.demo);
        maybeAlert(nodes, demo);
        const ttl = Array.isArray(raw) ? 0 : raw?.ttl ?? 0;
        const delay =
          typeof api.pollDelay === 'function' ? api.pollDelay({ ttl_seconds: ttl }) : 5000;
        timer = window.setTimeout(tick, delay);
      } catch (error) {
        if (stopped || error?.name === 'AbortError') return;
        // 偶发 401 / 网络波动都只是本轮没读到数据，继续重试；
        // 本地登录态是否有效由 App 统一判断，这里不因为一轮失败就停下提醒。
        timer = window.setTimeout(tick, 8000);
      }
    }

    // 进页面先等两秒：刚登录时载入层还在，这时候弹卡会盖在遮罩上
    timer = window.setTimeout(tick, 2000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [api, session, route, showAuth, onboard, guideOn, introPlaying, alertOff]);

  // ?guide=1：载入层落幕后直接开教程
  useEffect(() => {
    if (!FORCE_GUIDE || booting || sceneFailed || introPlaying) return undefined;
    const timer = setTimeout(() => setGuideOn(true), 600);
    return () => clearTimeout(timer);
  }, [booting, sceneFailed, introPlaying]);

  // 场景迟迟起不来也不把人锁在门口；正常情况下由载入层自己的节奏收尾
  useEffect(() => {
    const timer = setTimeout(() => setBooting(false), 8000);
    return () => clearTimeout(timer);
  }, []);

  // 载入时锁住页面滚动，避免介绍轨道在遮罩后面被滚走
  useEffect(() => {
    document.body.classList.toggle('is-locked', booting || introPlaying);
    document.body.classList.toggle('is-guiding', guideOn);
    return () => {
      document.body.classList.remove('is-locked');
      document.body.classList.remove('is-guiding');
    };
  }, [booting, introPlaying, guideOn]);

  // 进屋之后（或老访客回来）问一次要不要教程，只问一次
  useEffect(() => {
    // 账号页不弹邀请卡，否则刚打开 /login 就被盖一层。
    // 注意别在这里加 !session：教程是公开的，没登录的人一样要能被问一次，
    // 拦掉的话老访客的开场引导就彻底没了。
    if (showAuth) return undefined;
    if (booting || introPlaying || guideOn) return undefined;
    if (askedRef.current || readFlag(KEY_GUIDE)) return undefined;
    const timer = setTimeout(askLater, 1150);
    return () => clearTimeout(timer);
  }, [showAuth, booting, introPlaying, guideOn, askLater]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  useEffect(() => () => window.clearTimeout(enterTimer.current), []);

  // Esc：页面回实验室；教程进行中先退出教程；深链接页回首页
  useEffect(() => {
    function onKey(event) {
      if (event.key !== 'Escape') return;
      if (nearPeer) {
        setNearPeer(null);
        return;
      }
      if (guideOn) {
        exitGuide();
        return;
      }
      if (page !== 'lab' || route) goHome();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [page, route, goHome, guideOn, exitGuide, nearPeer]);

  const tutorialPage = guideOn ? page : null;

  // live 却没配后端地址：不静默退回 mock，直接说清楚缺什么
  if (mode === 'live' && !api) {
    return (
      <div className="page">
        <main className="page__body">
          <h1 className="tagpage__title">
            服务暂时<span>不可用</span>
          </h1>
          <p className="tagpage__desc">
            配置还没有完成，请联系管理员，或者稍后再试。
          </p>
        </main>
      </div>
    );
  }

  // 靠近提醒里那张小雷达：轴与雷达页一致（取权重最高的 6 维）
  const nearDims = useMemo(() => {
    const state = loadState();
    const vector = buildVector({ rawTags: state.raw, searchHistory: loadSearchHistory() });
    return vector.dims
      .slice()
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 6)
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [nearPeer]);

  // 账号页独立成屏：不进三维场景、不挂引导，也不留 toast 之外的浮层
  if (showAuth) {
    return (
      <Auth
        view={view}
        auth={auth}
        notice={authNotice}
        onSwitch={(next, opts) => goAuth(next, opts?.notice || '')}
        onSuccess={handleAuthSuccess}
        onBack={() => {
          leaveRoute();
          setView(null);
          setAuthNotice('');
          setPage('lab');
        }}
      />
    );
  }

  /* ---------------- 深链接页面 ---------------- */
  // 这些页面不挂三维场景：直接打开 /radar 时不下载 3MB 的 GLB
  //
  // 没登录却直接访问（比如把 /radar 发给别人）：地址记下去向，改推登录页。
  // 这一步必须挡在渲染之前 —— 否则 route 已经存在，页面会先渲染一帧再被弹走。
  if (route && !session && !restoring) {
    pendingRoute.current = { name: route.name, params: route.params };
    // 渲染期不能直接 setState，微任务里做
    queueMicrotask(() => {
      setRoute(null);
      goAuth('login', '这部分需要先登录，登录后会自动回到你要去的页面。');
    });
    return (
      <div className="page" aria-busy="true">
        <main className="page__body">
          <p style={{ color: 'var(--muted-2)', fontSize: 13 }}>正在确认登录状态…</p>
        </main>
      </div>
    );
  }

  if (route) {
    const toTags = () => goPage('tag-setting');
    const toPrefs = () => goPage('preferences');
    const toRadar = () => goPage('radar');
    const toFriends = () => goPage('friends');
    const toChat = (userId) => goPage('chat', { userId });

    return (
      <>
        {route.name === 'radar' ? (
          <InterestRadar
            onBack={goHome}
            onToast={showToast}
            onGotoTags={toTags}
            onGotoPrefs={toPrefs}
            onGotoChat={toChat}
            onGotoFriends={toFriends}
            api={api}
            mode={mode}
            me={session?.user?.username || ''}
          />
        ) : null}

        {route.name === 'tag-setting' ? (
          <TagSetting
            onBack={goHome}
            onToast={showToast}
            onOpenRadar={toRadar}
            api={api}
            mode={mode}
          />
        ) : null}

        {route.name === 'preferences' ? (
          <PreferencesPage
            onBack={goHome}
            onToast={showToast}
            onGotoRadar={toRadar}
            onGotoTags={toTags}
            onGotoFriends={toFriends}
            api={api}
            mode={mode}
          />
        ) : null}

        {route.name === 'friends' ? (
          <Friends
            onBack={goHome}
            onToast={showToast}
            onGotoChat={toChat}
            onGotoRadar={toRadar}
            me={session?.user?.username || ''}
            api={api}
            mode={mode}
          />
        ) : null}

        {route.name === 'chat' ? (
          <Chat
            key={route.params.userId}
            userId={route.params.userId}
            onBack={toFriends}
            onToast={showToast}
            onGotoFriends={toFriends}
            api={api}
            mode={mode}
          />
        ) : null}

        {/* 深链接页不挂三维场景，也就没有「场景就绪」可等：不要用载入层挡住页面，
            否则直接打开 /radar 会先看八秒的载入动画。 */}
        {booting && !route ? (
          <Loading
            ready={sceneReady}
            failed={sceneFailed}
            mode={mode}
            onDone={() => setBooting(false)}
          />
        ) : null}

        {toast ? (
          <div className="toast" role="status">
            <span className="toast__mark" aria-hidden="true">
              ✳
            </span>
            {toast}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      {page === 'lab' ? (
        <Lab
          navigate={navigate}
          onEnter={enterPage}
          mode={mode}
          onReady={handleReady}
          sceneRef={sceneRef}
          introPlaying={introPlaying}
          sceneReady={sceneReady}
          onIntroDone={finishIntro}
          onStartGuide={startGuide}
          onReplayIntro={replayIntro}
          user={session?.user || null}
          onAuth={() => goAuth('login')}
          onLogout={logout}
          onGotoTags={() => goPage('tag-setting')}
          onGotoPrefs={() => goPage('preferences')}
          onGotoFriends={() => goPage('friends')}
          onGotoRadar={() => goPage('radar')}
        />
      ) : null}

      {page === 'radar' ? (
        <Radar
          key="radar"
          api={api}
          mode={mode}
          onBack={goHome}
          onNodeSelect={() => window.dispatchEvent(new CustomEvent('gravity:select'))}
        />
      ) : null}

      {page === 'community' ? (
        <Community key="community" api={api} mode={mode} onBack={goHome} />
      ) : null}

      {page === 'terminal' ? (
        <Terminal key="terminal" api={api} mode={mode} onBack={goHome} />
      ) : null}

      {page === 'profile' ? (
        <Profile
          key="profile"
          api={api}
          mode={mode}
          onBack={goHome}
          onToast={showToast}
          onGotoCommunity={() => navigate({ page: 'community' })}
          onGotoTags={() => goPage('tag-setting')}
          onGotoPrefs={() => goPage('preferences')}
          onGotoRadar={() => goPage('radar')}
          onGotoFriends={() => goPage('friends')}
        />
      ) : null}

      <div className={`veil${veil ? ' is-on' : ''}`} aria-hidden="true" />

      {/* 首次设置优先于邀请卡：没有标签，雷达和匹配都是空的 */}
      {onboard ? (
        <Onboard
          onToast={showToast}
          onDone={() => finishOnboard(false)}
          onSkip={() => finishOnboard(true)}
        />
      ) : asking && !guideOn ? (
        <Offer
          onStart={startGuide}
          onSkip={() => {
            setAsking(false);
            writeFlag(KEY_GUIDE);
          }}
        />
      ) : null}

      {nearPeer ? (
        <NearAlert
          peer={nearPeer}
          dims={nearDims}
          onClose={() => setNearPeer(null)}
          onOpen={() => {
            setNearPeer(null);
            goPage('radar');
          }}
          onMute={() => {
            setNearPeer(null);
            setAlertOff(true);
            const state = loadState();
            saveState({ ...state, prefs: { ...state.prefs, bluetooth: false } });
            // 只改本机不够：discover 在后端，不同步的话下次登录会被服务端改回开启
            if (mode === 'live' && typeof api?.saveDiscover === 'function') {
              api.saveDiscover(false).catch((error) => {
                showToast(error?.message || '设置没能保存，下次登录可能恢复原来的状态。');
              });
            }
            showToast('已关闭靠近提醒。可在偏好设置里重新打开。');
          }}
        />
      ) : null}

      {guideOn && tutorialPage ? (
        <Guide
          page={page}
          sceneRef={sceneRef}
          onDone={finishGuide}
          onExit={exitGuide}
          onGoto={(next) => navigate({ page: next })}
        />
      ) : null}

      {toast ? (
        <div className="toast" role="status">
          <span className="toast__mark" aria-hidden="true">
            ✳
          </span>
          {toast}
        </div>
      ) : null}

      {booting ? (
        <Loading
          ready={sceneReady}
          failed={sceneFailed}
          mode={mode}
          onDone={() => setBooting(false)}
        />
      ) : null}
    </>
  );
}
