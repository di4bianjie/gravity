/**
 * 全屋明亮模式：铜盘开关第二次点击后，让整间屋子「亮堂起来」
 *
 * 刻意不做成白昼：主要提环境反射（IBL）与半球光、冷补光，主灯只加一点点，
 * 曝光仅提 0.05；台灯那盏微光不参与，窗外那张自发光的画也不受影响。
 * 每盏灯都以「原始强度 × 增益」插值写入，1.5 秒内缓慢淡入淡出，
 * 所以关掉时能精确回到原场景的夜灯状态，不会越点越亮。
 *
 * 原场景的吊灯点光呼吸（3.2 + sin）在 roomScene 的循环里每帧重写一次，
 * 本模块排在它之后，按同一条曲线补上增益，两条逻辑不会互相叠加。
 */

import * as THREE from 'three';
import { damp, isReducedMotion } from './lib.js';
import { EXTRA_CONFIG } from './extras.config.js';

export function createAmbientMode({ scene, renderer, lights, heroLight }) {
  const cfg = EXTRA_CONFIG.ambient;
  const reduced = isReducedMotion();

  // 记录基准值：房间回到柔和夜灯时要用，不能靠「减回去」估算。
  // to 是「亮起时的绝对强度」，给夜灯强度为 0 的补光用（例如书架那盏）；
  // 没写 to 就沿用原来的倍率写法。
  const entries = lights.map((item) => ({
    light: item.light,
    base: item.light.intensity,
    gain: item.gain,
    to: item.to ?? null
  }));
  const baseEnv = scene.environmentIntensity ?? 0.3;
  const baseExposure = renderer.toneMappingExposure;
  const baseBg = scene.background?.isColor ? scene.background.clone() : null;
  const brightBg = new THREE.Color(cfg.background);

  let on = false;
  let level = 0;

  function emit() {
    window.dispatchEvent(new CustomEvent('gravity:ambient', { detail: { on } }));
  }
  queueMicrotask(emit);

  function set(value) {
    const next = Boolean(value);
    if (next === on) return on;
    on = next;
    emit();
    return on;
  }

  return {
    isOn: () => on,
    /** 0..1，仅供调试与截图对位 */
    level: () => level,
    set,
    toggle: () => set(!on),
    /** 必须排在 pulseMats 呼吸之后 */
    update(dt, elapsed) {
      const target = on ? 1 : 0;
      level = reduced ? target : damp(level, target, cfg.fade, dt);
      if (Math.abs(level - target) < 0.001) level = target;

      for (const item of entries) {
        item.light.intensity =
          item.to === null
            ? item.base * (1 + (item.gain - 1) * level)
            : item.base + (item.to - item.base) * level;
      }

      if (heroLight) {
        const breath = reduced ? 0 : Math.sin(elapsed * 0.9) * 0.18;
        heroLight.intensity =
          (cfg.heroBase + breath) * (1 + (cfg.gains.hero - 1) * level);
      }

      scene.environmentIntensity =
        baseEnv + (cfg.environmentIntensity - baseEnv) * level;
      renderer.toneMappingExposure =
        baseExposure + (cfg.exposure - baseExposure) * level;
      if (baseBg && scene.background?.isColor) {
        scene.background.copy(baseBg).lerp(brightBg, cfg.backgroundMix * level);
      }
    },
    dispose() {
      for (const item of entries) item.light.intensity = item.base;
      scene.environmentIntensity = baseEnv;
      renderer.toneMappingExposure = baseExposure;
      if (baseBg && scene.background?.isColor) scene.background.copy(baseBg);
    }
  };
}

export default createAmbientMode;
