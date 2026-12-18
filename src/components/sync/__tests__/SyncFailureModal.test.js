/**
 * SyncFailureModal 行为（NA-SYNC-19）。
 *
 * 覆盖空态、失败列表渲染、重试后归零提示与关闭回调；
 * 数据通过 loadFailures 注入，重试通过 onRetry 注入。
 */

const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockColors = {
  background: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  primary: '#2563EB',
  onPrimary: '#FFFFFF',
  error: '#DC2626',
  success: '#16A34A',
  disabled: '#CBD5E1',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: mockColors }),
}));

const SyncFailureModal = require('../SyncFailureModal').default;

const items = [
  {
    id: 'OfflineQueue:a',
    source: 'OfflineQueue',
    entityId: 'note-1',
    entityType: 'Note',
    operation: 'update',
    error: '网络超时',
    retryCount: 2,
  },
  {
    id: 'SyncInfo:b',
    source: 'SyncInfo',
    entityId: 'reminder-1',
    entityType: 'Reminder',
    operation: 'create',
    error: '服务端 500',
    retryCount: 1,
  },
];

describe('SyncFailureModal', () => {
  test('没有失败项时展示空态并禁用重试', async () => {
    const { getByTestId, getByText } = render(
      <SyncFailureModal
        visible
        onClose={jest.fn()}
        onRetry={jest.fn()}
        loadFailures={async () => ({ count: 0, items: [] })}
      />,
    );

    await waitFor(() => getByTestId('state.syncFailures.empty'));
    expect(getByText('当前没有同步失败')).toBeTruthy();
    expect(
      getByTestId('action.syncFailures.retry').props.accessibilityState.disabled,
    ).toBe(true);
  });

  test('按来源与操作渲染失败项，展示错误与重试次数', async () => {
    const { getByTestId, getByText } = render(
      <SyncFailureModal
        visible
        onClose={jest.fn()}
        onRetry={jest.fn()}
        loadFailures={async () => ({ count: 2, items })}
      />,
    );

    await waitFor(() => getByTestId('item.syncFailures.OfflineQueue:a'));
    expect(getByText('笔记 · 更新')).toBeTruthy();
    expect(getByText('提醒 · 新建')).toBeTruthy();
    expect(getByText('网络超时')).toBeTruthy();
    expect(getByText('重试 2 次')).toBeTruthy();
    expect(getByText('离线队列 · note-1')).toBeTruthy();
    expect(getByText('旧同步队列 · reminder-1')).toBeTruthy();
  });

  test('重试调用 onRetry 并在归零后提示已全部同步', async () => {
    const onRetry = jest.fn(async () => ({}));
    const loadFailures = jest
      .fn()
      .mockResolvedValueOnce({ count: 1, items: [items[0]] })
      .mockResolvedValueOnce({ count: 0, items: [] });

    const { getByTestId, getByText } = render(
      <SyncFailureModal
        visible
        onClose={jest.fn()}
        onRetry={onRetry}
        loadFailures={loadFailures}
      />,
    );

    await waitFor(() => getByTestId('item.syncFailures.OfflineQueue:a'));
    fireEvent.press(getByTestId('action.syncFailures.retry'));

    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(getByTestId('state.syncFailures.message').props.children).toBe(
        '已全部同步',
      ),
    );
    expect(getByText('当前没有同步失败')).toBeTruthy();
  });

  test('重试后仍有失败时展示剩余数量', async () => {
    const loadFailures = jest
      .fn()
      .mockResolvedValue({ count: 2, items });

    const { getByTestId } = render(
      <SyncFailureModal
        visible
        onClose={jest.fn()}
        onRetry={jest.fn(async () => ({}))}
        loadFailures={loadFailures}
      />,
    );

    await waitFor(() => getByTestId('item.syncFailures.OfflineQueue:a'));
    fireEvent.press(getByTestId('action.syncFailures.retry'));

    await waitFor(() =>
      expect(getByTestId('state.syncFailures.message').props.children).toBe(
        '仍有 2 项失败，请稍后重试',
      ),
    );
  });

  test('关闭与取消按钮回传 onClose', async () => {
    const onClose = jest.fn();
    const { getByTestId } = render(
      <SyncFailureModal
        visible
        onClose={onClose}
        onRetry={jest.fn()}
        loadFailures={async () => ({ count: 0, items: [] })}
      />,
    );

    await waitFor(() => getByTestId('action.syncFailures.close'));
    fireEvent.press(getByTestId('action.syncFailures.close'));
    fireEvent.press(getByTestId('action.syncFailures.cancel'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
