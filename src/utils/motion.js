/**
 * 全局动效开关（NA-UX-22）。
 *
 * React 组件用 `hooks/useReduceMotion` 读取 Context；但 `utils/animations.js`
 * 这类非 Hook 工具函数、以及大量既有弹窗的 `animationType`，无法直接调用 Hook。
 * `AccessibilityProvider` 会把系统开关同步到这里，工具函数在调用时读取最新值。
 *
 * 默认 false；未挂 Provider（测试、独立组件）时保持原有动画行为。
 */

let reduceMotionEnabled = false;

export const setReduceMotionEnabled = value => {
  reduceMotionEnabled = value === true;
};

export const getReduceMotionEnabled = () => reduceMotionEnabled;

/** 常规时长在减弱动态时归零。 */
export const motionDuration = duration => (reduceMotionEnabled ? 0 : duration);

/** 弹窗/页面切换动画：减弱动态时统一用 none。 */
export const modalAnimationType = requested => {
  if (reduceMotionEnabled) {
    return 'none';
  }
  return requested == null ? 'none' : requested;
};

/** React Navigation 的 stack animation。 */
export const navigationAnimation = (requested = 'default') =>
  reduceMotionEnabled ? 'none' : requested;

export default {
  setReduceMotionEnabled,
  getReduceMotionEnabled,
  motionDuration,
  modalAnimationType,
  navigationAnimation,
};
