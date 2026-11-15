/**
 * D 侧模块的接入点（教学替身）
 *
 * 正式场景到位后，只需要改这个文件：把 mountScene 换成 D 提供的导出，
 * 或在这里做一次参数/返回值转换。页面、导航与状态不受影响。
 *
 * 约定边界：mountScene({ container, assetUrl, onNavigate, onStatus, onHover })
 *   -> Promise<{ dispose(): void }>
 */

export { mountScene } from '../three/roomScene.js';
