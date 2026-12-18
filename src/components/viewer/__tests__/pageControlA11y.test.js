/**
 * NA-UX-05/06：PageControl 朗读标签与底部安全区。
 *
 * - 页码输入框不再只有视觉数字，VoiceOver/TalkBack 可读出「页码，第 x 页，共 y 页」；
 *   上一页/下一页按钮补标签与禁用状态。
 * - 控件默认位置把底部 safe-area inset 计入，Home Indicator 不再盖住页码。
 */
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => ({
      objects: () => ({ filtered: () => [] }),
    })),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 20, left: 0, right: 0 }),
}));

jest.mock('../../../utils/haptics', () => ({
  selectionFeedback: jest.fn(),
}));
const haptics = require('../../../utils/haptics');

import PageControl from '../PageControl';

const flattenStyle = style => {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return style.reduce(
      (acc, item) => Object.assign(acc, flattenStyle(item)),
      {},
    );
  }
  return style;
};

const wrapperTranslateY = wrapper => {
  const transform = flattenStyle(wrapper.props.style).transform || [];
  const translate = transform.find(item => 'translateY' in item);
  return translate ? translate.translateY : null;
};

describe('PageControl 朗读标签与安全区', () => {
  test('页码输入框带「第 x 页，共 y 页」标签与数值范围', async () => {
    const { getByTestId } = render(
      React.createElement(PageControl, {
        total: 5,
        current: 2,
        onPrev: jest.fn(),
        onNext: jest.fn(),
      }),
    );

    // 等初始化 effect 落位，避免异步 setPos 在用例结束后触发 act 警告。
    await waitFor(() =>
      expect(wrapperTranslateY(getByTestId('pageControl.wrapper'))).toBe(744),
    );

    const input = getByTestId('pageControl.input');
    expect(input.props.accessibilityLabel).toBe('页码，第 2 页，共 5 页');
    expect(input.props.accessibilityValue).toEqual({ min: 1, max: 5, now: 2 });
    expect(getByTestId('pageControl.total').props.accessibilityLabel).toBe(
      '共 5 页',
    );
  });

  test('上一页/下一页按钮有标签、可点击，并按边界给出禁用状态', async () => {
    const onPrev = jest.fn();
    const onNext = jest.fn();
    const { getByTestId, rerender } = render(
      React.createElement(PageControl, {
        total: 5,
        current: 2,
        onPrev,
        onNext,
      }),
    );

    await waitFor(() =>
      expect(wrapperTranslateY(getByTestId('pageControl.wrapper'))).toBe(744),
    );

    expect(getByTestId('pageControl.prev').props.accessibilityLabel).toBe(
      '上一页',
    );
    expect(getByTestId('pageControl.next').props.accessibilityLabel).toBe(
      '下一页',
    );
    expect(getByTestId('pageControl.prev').props.accessibilityState).toEqual({
      disabled: false,
    });

    haptics.selectionFeedback.mockClear();
    fireEvent.press(getByTestId('pageControl.prev'));
    fireEvent.press(getByTestId('pageControl.next'));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    // NA-UX-14：翻页给一次选择触觉。
    expect(haptics.selectionFeedback).toHaveBeenCalledTimes(2);

    rerender(
      React.createElement(PageControl, {
        total: 5,
        current: 1,
        onPrev,
        onNext,
      }),
    );
    expect(getByTestId('pageControl.prev').props.accessibilityState).toEqual({
      disabled: true,
    });

    rerender(
      React.createElement(PageControl, {
        total: 5,
        current: 5,
        onPrev,
        onNext,
      }),
    );
    expect(getByTestId('pageControl.next').props.accessibilityState).toEqual({
      disabled: true,
    });
  });

  test('默认位置把底部安全区计入（812 - 24 控件高 - 24 基础 - 20 inset）', async () => {
    const { getByTestId } = render(
      React.createElement(PageControl, {
        total: 3,
        current: 1,
        onPrev: jest.fn(),
        onNext: jest.fn(),
      }),
    );

    await waitFor(() => {
      expect(wrapperTranslateY(getByTestId('pageControl.wrapper'))).toBe(744);
    });
  });
});
