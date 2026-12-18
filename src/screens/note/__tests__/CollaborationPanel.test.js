/**
 * 协作面板（NA-EXT-03）：
 * - 未同步笔记展示「同步并开启协作」，失败原因可见；
 * - 成员列表 loading/empty/error/success 四态；
 * - 所有者可按用户名邀请、两步确认移除；非所有者隐藏这些入口；
 * - 连接状态与重连入口由编辑器传入。
 */
const React = require('react');
const {
  render,
  fireEvent,
  waitFor,
} = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#F5F5F5',
        surface: '#FFFFFF',
        text: '#111111',
        textSecondary: '#666666',
        primary: '#2563EB',
        success: '#10B981',
        warning: '#F59E0B',
        error: '#DC2626',
        border: '#DDDDDD',
      },
    },
    isDarkMode: false,
  }),
}));

jest.mock('../../../services/api/noteCollaborationApi', () => ({
  __esModule: true,
  default: {
    listCollaborations: jest.fn(),
    createCollaboration: jest.fn(),
    updateCollaboration: jest.fn(),
    removeCollaboration: jest.fn(),
  },
}));

const api = require('../../../services/api/noteCollaborationApi').default;
const CollaborationPanel = require('../components/CollaborationPanel').default;

const SERVER_ID = '33333333-3333-5333-8333-333333333333';

const member = (overrides = {}) => ({
  id: 'c1',
  noteId: SERVER_ID,
  userId: 'u1',
  username: 'bob',
  avatar: null,
  permission: 'write',
  permissionLabel: '可编辑',
  createdBy: 'owner-1',
  createdByUsername: 'alice',
  isActive: true,
  ...overrides,
});

const mount = (props = {}) => {
  const onStart = jest.fn(async () => ({ ok: true }));
  const onRetry = jest.fn();
  const utils = render(
    React.createElement(CollaborationPanel, {
      visible: true,
      onClose: jest.fn(),
      noteTitle: '测试笔记',
      serverNoteId: SERVER_ID,
      isOwner: true,
      isConnected: true,
      isConnecting: false,
      connectionError: null,
      collaboratorCount: 0,
      onStart,
      onRetry,
      ...props,
    }),
  );
  return { ...utils, onStart, onRetry };
};

describe('CollaborationPanel', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    api.listCollaborations.mockResolvedValue([]);
    api.createCollaboration.mockResolvedValue(member());
    api.removeCollaboration.mockResolvedValue(undefined);
  });

  test('未同步笔记展示开始入口，成功后回调一次', async () => {
    const { getByTestId, onStart } = mount({ serverNoteId: null });

    expect(getByTestId('state.collaborationPanel.notSynced')).toBeTruthy();
    fireEvent.press(getByTestId('action.collaborationPanel.start'));

    await waitFor(() => {
      expect(onStart).toHaveBeenCalledTimes(1);
    });
  });

  test('开启协作失败展示可行动原因', async () => {
    const onStart = jest.fn(async () => ({ ok: false, reason: 'offline' }));
    const { getByTestId, findByTestId } = mount({ serverNoteId: null, onStart });

    fireEvent.press(getByTestId('action.collaborationPanel.start'));

    const startError = await findByTestId(
      'state.collaborationPanel.startError',
    );
    expect(startError).toBeTruthy();
    expect(
      getByTestId('state.collaborationPanel.startError').props.children,
    ).toContain('离线');
  });

  test('成员加载成功后展示用户名与权限', async () => {
    api.listCollaborations.mockResolvedValue([member()]);

    const { findByTestId, getByTestId } = mount();

    expect(await findByTestId('item.collaborationPanel.c1')).toBeTruthy();
    expect(api.listCollaborations).toHaveBeenCalledWith(SERVER_ID);
    expect(getByTestId('item.collaborationPanel.c1')).toBeTruthy();
  });

  test('无成员时展示空态', async () => {
    const { findByTestId } = mount();

    expect(
      await findByTestId('state.collaborationPanel.empty'),
    ).toBeTruthy();
  });

  test('成员加载失败展示错误并可重试', async () => {
    api.listCollaborations
      .mockRejectedValueOnce(
        Object.assign(new Error('服务器暂时不可用'), { code: 500 }),
      )
      .mockResolvedValueOnce([member()]);

    const { findByTestId, getByTestId } = mount();

    expect(
      await findByTestId('state.collaborationPanel.loadError'),
    ).toBeTruthy();
    fireEvent.press(getByTestId('action.collaborationPanel.retry'));

    expect(await findByTestId('item.collaborationPanel.c1')).toBeTruthy();
    expect(api.listCollaborations).toHaveBeenCalledTimes(2);
  });

  test('所有者按用户名邀请并刷新成员列表', async () => {
    const { getByTestId, findByTestId } = mount();

    await findByTestId('state.collaborationPanel.empty');
    fireEvent.changeText(getByTestId('input.collaborationPanel.username'), ' bob ');
    fireEvent.press(getByTestId('action.collaborationPanel.permission.write'));
    fireEvent.press(getByTestId('action.collaborationPanel.invite'));

    await waitFor(() => {
      expect(api.createCollaboration).toHaveBeenCalledWith({
        note: SERVER_ID,
        username: 'bob',
        permission: 'write',
      });
    });
    await waitFor(() => {
      expect(api.listCollaborations).toHaveBeenCalledTimes(2);
    });
  });

  test('邀请失败展示内联错误且保留输入', async () => {
    api.createCollaboration.mockRejectedValue(
      Object.assign(new Error('协作者不存在'), { code: 404 }),
    );

    const { getByTestId, findByTestId } = mount();

    await findByTestId('state.collaborationPanel.empty');
    fireEvent.changeText(getByTestId('input.collaborationPanel.username'), 'nobody');
    fireEvent.press(getByTestId('action.collaborationPanel.invite'));

    expect(
      await findByTestId('state.collaborationPanel.inviteError'),
    ).toBeTruthy();
    expect(getByTestId('input.collaborationPanel.username').props.value).toBe(
      'nobody',
    );
  });

  test('移除需要两步确认，第二次点击才调用接口', async () => {
    api.listCollaborations
      .mockResolvedValueOnce([member()])
      .mockResolvedValueOnce([]);

    const { findByTestId } = mount();

    const removeButton = await findByTestId('action.collaborationPanel.remove.c1');
    fireEvent.press(removeButton);
    expect(api.removeCollaboration).not.toHaveBeenCalled();

    fireEvent.press(removeButton);
    await waitFor(() => {
      expect(api.removeCollaboration).toHaveBeenCalledWith('c1');
    });
    expect(
      await findByTestId('state.collaborationPanel.empty'),
    ).toBeTruthy();
  });

  test('非所有者看不到邀请表单与移除按钮', async () => {
    api.listCollaborations.mockResolvedValue([member()]);

    const { findByTestId, queryByTestId } = mount({ isOwner: false });

    await findByTestId('item.collaborationPanel.c1');
    expect(queryByTestId('state.collaborationPanel.inviteForm')).toBeNull();
    expect(queryByTestId('action.collaborationPanel.remove.c1')).toBeNull();
  });

  test('连接错误可见并能触发重连', async () => {
    const { getByTestId, onRetry } = mount({
      isConnected: false,
      connectionError: '笔记尚未同步到服务端，暂时无法协作',
    });

    expect(
      getByTestId('state.collaborationPanel.connectionError').props.children,
    ).toContain('尚未同步');
    fireEvent.press(getByTestId('action.collaborationPanel.reconnect'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
