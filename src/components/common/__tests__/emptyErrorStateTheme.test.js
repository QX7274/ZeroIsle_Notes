/**
 * NA-UX-01：EmptyState / ErrorState 配色跟随主题 token。
 *
 * 旧实现把浅色文字/按钮色写死在 StyleSheet.create 里，模块加载即固化，
 * 暗色或自定义主题切换后文字与背景对比不足。这里用一个「暗色」主题上下文
 * 渲染，断言标题、说明、按钮与图标都使用主题色而不是历史硬编码值。
 */
import React from 'react';
import { render } from '@testing-library/react-native';

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      text: '#F2F2F7',
      textSecondary: '#AEAEB2',
      primary: '#0A84FF',
      onPrimary: '#0B0B0B',
      card: '#1C1C1E',
      border: '#38383A',
      error: '#FF453A',
    },
  }),
}));

import EmptyState from '../EmptyState';
import ErrorState from '../ErrorState';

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

const styleOf = element => flattenStyle(element.props.style);

describe('EmptyState/ErrorState 主题化配色', () => {
  test('EmptyState 标题、说明与图标使用暗色主题色', () => {
    const { getByText, UNSAFE_getByType } = render(
      React.createElement(EmptyState, {
        icon: 'note-outline',
        title: '还没有笔记',
        message: '点击下方按钮创建第一条笔记',
      }),
    );

    expect(styleOf(getByText('还没有笔记')).color).toBe('#F2F2F7');
    expect(styleOf(getByText('点击下方按钮创建第一条笔记')).color).toBe(
      '#AEAEB2',
    );
    expect(UNSAFE_getByType('Icon').props.color).toBe('#AEAEB2');
  });

  test('EmptyState 主/次按钮使用主题色且不再硬编码浅色', () => {
    const onPrimary = jest.fn();
    const onSecondary = jest.fn();
    const { getByTestId, getByText } = render(
      React.createElement(EmptyState, {
        title: '空',
        buttonTitle: '新建',
        onButtonPress: onPrimary,
        buttonTestID: 'demo.primary',
        secondaryButtonTitle: '导入',
        onSecondaryButtonPress: onSecondary,
        secondaryButtonTestID: 'demo.secondary',
      }),
    );

    const primary = styleOf(getByTestId('demo.primary'));
    expect(primary.backgroundColor).toBe('#0A84FF');
    expect(primary.borderColor).toBe('#0A84FF');
    expect(styleOf(getByText('新建')).color).toBe('#0B0B0B');

    const secondary = styleOf(getByTestId('demo.secondary'));
    expect(secondary.backgroundColor).toBe('#1C1C1E');
    expect(secondary.borderColor).toBe('#38383A');
    expect(styleOf(getByText('导入')).color).toBe('#0A84FF');
  });

  test('ErrorState 错误图标、文案与重试按钮使用主题色', () => {
    const onRetry = jest.fn();
    const { getByText, getByTestId, UNSAFE_getByType } = render(
      React.createElement(ErrorState, {
        message: '网络异常',
        onRetry,
        retryTestID: 'demo.retry',
      }),
    );

    expect(UNSAFE_getByType('Icon').props.color).toBe('#FF453A');
    expect(styleOf(getByText('出错了')).color).toBe('#F2F2F7');
    expect(styleOf(getByText('网络异常')).color).toBe('#AEAEB2');
    expect(styleOf(getByTestId('demo.retry')).backgroundColor).toBe('#0A84FF');
  });
});
