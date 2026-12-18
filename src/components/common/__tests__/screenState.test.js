/**
 * 统一四态组件行为：状态 testID、重试回调与错误文案收敛。
 */
import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2563EB',
      text: '#111111',
      background: '#FFFFFF',
    },
  }),
}));

import ScreenState, { resolveStateMessage } from '../ScreenState';

describe('ScreenState', () => {
  test('loading 渲染统一 testID 与文案', () => {
    const { getByTestId, getByText } = render(
      React.createElement(ScreenState, { status: 'loading', scope: 'demo' }),
    );

    expect(getByTestId('state.demo.loading')).toBeTruthy();
    expect(getByText('加载中...')).toBeTruthy();
  });

  test('NA-UX-11：列表 loading 用结构骨架并保留统一 testID', () => {
    const { getByTestId, queryByText } = render(
      React.createElement(ScreenState, {
        status: 'loading',
        scope: 'demo.list',
        loadingText: '加载列表明细...',
        skeleton: true,
        skeletonRows: 3,
      }),
    );

    expect(getByTestId('state.demo.list.loading')).toBeTruthy();
    expect(getByTestId('state.demo.list.loading.row.2')).toBeTruthy();
    // 骨架替代转圈与「加载中...」文字。
    expect(queryByText('加载中...')).toBeNull();
  });

  test('error 渲染错误态并触发重试', () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText } = render(
      React.createElement(ScreenState, {
        status: 'error',
        scope: 'demo',
        title: '加载失败',
        message: '网络异常',
        onRetry,
      }),
    );

    expect(getByTestId('state.demo.error')).toBeTruthy();
    expect(getByText('网络异常')).toBeTruthy();

    fireEvent.press(getByTestId('action.demo.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('empty 渲染主动作并可点击', () => {
    const onAction = jest.fn();
    const { getByTestId, getByText } = render(
      React.createElement(ScreenState, {
        status: 'empty',
        scope: 'demo',
        title: '还没有内容',
        actionLabel: '新建',
        onAction,
      }),
    );

    expect(getByTestId('state.demo.empty')).toBeTruthy();
    fireEvent.press(getByTestId('action.demo.emptyAction'));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(getByText('新建')).toBeTruthy();
  });

  test('resolveStateMessage 兼容字符串、Error 与 rejectWithValue 载荷', () => {
    expect(resolveStateMessage('网络异常')).toBe('网络异常');
    expect(resolveStateMessage(new Error('请求失败'))).toBe('请求失败');
    expect(resolveStateMessage({ message: '服务不可用' })).toBe('服务不可用');
    expect(resolveStateMessage({ error: { message: '网关错误' } })).toBe(
      '网关错误',
    );
    expect(resolveStateMessage(null, '请重试')).toBe('请重试');
  });
});
