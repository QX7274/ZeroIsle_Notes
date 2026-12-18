/**
 * NA-UX-22：减弱动态读取入口
 *
 * 系统开关由 AccessibilityProvider 统一提供；本 Hook 只负责取值并把
 * 常规动画时长映射为 0。未挂 Provider 时使用 Context 默认值。
 */

let mockReduceMotion = false;

jest.mock('../../context/AccessibilityContext', () => ({
  useAccessibility: () => ({ isReduceMotionEnabled: mockReduceMotion }),
}));

import {renderHook} from '@testing-library/react-native';
import {useReduceMotion} from '../useReduceMotion';

describe('useReduceMotion', () => {
  it('未开启减弱动态时保留常规动画时长', () => {
    mockReduceMotion = false;
    const {result} = renderHook(() => useReduceMotion());

    expect(result.current.isReduceMotionEnabled).toBe(false);
    expect(result.current.animationDuration(280)).toBe(280);
  });

  it('开启减弱动态时时长归零', () => {
    mockReduceMotion = true;
    const {result} = renderHook(() => useReduceMotion());

    expect(result.current.isReduceMotionEnabled).toBe(true);
    expect(result.current.animationDuration(280)).toBe(0);
  });
});
