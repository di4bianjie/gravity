import { useEffect, useState } from 'react';
import { loadState, saveState } from '../interest/tags.js';

/**
 * 偏好设置：靠近匹配、公开兴趣资料、本机阈值
 *
 * 接后端（v0.3.0）之后，两个开关的含义是后端字段，不再是本机开关：
 *   靠近匹配  → PUT /api/v1/consent {enabled}   对应 me.discover
 *   公开资料  → PUT /api/v1/me {public}         对应 me.public
 *
 * 关掉 discover 会让本人的雷达直接为空（后端 visible() 的第一道门），
 * 也会让本账号的 beacon 会话失效 —— 这一点必须写给人看，否则会被当成 bug。
 *
 * 阈值只是本机筛选：后端按 0.20 判可见，页面不再二次请求，滑杆只影响列表显示。
 */
export default function Preferences({ onToast, api = null, mode = 'mock' }) {
  const isLive = mode === 'live' && Boolean(api);
  const [state, setState] = useState(() => loadState());
  const [busy, setBusy] = useState('');
  const [loaded, setLoaded] = useState(!isLive);

  // live：以服务端为准回填两个开关，避免「后端是关的、页面显示是开的」
  useEffect(() => {
    if (!isLive) return undefined;
    let alive = true;
    api
      .me()
      .then((me) => {
        if (!alive || !me) return;
        setState((prev) => {
          const next = {
            ...prev,
            prefs: {
              ...prev.prefs,
              publicProfile: me.public !== false,
              bluetooth: me.discover !== false
            }
          };
          saveState(next);
          return next;
        });
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [api, isLive]);

  function persist(patch) {
    const next = { ...state, prefs: { ...state.prefs, ...patch } };
    setState(next);
    if (!saveState(next)) onToast?.('设置写不进去，可能是隐私模式。');
  }

  /** 两个开关的公共流程：先按用户点击改界面，失败再翻回去并说明原因 */
  async function toggle(key, value) {
    const previous = state.prefs[key];
    persist({ [key]: value });

    if (!isLive) return;
    setBusy(key);
    try {
      if (key === 'publicProfile') await api.savePublic(value);
      else await api.saveDiscover(value);
    } catch (error) {
      persist({ [key]: previous });
      onToast?.(error?.message || '保存失败，开关已恢复原状。');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="prefs">
      <div className="prefs__row">
        <div className="prefs__lead">
          <h3>靠近匹配</h3>
          <p>
            打开后，后端才允许把你放进别人的雷达，也才会让在场设备观察到你的广播。
            关掉它，你的雷达会立刻变空，硬件那边的会话也会失效。
          </p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={state.prefs.bluetooth}
            disabled={busy === 'bluetooth' || !loaded}
            onChange={(e) => toggle('bluetooth', e.target.checked)}
          />
          <span className="switch__track" aria-hidden="true" />
          <span className="switch__text">
            {busy === 'bluetooth' ? '保存中…' : state.prefs.bluetooth ? '已开启' : '已关闭'}
          </span>
        </label>
      </div>

      <p className="prefs__status">
        {isLive ? (
          state.prefs.bluetooth ? (
            <span className="prefs__ok">后端 discover = true，雷达可以返回节点</span>
          ) : (
            <span className="prefs__warn">
              后端 discover = false：本人雷达恒为空，这是后端的可见性规则，不是故障
            </span>
          )
        ) : (
          <span className="prefs__idle">模拟模式：开关只写本机，不影响任何后端状态</span>
        )}
      </p>

      <div className="prefs__row">
        <div className="prefs__lead">
          <h3>公开兴趣资料</h3>
          <p>
            打开后，雷达上的人能看到你的昵称与归一后的标签。关掉则只显示昵称，
            标签不对外 —— 这一条由后端的 public 字段控制。
          </p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={state.prefs.publicProfile}
            disabled={busy === 'publicProfile' || !loaded}
            onChange={(e) => toggle('publicProfile', e.target.checked)}
          />
          <span className="switch__track" aria-hidden="true" />
          <span className="switch__text">
            {busy === 'publicProfile'
              ? '保存中…'
              : state.prefs.publicProfile
                ? '公开'
                : '不公开'}
          </span>
        </label>
      </div>

      <div className="prefs__row prefs__row--slider">
        <div className="prefs__lead">
          <h3>列表筛选阈值</h3>
          <p>
            {isLive
              ? '正式模式下是否可见由后端按 0.20 判定，本机滑杆不再二次过滤 —— 免得出现「后端说可见、页面却看不到」。'
              : '模拟模式下的列表筛选：低于这个相似度的人不显示。接后端后由后端判定可见性。'}
          </p>
        </div>
        <div className="prefs__slider">
          <input
            type="range"
            min="0.3"
            max="0.9"
            step="0.05"
            value={state.prefs.threshold}
            aria-label="相似度阈值"
            disabled={isLive}
            onChange={(e) => persist({ threshold: Number(e.target.value) })}
          />
          <b className="mono">{isLive ? '—' : state.prefs.threshold.toFixed(2)}</b>
        </div>
      </div>

      <p className="prefs__proto">
        {isLive
          ? '两个开关改动即发请求，没有保存按钮；请求失败会自动翻回原状态并提示。'
          : '模拟模式下这些设置只存本机浏览器；接后端后由 discover / public 两个字段接管。'}
      </p>
    </div>
  );
}
