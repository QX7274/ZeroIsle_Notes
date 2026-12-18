/**
 * 减弱动态（Reduce Motion）读取入口。
 *
 * 系统开关由 `AccessibilityProvider` 统一监听（含运行中变化），
 * 组件只需通过本 Hook 读取，避免每处重复订阅 `AccessibilityInfo`。
 * 未挂 Provider 时使用 Context 默认值（不减弱），不会抛错。
 */
import { useCallback } from 'react';
import { useAccessibility } from '../context/AccessibilityContext';

export const useReduceMotion = () => {
  const accessibility = useAccessibility() || {};
  const isReduceMotionEnabled = accessibility.isReduceMotionEnabled === true;

  return {
    isReduceMotionEnabled,
    // 传入常规时长，开启减弱动态时返回 0（Animated 会直接落到终态）。
    animationDuration: useCallback(
      duration => (isReduceMotionEnabled ? 0 : duration),
      [isReduceMotionEnabled],
    ),
  };
};

export default useReduceMotion;
