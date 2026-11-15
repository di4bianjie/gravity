import { useEffect, useRef, useState } from 'react';
import { loadState, saveState } from '../interest/tags.js';
import {
  createBluetooth,
  isBluetoothSupported,
  unsupportedReason,
  BT_PROTOCOL
} from '../interest/bluetooth.js';

/**
 * 偏好设置：蓝牙靠近匹配、公开兴趣资料
 *
 * 三个开关都要「立刻生效、立刻写盘」：
 *   - 蓝牙开关关掉 = 主动断开设备，不留后台连接
 *   - 公开资料关掉 = 雷达上只显示昵称，标签不对外
 *   - 阈值 = 多大的相似度才提醒
 */
export default function Preferences({ onToast }) {
  const [state, setState] = useState(() => loadState());
  const [bt, setBt] = useState({ state: 'idle', device: '', detail: '' });
  const [lastBeep, setLastBeep] = useState(null);
  const btRef = useRef(null);
  const supported = isBluetoothSupported();

  // 蓝牙句柄只建一次，别在每次渲染里 new
  useEffect(() => {
    btRef.current = createBluetooth({
      onState: (next) => setBt(next),
      onBeep: (info) => setLastBeep(info)
    });
    return () => {
      btRef.current?.disconnect();
    };
  }, []);

  function persist(patch) {
    const next = { ...state, prefs: { ...state.prefs, ...patch } };
    setState(next);
    if (!saveState(next)) onToast?.('设置写不进去，可能是隐私模式。');
  }

  async function toggleBluetooth(on) {
    persist({ bluetooth: on });
    if (on) {
      const ok = await btRef.current?.connect();
      if (!ok && btRef.current?.state === 'idle') {
        // 用户取消了选择框，把开关拨回去，避免显示「已开但没连上」
        persist({ bluetooth: false });
      }
    } else {
      await btRef.current?.disconnect();
      setLastBeep(null);
    }
  }

  const connected = bt.state === 'connected';

  return (
    <div className="prefs">
      <div className="prefs__row">
        <div className="prefs__lead">
          <h3>蓝牙靠近匹配</h3>
          <p>
            连上单片机后，当你和相似度超过阈值的人物理靠近，双方设备会蜂鸣。
            网页同时弹窗提示，弹出的人可以直接看资料。
          </p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={state.prefs.bluetooth && connected}
            onChange={(e) => toggleBluetooth(e.target.checked)}
            disabled={!supported}
          />
          <span className="switch__track" aria-hidden="true" />
          <span className="switch__text">
            {!supported ? '不支持' : connected ? '已连接' : '关闭'}
          </span>
        </label>
      </div>

      <div className="prefs__status" role="status">
        {!supported ? (
          <span className="prefs__warn">{unsupportedReason()}</span>
        ) : connected ? (
          <span className="prefs__ok">
            已连接 {bt.device || '设备'} · {BT_PROTOCOL.service.slice(0, 8)}…
          </span>
        ) : (
          <span className="prefs__idle">
            {bt.state === 'connecting' ? '正在选择设备…' : bt.detail || '未连接设备'}
          </span>
        )}

        <button
          className="btn btn--quiet btn--sm"
          type="button"
          disabled={!connected}
          onClick={() => btRef.current?.beep(180)}
        >
          测试蜂鸣
        </button>
      </div>

      {lastBeep ? (
        <p className="prefs__note">
          {lastBeep.ok
            ? `已下发 BEEP:${lastBeep.ms} ms · ${new Date(lastBeep.at).toLocaleTimeString('zh-CN')}`
            : '下发失败，检查设备是否还连着。'}
        </p>
      ) : null}

      <div className="prefs__row">
        <div className="prefs__lead">
          <h3>公开兴趣资料</h3>
          <p>
            打开后，雷达上的人能看到你的昵称、院系与归一后的标签。
            关掉则只显示昵称，标签不对外。
          </p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            checked={state.prefs.publicProfile}
            onChange={(e) => persist({ publicProfile: e.target.checked })}
          />
          <span className="switch__track" aria-hidden="true" />
          <span className="switch__text">
            {state.prefs.publicProfile ? '公开' : '不公开'}
          </span>
        </label>
      </div>

      <div className="prefs__row prefs__row--slider">
        <div className="prefs__lead">
          <h3>匹配阈值</h3>
          <p>相似度低于这个值就不进列表。调高更精准，调低更容易遇到跨学科的人。</p>
        </div>
        <div className="prefs__slider">
          <input
            type="range"
            min="0.3"
            max="0.9"
            step="0.05"
            value={state.prefs.threshold}
            aria-label="相似度阈值"
            onChange={(e) => persist({ threshold: Number(e.target.value) })}
          />
          <b className="mono">{state.prefs.threshold.toFixed(2)}</b>
        </div>
      </div>

      <p className="prefs__proto">
        通信协议 v1：Service <code>{BT_PROTOCOL.service}</code>，
        Characteristic <code>{BT_PROTOCOL.characteristic}</code>；
        指令为一行 ASCII —— <code>BEEP</code> / <code>BEEP:600</code> / <code>PING</code> / <code>OFF</code>。
        单片机固件按这张表实现即可，前端不再改。
      </p>
    </div>
  );
}
