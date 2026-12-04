import { useCallback, useEffect, useRef, useState } from 'react';
import SceneHost from '../SceneHost.jsx';
import { Brand } from '../Common.jsx';
import Intro from '../onboarding/Intro.jsx';
import MiniPanel from '../MiniPanel.jsx';

const ENTRIES = [
  { page: 'community', no: '01', label: '书架', cn: '学术讨论', en: 'Discussion' },
  { page: 'terminal', no: '02', label: '终端', cn: 'AI 检索', en: 'Retrieval' },
  { page: 'profile', no: '03', label: '书桌', cn: '个人空间', en: 'My desk' },
  { page: 'radar', no: '04', label: '雷达', cn: '学术雷达', en: 'Radar', core: true }
];

export default function Lab({
  navigate,
  onEnter,
  mode,
  onReady,
  sceneRef,
  introPlaying,
  sceneReady,
  onIntroDone,
  onStartGuide,
  onReplayIntro,
  user,
  onAuth,
  onLogout,
  onGotoTags,
  onGotoPrefs,
  onGotoFriends,
  onGotoRadar
}) {
  const [hover, setHover] = useState(null);
  const [menu, setMenu] = useState(false);
  const [focusHint, setFocusHint] = useState(null);
  const [lampOn, setLampOn] = useState(true);
  const [ambientOn, setAmbientOn] = useState(false);
  const [panel, setPanel] = useState(null);
  const [account, setAccount] = useState(false);
  const shell = useRef(null);
  const tools = useRef(null);
  const accountRef = useRef(null);
  const hoverPage = useRef(null);
  const panelRef = useRef(null);

  /** 同步维护 ref，方便关闭时把「关掉的是哪一格」告诉三维场景 */
  const setPanelView = useCallback((view) => {
    panelRef.current = view;
    setPanel(view);
  }, []);

  const closePanel = useCallback(() => {
    const view = panelRef.current;
    panelRef.current = null;
    setPanel(null);
    if (view) {
      window.dispatchEvent(new CustomEvent('gravity:panelclose', { detail: { view } }));
    }
  }, []);

  // 三维场景用 DOM 事件把「已聚焦 / 台灯 / 全屋明亮 / 小页面」状态送过来，
  // 不改变原有 props 约定
  useEffect(() => {
    function onFocus(event) {
      setFocusHint(event.detail?.active ? event.detail : null);
      if (!event.detail?.active) {
        panelRef.current = null;
        setPanel(null);
      }
    }
    function onLamp(event) {
      setLampOn(Boolean(event.detail?.on));
    }
    function onAmbient(event) {
      setAmbientOn(Boolean(event.detail?.on));
    }
    function onPanel(event) {
      const view = event.detail?.view;
      if (view === 'sign' || view === 'goals' || view === 'plaque') setPanelView(view);
    }
    window.addEventListener('gravity:focus', onFocus);
    window.addEventListener('gravity:lamp', onLamp);
    window.addEventListener('gravity:ambient', onAmbient);
    window.addEventListener('gravity:panel', onPanel);
    return () => {
      window.removeEventListener('gravity:focus', onFocus);
      window.removeEventListener('gravity:lamp', onLamp);
      window.removeEventListener('gravity:ambient', onAmbient);
      window.removeEventListener('gravity:panel', onPanel);
    };
  }, [setPanelView]);

  const toggleLamp = useCallback(() => {
    sceneRef.current?.toggleLamp?.();
  }, [sceneRef]);

  const toggleAmbient = useCallback(() => {
    sceneRef.current?.toggleAmbient?.();
  }, [sceneRef]);

  // 进入某个模块：优先交给上层的过渡（推近 + 揭幕），没有就直接切页
  const enter = useCallback(
    (page) => {
      if (onEnter) onEnter(page);
      else navigate({ page });
    },
    [onEnter, navigate]
  );

  const handleHover = useCallback((info) => {
    if (!info) {
      setHover(null);
      hoverPage.current = null;
      return;
    }
    const width = shell.current?.clientWidth || window.innerWidth;
    const pad = 110;
    setHover({
      ...info,
      x: Math.min(Math.max(info.x, pad), Math.max(pad, width - pad)),
      y: Math.max(info.y, 74)
    });
    if (info.page && hoverPage.current !== info.page) {
      hoverPage.current = info.page;
      window.dispatchEvent(new CustomEvent('gravity:hover', { detail: { page: info.page } }));
    }
  }, []);

  const handleInteract = useCallback((info) => {
    if (info?.type === 'drag') window.dispatchEvent(new CustomEvent('gravity:drag'));
  }, []);

  // 点外面收起菜单。用 click 而不是 pointerdown：pointerdown 会先于按钮自己的
  // click 触发，菜单在按下瞬间就被卸载、按钮随之消失，click 落在空气里点不动。
  useEffect(() => {
    if (!menu) return undefined;
    function onDown(event) {
      if (!tools.current?.contains(event.target)) setMenu(false);
    }
    window.addEventListener('click', onDown);
    return () => window.removeEventListener('click', onDown);
  }, [menu]);

  useEffect(() => {
    if (!account) return undefined;
    function onDown(event) {
      if (!accountRef.current?.contains(event.target)) setAccount(false);
    }
    window.addEventListener('click', onDown);
    return () => window.removeEventListener('click', onDown);
  }, [account]);

  return (
    <div
      className={`home${introPlaying ? ' home--intro' : ''}${focusHint ? ' home--focus' : ''}`}
      ref={shell}
    >
      <SceneHost
        navigate={navigate}
        onEnter={enter}
        onReady={onReady}
        onHover={handleHover}
        onScene={(handle) => {
          sceneRef.current = handle;
          // 场景比界面晚挂载：拿到句柄时补读一次真实状态，
          // 免得按钮上和场景里写的不是同一件事
          if (handle?.isLampOn) setLampOn(handle.isLampOn());
          if (handle?.isAmbientOn) setAmbientOn(handle.isAmbientOn());
        }}
        onInteract={handleInteract}
      />

      {introPlaying ? (
        <Intro onDone={onIntroDone} sceneRef={sceneRef} sceneReady={sceneReady} />
      ) : (
        <>
      <header className="topbar">
        <Brand />
        <div className="topbar__meta">
          {/* 两个常驻入口放最左：顶栏右对齐 + 窄屏换行，越靠右越容易被挤到第二行 */}
          {/* 兴趣标签：教程第二步承诺「以后从这里改」，所以必须在场 */}
          {user ? (
            <button
              type="button"
              className="chip chip--tags"
              onClick={onGotoTags}
              aria-label="打开兴趣标签设置"
              data-guide="topbar-tags"
            >
              <span aria-hidden="true">◇</span>
              <span className="chip__label">兴趣标签</span>
            </button>
          ) : null}
          {/* 偏好开关（蓝牙 / 公开资料 / 阈值）：关掉之后必须还能找回来，
              所以做成和标签并排的常驻入口，不藏在引导浮层或名片里 */}
          {user ? (
            <button
              type="button"
              className="chip chip--tags"
              onClick={onGotoPrefs}
              aria-label="打开偏好设置"
              data-guide="topbar-prefs"
            >
              <span aria-hidden="true">⚙</span>
              <span className="chip__label">偏好开关</span>
            </button>
          ) : null}
          {/* 好友入口：原先进好友页要从引导浮层里绕，直接放顶栏常驻 */}
          {user ? (
            <button
              type="button"
              className="chip chip--tags"
              onClick={onGotoFriends}
              aria-label="打开好友页"
              data-guide="topbar-friends"
            >
              <span aria-hidden="true">♧</span>
              <span className="chip__label">好友</span>
            </button>
          ) : null}
          <span className="chip chip--plain chip--geo">南京 · 32.06°N 118.79°E</span>
              <span className={`chip ${mode === 'live' ? 'chip--moss' : 'chip--accent'} chip--mode`}>
            <i className="dot dot--live" aria-hidden="true" />
            {mode === 'live' ? '已连接' : '演示模式'}
          </span>
          {/* 网页不与硬件配对：LED 由 A 板收后端的 feedback 自己闪，前端只读 /radar。
              写「未连接」会让人以为还差一次配对，联调时最容易被误判。 */}
          <span className="chip chip--plain chip--rig">
            {mode === 'live' ? '设备反馈 · 实时同步' : '设备反馈 · 演示中'}
          </span>

              <button
                type="button"
                className={`chip chip--lamp chip--ambient${ambientOn ? ' is-on' : ''}`}
                aria-pressed={ambientOn}
                aria-label={`室内环境，当前${ambientOn ? '明亮' : '柔和'}，点击切换`}
                onClick={toggleAmbient}
              >
                <i className="dot dot--lamp" aria-hidden="true" />
                <span className="chip__label">环境</span>
                <span className="chip__state"> · {ambientOn ? '明亮' : '柔和'}</span>
              </button>

              <button
                type="button"
                className={`chip chip--lamp${lampOn ? ' is-on' : ''}`}
                aria-pressed={lampOn}
                aria-label={`台灯，当前${lampOn ? '开' : '关'}，点击切换`}
                onClick={toggleLamp}
              >
                <i className="dot dot--lamp" aria-hidden="true" />
                <span className="chip__label">台灯</span>
                <span className="chip__state"> · {lampOn ? '开' : '关'}</span>
              </button>

              <div className="topbar__account" ref={accountRef}>
                {user ? (
                  <>
                    <button
                      type="button"
                      className="account is-in"
                      aria-expanded={account}
                      aria-label={`账号 ${user.username}`}
                      onClick={() => setAccount((v) => !v)}
                    >
                      <span className="account__face" aria-hidden="true">
                        {user.username.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="account__name">{user.username}</span>
                    </button>
                    {account ? (
                      <div className="account__menu" role="menu">
                        <p className="account__meta">当前账号 @{user.username}</p>
                        {/* 这一栏只留退出登录：标签、偏好、好友都有各自的常驻入口，
                            再放一份只会让人以为这里才是主入口 */}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAccount(false);
                            onLogout();
                          }}
                        >
                          退出登录
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <button
                    type="button"
                    className="account is-out"
                    onClick={onAuth}
                    aria-label="登录或注册"
                  >
                    登录 / 注册
                  </button>
                )}
              </div>

              <div className="topbar__tools" ref={tools}>
                <button
                  className="ask"
                  type="button"
                  aria-expanded={menu}
                  aria-label="介绍与操作引导"
                  onClick={() => setMenu((v) => !v)}
                >
                  ?
                </button>
                {menu ? (
                  <div className="ask__menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        onReplayIntro();
                      }}
                    >
                      重播 3D 介绍
                      <span>六站，镜头依次停留</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        onStartGuide();
                      }}
                    >
                      操作引导
                      <span>六步，约 40 秒</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </header>

          {/* 手机专用紧凑操作条：≤640px 才显示，桌面端完全隐藏。
              顶栏在这个断点被收掉，登录/账号/标签/偏好/好友/台灯需要一条留在手边的路。
              所有按钮复用顶栏同一批回调，功能不增不减。 */}
          <div className="mobile-bar" aria-label="手机快捷操作">
            {user ? (
              <>
                <button type="button" onClick={onGotoTags}>兴趣标签</button>
                <button type="button" onClick={onGotoPrefs}>偏好</button>
                <button type="button" onClick={onGotoFriends}>好友</button>
                <button
                  type="button"
                  className={lampOn ? 'is-on' : ''}
                  aria-pressed={lampOn}
                  onClick={toggleLamp}
                >
                  台灯{lampOn ? '开' : '关'}
                </button>
                <button type="button" onClick={onLogout}>退出</button>
              </>
            ) : (
              <button type="button" onClick={onAuth}>登录 / 注册</button>
            )}
          </div>

          <section className="hero" aria-label="实验室导语">
            <p className="hero__eyebrow">东南大学 · 校园学术交流平台</p>
            <h1 className="hero__title">
              推开门，
              <em>引力就在这里。</em>
            </h1>
            <p className="hero__body">
              这间屋子就是导航：书架是学术讨论区，终端是 AI 检索台，书桌是个人空间；
              桌面正中的学术雷达，负责把校园里主动参与的设备与你的研究方向对上。
            </p>
            <div className="hero__acts">
              <button
                className="btn btn--primary"
                type="button"
                onClick={() => (onGotoRadar ? onGotoRadar() : enter('radar'))}
              >
                启动学术雷达
                <span className="arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
              <button
                className="btn btn--ghost"
                type="button"
                onClick={() => enter('community')}
              >
                翻一翻书架
              </button>
              <button
                className="btn btn--ghost"
                type="button"
                onClick={onGotoFriends}
              >
                好友与私聊
              </button>
            </div>
            <p className="hero__hint">
              拖动环顾 · 滚轮远近 · 点物件靠近，再点一次进入 · 顶栏可开关台灯与环境
            </p>
          </section>

          <nav className="dock" aria-label="实验室入口">
            {ENTRIES.map((item) => (
              <button
                key={item.page}
                type="button"
                className={`dock__item${item.core ? ' dock__item--core' : ''}`}
                onClick={() => enter(item.page)}
                data-guide={item.page === 'radar' ? 'dock-radar' : undefined}
              >
                <span className="dock__no">{item.no}</span>
                <span className="dock__label">{item.cn}</span>
                <span className="dock__en">{item.en}</span>
              </button>
            ))}
          </nav>

          {/* 已聚焦时底部浮条已经在说「再点一次…」，悬停卡就别再叠一层 */}
          {hover && !focusHint ? (
            <div className="hotspot-label" style={{ left: hover.x, top: hover.y }}>
              <span className="hotspot-label__no">{hover.no}</span>
              <span className="hotspot-label__text">
                {hover.label} · {hover.desc}
              </span>
              <span className="hotspot-label__act">{hover.act} ↗</span>
            </div>
          ) : null}

          {focusHint ? (
            <div className={`focus-note${focusHint.done ? ' is-done' : ''}`} role="status">
              <i className="focus-note__dot" aria-hidden="true" />
              <span className="focus-note__label">
                {focusHint.done ? '已生效' : '已聚焦'} · {focusHint.label}
              </span>
              <strong>{focusHint.hint}</strong>
              <span className="focus-note__esc">{focusHint.release}</span>
            </div>
          ) : null}

          <MiniPanel
            view={panel}
            onView={setPanelView}
            onClose={closePanel}
            sceneRef={sceneRef}
          />
        </>
      )}
    </div>
  );
}
