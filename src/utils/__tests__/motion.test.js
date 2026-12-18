/**
 * NA-UX-22：减弱动态的全局开关与动画工具行为。
 */

import { Animated } from 'react-native';
import {
  setReduceMotionEnabled,
  getReduceMotionEnabled,
  motionDuration,
  modalAnimationType,
  navigationAnimation,
} from '../motion';
import { fadeIn, pulse } from '../animations';

describe('motion 减弱动态', () => {
  afterEach(() => {
    setReduceMotionEnabled(false);
    jest.restoreAllMocks();
  });

  test('默认保留原动画与时长', () => {
    expect(getReduceMotionEnabled()).toBe(false);
    expect(motionDuration(300)).toBe(300);
    expect(modalAnimationType('slide')).toBe('slide');
    expect(navigationAnimation()).toBe('default');
  });

  test('开启后弹窗/页面动画为 none、时长为 0', () => {
    setReduceMotionEnabled(true);

    expect(getReduceMotionEnabled()).toBe(true);
    expect(motionDuration(300)).toBe(0);
    expect(modalAnimationType('slide')).toBe('none');
    expect(modalAnimationType('fade')).toBe('none');
    expect(navigationAnimation()).toBe('none');
  });

  test('动画工具在减弱动态时把 duration 归零', () => {
    setReduceMotionEnabled(true);
    const timingSpy = jest.spyOn(Animated, 'timing');
    const value = {setValue: jest.fn()};

    fadeIn(value, 1, 300);

    expect(timingSpy).toHaveBeenCalledWith(
      value,
      expect.objectContaining({duration: 0}),
    );
  });

  test('脉冲动画在减弱动态时直接落到终值、不启动循环', () => {
    setReduceMotionEnabled(true);
    const loopSpy = jest.spyOn(Animated, 'loop');
    const value = {setValue: jest.fn()};

    pulse(value, 0.97, 1.03, 1000);

    expect(value.setValue).toHaveBeenCalledWith(1.03);
    expect(loopSpy).not.toHaveBeenCalled();
  });
});
