/**
 * SyncIndicator 行为（NA-SYNC-19 / NA-UX-16 / NA-UX-22）。
 *
 * 覆盖离线/错误/同步中/待同步/已同步五种状态的中文播报与图标状态，
 * 有待同步项且在线时点击触发同步，外部 onPress 优先，减弱动态时不起旋转动画。
 */

import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

let mockSyncState;
let mockReduceMotion = false;

jest.mock('../../hooks/useSyncStatus', () => ({
  __esModule: true,
  default: () => mockSyncState,
}));

jest.mock('../../hooks/useReduceMotion', () => ({
  useReduceMotion: () => ({
    isReduceMotionEnabled: mockReduceMotion,
    animationDuration: duration => (mockReduceMotion ? 0 : duration),
  }),
}));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      text: '#111111',
      textSecondary: '#666666',
      primary: '#2563EB',
      error: '#DC2626',
      warning: '#F59E0B',
      success: '#16A34A',
    },
  }),
}));

const SyncIndicator = require('../SyncIndicator').default;

const makeState = (overrides = {}) => ({
  isSyncing: false,
  lastSyncTime: null,
  queueLength: 0,
  isOnline: true,
  error: null,
  failedCount: 0,
  failedItems: [],
  syncNow: jest.fn(),
  retryFailed: jest.fn(),
  ...overrides,
});

const renderIndicator = (props = {}) => {
  const utils = render(<SyncIndicator {...props} />);
  return {...utils, root: () => utils.getByTestId('action.syncIndicator')};
};

describe('SyncIndicator', () => {
  beforeEach(() => {
    mockReduceMotion = false;
    mockSyncState = makeState();
  });

  test('有待同步项时播报数量，点击立即同步', () => {
    mockSyncState = makeState({queueLength: 3});
    const {getByTestId, root} = renderIndicator();

    expect(getByTestId('state.syncIndicator.status.pending')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('待同步: 3');
    expect(root().props.accessibilityLabel).toContain('双击立即同步');
    expect(root().props.accessibilityState.disabled).toBe(false);

    fireEvent.press(root());
    expect(mockSyncState.syncNow).toHaveBeenCalledTimes(1);
  });

  test('同步中播报忙碌状态且不可重复触发', () => {
    mockSyncState = makeState({isSyncing: true, queueLength: 2});
    const {getByTestId, root} = renderIndicator();

    expect(getByTestId('state.syncIndicator.status.syncing')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('正在同步');
    expect(root().props.accessibilityState).toEqual({disabled: true, busy: true});

    fireEvent.press(root());
    expect(mockSyncState.syncNow).not.toHaveBeenCalled();
  });

  test('同步错误时播报可重试，点击重试同步', () => {
    mockSyncState = makeState({error: new Error('boom'), queueLength: 1});
    const {getByTestId, root} = renderIndicator();

    expect(getByTestId('state.syncIndicator.status.error')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('同步错误');
    expect(root().props.accessibilityLabel).toContain('双击重试同步');

    fireEvent.press(root());
    expect(mockSyncState.syncNow).toHaveBeenCalledTimes(1);
  });

  test('离线时不触发同步并提示等待网络恢复', () => {
    mockSyncState = makeState({isOnline: false, queueLength: 4});
    const {getByTestId, root} = renderIndicator();

    expect(getByTestId('state.syncIndicator.status.offline')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('离线模式');
    expect(root().props.accessibilityState.disabled).toBe(true);

    fireEvent.press(root());
    expect(mockSyncState.syncNow).not.toHaveBeenCalled();
  });

  test('已同步但无待同步项时不可点击，播报上次同步时间', () => {
    mockSyncState = makeState({
      lastSyncTime: new Date(Date.now() - 60000).toISOString(),
    });
    const {getByTestId, root} = renderIndicator();

    expect(getByTestId('state.syncIndicator.status.synced')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('已同步');
    expect(root().props.accessibilityLabel).toContain('上次同步');
    expect(root().props.accessibilityState.disabled).toBe(true);
  });

  test('存在持久化失败项时优先展示失败状态，点击打开失败明细', async () => {
    mockSyncState = makeState({failedCount: 2, queueLength: 1});
    const {getByTestId, root, queryByTestId} = renderIndicator({
      loadFailures: async () => ({
        count: 2,
        items: [
          {
            id: 'OfflineQueue:a',
            source: 'OfflineQueue',
            entityId: 'note-1',
            entityType: 'Note',
            operation: 'update',
            error: '网络超时',
            retryCount: 2,
          },
        ],
      }),
    });

    expect(getByTestId('state.syncIndicator.status.failed')).toBeTruthy();
    expect(root().props.accessibilityLabel).toContain('同步失败: 2 项');
    expect(root().props.accessibilityLabel).toContain('双击查看失败明细并重试');

    fireEvent.press(root());
    expect(mockSyncState.syncNow).not.toHaveBeenCalled();
    await waitFor(() => expect(queryByTestId('modal.syncFailures')).toBeTruthy());
    expect(getByTestId('item.syncFailures.OfflineQueue:a')).toBeTruthy();
  });

  test('失败明细中点击重试同步并刷新剩余数量', async () => {
    mockSyncState = makeState({failedCount: 1, queueLength: 0});
    const loadFailures = jest
      .fn()
      .mockResolvedValueOnce({
        count: 1,
        items: [
          {
            id: 'SyncInfo:b',
            source: 'SyncInfo',
            entityType: 'Reminder',
            operation: 'create',
            error: '服务端 500',
            retryCount: 1,
          },
        ],
      })
      .mockResolvedValueOnce({count: 0, items: []});

    const {getByTestId} = renderIndicator({loadFailures});

    fireEvent.press(getByTestId('action.syncIndicator'));
    await waitFor(() => expect(getByTestId('action.syncFailures.retry')).toBeTruthy());

    fireEvent.press(getByTestId('action.syncFailures.retry'));

    await waitFor(() =>
      expect(mockSyncState.retryFailed).toHaveBeenCalledTimes(1),
    );
    expect(mockSyncState.syncNow).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(getByTestId('state.syncFailures.message').props.children).toBe(
        '已全部同步',
      ),
    );
  });

  test('外部 onPress 优先于内置同步', () => {
    mockSyncState = makeState({queueLength: 2});
    const onPress = jest.fn();
    const {root} = renderIndicator({onPress});

    fireEvent.press(root());
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(mockSyncState.syncNow).not.toHaveBeenCalled();
  });

  test('showText 渲染中文状态', () => {
    mockSyncState = makeState({queueLength: 3});
    const {getByText} = renderIndicator({showText: true});

    expect(getByText('待同步: 3')).toBeTruthy();
  });

  test('减弱动态时不启动旋转动画', () => {
    mockReduceMotion = true;
    mockSyncState = makeState({isSyncing: true});
    const loopSpy = jest.spyOn(require('react-native').Animated, 'loop');

    renderIndicator();

    expect(loopSpy).not.toHaveBeenCalled();
    loopSpy.mockRestore();
  });

  test('未开启减弱动态且同步中时启动旋转动画', () => {
    mockSyncState = makeState({isSyncing: true});
    const loopSpy = jest.spyOn(require('react-native').Animated, 'loop');

    renderIndicator();

    expect(loopSpy).toHaveBeenCalled();
    loopSpy.mockRestore();
  });
});
