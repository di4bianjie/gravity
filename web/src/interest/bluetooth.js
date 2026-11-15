/**
 * Web Bluetooth 蓝牙联动（只做前端连接与下发指令）
 *
 * 单片机固件不在这里，也不假设它的实现。前端只遵守下面的通信协议：
 *
 * 【通信协议 v1】
 *   Service UUID    0xFFE0  （可改，见 BT_PROTOCOL）
 *   Characteristic  0xFFE1  write  —— 前端 → 设备，下发指令
 *
 *   指令是一段 ASCII，以 \n 结尾：
 *     BEEP\n        单次短鸣（默认 180ms）
 *     BEEP:600\n    指定时长，单位 ms，范围 80–2000
 *     PING\n        心跳，设备应回 PONG\n
 *     OFF\n         关闭蜂鸣
 *
 *   设备 → 前端（notify / read，可选）：
 *     OK\n / PONG\n / ERR:<code>\n
 *
 *   设计原则：所有指令都是「一行的纯文本」，不需要解析二进制，
 *   换一个 MCU 只要照着这张表实现就行。
 *
 * 浏览器的硬限制（写进界面提示，不假装能绕过）：
 *   - 必须 HTTPS，且必须由用户点击触发（不能自动连接）
 *   - iOS Safari 不支持 Web Bluetooth
 *   - 拿不到别人设备的 RSSI；「物理靠近」由后端或设备侧判断
 */

export const BT_PROTOCOL = {
  service: '0000ffe0-0000-1000-8000-00805f9b34fb',
  characteristic: '0000ffe1-0000-1000-8000-00805f9b34fb'
};

export function isBluetoothSupported() {
  return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
}

/** 浏览器不支持时，告诉用户为什么，而不是只显示一个灰按钮 */
export function unsupportedReason() {
  if (typeof navigator === 'undefined') return '当前环境没有浏览器接口。';
  if (!navigator.bluetooth) {
    if (!window.isSecureContext) return '非 HTTPS 页面无法使用蓝牙，请用 https 打开。';
    return '这个浏览器没有 Web Bluetooth（iOS Safari 与部分安卓浏览器不支持）。';
  }
  return '';
}

/**
 * 连接状态机：idle → connecting → connected → (disconnected|error)
 * 断开要自动清理，不能留一个「已连接」的假状态。
 */
export function createBluetooth({ onState = () => {}, onBeep = () => {} } = {}) {
  let device = null;
  let characteristic = null;
  let state = 'idle';
  let lastBeepAt = 0;

  function setState(next, detail = '') {
    state = next;
    onState({ state: next, device: device?.name || '', detail });
  }

  function detach() {
    characteristic = null;
    device = null;
    setState('idle');
  }

  async function connect() {
    if (!isBluetoothSupported()) {
      setState('error', unsupportedReason() || '浏览器不支持蓝牙。');
      return false;
    }
    setState('connecting');
    try {
      // 这一步会弹出浏览器的设备选择框，必须由用户点击触发
      device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'Gravity' }, { namePrefix: 'GL-' }],
        optionalServices: [BT_PROTOCOL.service]
      });
      device.addEventListener('gattserverdisconnected', () => {
        characteristic = null;
        setState('disconnected', '设备已断开。');
      });

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(BT_PROTOCOL.service);
      characteristic = await service.getCharacteristic(BT_PROTOCOL.characteristic);

      // 设备支持 notify 就订阅回执；不支持也不影响下发
      if (characteristic.properties?.notify) {
        await characteristic.startNotifications().catch(() => {});
        characteristic.addEventListener('characteristicvaluechanged', (event) => {
          const text = new TextDecoder().decode(event.target.value).trim();
          if (text === 'PONG') setState('connected', '心跳正常。');
        });
      }

      setState('connected', device.name || '已连接');
      return true;
    } catch (error) {
      // 用户在选择框里点了取消不是错误，不弹红字
      if (error?.name === 'NotFoundError') {
        detach();
        return false;
      }
      setState('error', error?.message || '连接失败，请重试。');
      return false;
    }
  }

  async function send(line) {
    if (!characteristic) return false;
    try {
      const payload = new TextEncoder().encode(line.endsWith('\n') ? line : `${line}\n`);
      await characteristic.writeValue(payload);
      return true;
    } catch (error) {
      setState('error', `下发失败：${error?.message || '未知错误'}`);
      return false;
    }
  }

  /**
   * 下发蜂鸣信号。
   * durationMs 会给到 80–2000 的区间，免得设备端收到离谱的值。
   * 800ms 内重复调用直接忽略 —— 两名用户靠近时会同时触发，别把设备刷爆。
   */
  async function beep(durationMs = 180) {
    const now = Date.now();
    if (now - lastBeepAt < 800) return false;
    lastBeepAt = now;
    const ms = Math.min(2000, Math.max(80, Math.round(durationMs)));
    const ok = await send(ms === 180 ? 'BEEP' : `BEEP:${ms}`);
    onBeep({ ok, ms, at: now });
    return ok;
  }

  async function disconnect() {
    if (device?.gatt?.connected) device.gatt.disconnect();
    detach();
  }

  return {
    connect,
    disconnect,
    beep,
    send,
    get state() {
      return state;
    },
    get deviceName() {
      return device?.name || '';
    }
  };
}
