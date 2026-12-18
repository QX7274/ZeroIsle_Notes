/**
 * NoteShareDialog 分享创建/预览行为（NA-SHARE-04/05）。
 *
 * 关键回归：
 * - 创建前必须先确保笔记已上行；上行失败时不得继续调用 createNoteShare，
 *   否则用户会拿到一个必然 404 的「分享创建成功」；
 * - 分享链接展示/复制使用完整域名；
 * - 创建结果与已有分享都能进入 SharedNote 只读预览。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const { Alert } = require('react-native');

const COLORS = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  surface: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  textLight: '#999999',
  primary: '#2563EB',
  success: '#4CAF50',
  warning: '#FF9500',
  danger: '#D32F2F',
  border: '#DDDDDD',
  white: '#FFFFFF',
  lightGray: '#CCCCCC',
};

jest.mock('@react-navigation/native', () => ({
  useTheme: () => ({ colors: COLORS, dark: false }),
}));

jest.mock('react-native-vector-icons/MaterialIcons', () => {
  const ReactMock = require('react');
  const { Text } = require('react-native');
  const Icon = ({ name }) => ReactMock.createElement(Text, null, name);
  return Icon;
});

jest.mock('@react-native-community/datetimepicker', () => {
  const ReactMock = require('react');
  const { View } = require('react-native');
  return () => ReactMock.createElement(View);
});

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { setString: jest.fn() },
}));

jest.mock('../Button', () => {
  const ReactMock = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return ({ title, testID, onPress }) =>
    ReactMock.createElement(
      TouchableOpacity,
      { testID, onPress },
      ReactMock.createElement(Text, null, title),
    );
});

jest.mock('../Toast', () => () => null);

const mockToast = {
  success: jest.fn(),
  info: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  show: jest.fn(),
};
jest.mock('../ToastHelper', () => ({
  __esModule: true,
  showToast: mockToast,
  default: mockToast,
}));

jest.mock('../../../services/api/noteShareApi', () => ({
  getNoteShares: jest.fn(async () => []),
  createNoteShare: jest.fn(),
  deleteNoteShare: jest.fn(),
  getNoteShareStats: jest.fn(),
  getShareAccessLogs: jest.fn(),
  resetShareLink: jest.fn(),
}));

jest.mock('../../../services/notes/sharePreparation', () => ({
  ensureNoteUploadedForShare: jest.fn(),
}));

const Clipboard = require('@react-native-clipboard/clipboard').default;
const noteShareApi = require('../../../services/api/noteShareApi');
const {
  ensureNoteUploadedForShare,
} = require('../../../services/notes/sharePreparation');
const NoteShareDialog = require('../NoteShareDialog').default;

jest.useFakeTimers();

const NOTE_ID = 'note-share-1';

const mount = (overrides = {}) => {
  const navigation = { navigate: jest.fn() };
  const utils = render(
    React.createElement(NoteShareDialog, {
      visible: true,
      onClose: jest.fn(),
      noteId: NOTE_ID,
      noteTitle: '被分享的笔记',
      navigation,
      ...overrides,
    }),
  );
  return { ...utils, navigation };
};

describe('NoteShareDialog 创建前上行保障', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    noteShareApi.getNoteShares.mockResolvedValue([]);
    noteShareApi.createNoteShare.mockResolvedValue({
      id: 'share-1',
      note: '11111111-1111-5111-8111-111111111111',
      note_title: '被分享的笔记',
      share_type: 'link',
      share_code: 'ShareCode1234567',
      share_url: '/share/ShareCode1234567',
      access_type: 'link',
      is_password_protected: false,
      created_at: '2026-12-01T10:00:00Z',
      view_count: 0,
      is_expired: false,
    });
  });

  afterEach(() => {
    Alert.alert.mockRestore();
    jest.clearAllTimers();
  });

  test('上行失败时提示原因且不创建分享', async () => {
    ensureNoteUploadedForShare.mockResolvedValue({ ok: false, reason: 'offline' });
    const { findByTestId } = mount();

    fireEvent.press(await findByTestId('action.share.create'));

    const error = await findByTestId('state.share.formError');
    expect(error.props.children).toBe(
      '离线状态无法创建分享，请先联网同步笔记',
    );
    expect(Alert.alert).not.toHaveBeenCalledWith(
      '无法创建分享',
      expect.anything(),
    );
    expect(ensureNoteUploadedForShare).toHaveBeenCalledWith(NOTE_ID);
    expect(noteShareApi.createNoteShare).not.toHaveBeenCalled();
  });

  test('上行成功后才创建分享，并显示完整分享链接', async () => {
    ensureNoteUploadedForShare.mockResolvedValue({
      ok: true,
      serverId: '11111111-1111-5111-8111-111111111111',
    });
    const { findByTestId, getByTestId, getByText } = mount();

    fireEvent.press(await findByTestId('action.share.create'));

    await waitFor(() => {
      expect(noteShareApi.createNoteShare).toHaveBeenCalledWith(
        expect.objectContaining({ note_id: NOTE_ID, access_type: 'link' }),
      );
    });
    await waitFor(() => {
      expect(getByText('分享成功')).toBeTruthy();
    });
    expect(
      getByText('https://zeroislenotes.com/share/ShareCode1234567'),
    ).toBeTruthy();

    fireEvent.press(getByTestId('action.share.copy.result'));
    expect(Clipboard.setString).toHaveBeenCalledWith(
      'https://zeroislenotes.com/share/ShareCode1234567',
    );
    expect(mockToast.success).toHaveBeenCalledWith('分享创建成功');
    expect(mockToast.success).toHaveBeenCalledWith('链接已复制到剪贴板');
  });

  test('密码访问缺少密码时提示且不创建，填写后按密码创建', async () => {
    ensureNoteUploadedForShare.mockResolvedValue({ ok: true });
    const { findByTestId, getByTestId } = mount();

    fireEvent.press(await findByTestId('action.share.access.password'));
    expect(getByTestId('input.share.password')).toBeTruthy();

    fireEvent.press(getByTestId('action.share.create'));
    const passwordError = await findByTestId('state.share.formError');
    expect(passwordError.props.children).toBe('请设置访问密码');
    expect(Alert.alert).not.toHaveBeenCalledWith('错误', '请设置访问密码');
    expect(noteShareApi.createNoteShare).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('input.share.password'), 'secret-123');
    fireEvent.press(getByTestId('action.share.create'));

    await waitFor(() => {
      expect(noteShareApi.createNoteShare).toHaveBeenCalledWith(
        expect.objectContaining({ access_type: 'password', password: 'secret-123' }),
      );
    });
  });

  test('分享对话框提供按钮角色、选中状态与关闭标签', async () => {
    const { findByTestId, getByTestId } = mount();

    const link = await findByTestId('action.share.access.link');
    expect(link.props.accessibilityRole).toBe('button');
    expect(link.props.accessibilityState).toEqual({ selected: true });
    expect(getByTestId('action.share.access.password').props.accessibilityState).toEqual({
      selected: false,
    });
    expect(getByTestId('action.share.close').props.accessibilityLabel).toBe(
      '关闭分享对话框',
    );
  });

  test('创建结果可进入只读预览页', async () => {
    ensureNoteUploadedForShare.mockResolvedValue({ ok: true });
    const { findByTestId, getByTestId, navigation } = mount();

    fireEvent.press(await findByTestId('action.share.create'));
    await waitFor(() => {
      expect(getByTestId('action.share.preview.result')).toBeTruthy();
    });

    fireEvent.press(getByTestId('action.share.preview.result'));

    expect(navigation.navigate).toHaveBeenCalledWith('SharedNote', {
      code: 'ShareCode1234567',
      title: '被分享的笔记',
    });
  });

  test('已有分享列表的预览按钮使用 share_code 导航', async () => {
    noteShareApi.getNoteShares.mockResolvedValue([
      {
        id: 'share-existing',
        share_code: 'ExistingCode1234',
        share_url: '/share/ExistingCode1234',
        share_type: 'link',
        note_title: '被分享的笔记',
        created_at: '2026-12-01T10:00:00Z',
        view_count: 2,
      },
    ]);
    const { getByText, findByTestId, navigation } = mount();

    await waitFor(() => {
      expect(noteShareApi.getNoteShares).toHaveBeenCalledWith(NOTE_ID);
    });
    fireEvent.press(getByText('分享管理'));

    fireEvent.press(await findByTestId('action.share.preview.share-existing'));

    expect(navigation.navigate).toHaveBeenCalledWith('SharedNote', {
      code: 'ExistingCode1234',
      title: '被分享的笔记',
    });
  });

  test('分享管理可删除已有分享并给出成功提示', async () => {
    noteShareApi.getNoteShares.mockResolvedValue([
      {
        id: 'share-delete',
        share_code: 'DeleteCode12345',
        share_url: '/share/DeleteCode12345',
        share_type: 'link',
        note_title: '被分享的笔记',
        created_at: '2026-12-01T10:00:00Z',
        view_count: 0,
      },
    ]);
    noteShareApi.deleteNoteShare.mockResolvedValue({});
    const { findByTestId, getByText } = mount();

    await waitFor(() => {
      expect(noteShareApi.getNoteShares).toHaveBeenCalledWith(NOTE_ID);
    });
    fireEvent.press(getByText('分享管理'));

    fireEvent.press(await findByTestId('action.share.delete.share-delete'));

    const deleteCall = Alert.alert.mock.calls.find(
      call => call[0] === '删除分享',
    );
    expect(deleteCall).toBeTruthy();
    const destructive = deleteCall[2].find(button => button.style === 'destructive');
    await destructive.onPress();

    await waitFor(() => {
      expect(noteShareApi.deleteNoteShare).toHaveBeenCalledWith('share-delete');
    });
    expect(mockToast.success).toHaveBeenCalledWith('分享已删除');
  });

  test('分享记录加载失败显示错误态，重试后恢复列表（NA-SHARE-02）', async () => {
    noteShareApi.getNoteShares.mockRejectedValueOnce({
      response: { status: 500, data: {} },
    });
    const { findByTestId, getByTestId, queryByText } = mount();

    fireEvent.press(await findByTestId('tab.share.manage'));

    await findByTestId('state.share.error');
    expect(queryByText('暂无分享记录')).toBeNull();
    expect(getByTestId('action.share.retryShares')).toBeTruthy();

    noteShareApi.getNoteShares.mockResolvedValueOnce([
      {
        id: 'share-retry',
        share_code: 'RetryCode12345',
        share_url: '/share/RetryCode12345',
        share_type: 'link',
        created_at: '2026-12-01T10:00:00Z',
        view_count: 0,
      },
    ]);
    fireEvent.press(getByTestId('action.share.retryShares'));

    await findByTestId('action.share.stats.share-retry');
    expect(queryByText('暂无分享记录')).toBeNull();
  });

  test('创建接口失败时错误留在表单内，不弹阻塞 Alert（NA-SHARE-09）', async () => {
    ensureNoteUploadedForShare.mockResolvedValue({ ok: true });
    noteShareApi.createNoteShare.mockRejectedValue({
      response: { status: 500, data: {} },
    });
    const { findByTestId, getByTestId } = mount();

    fireEvent.press(await findByTestId('action.share.create'));

    const error = await findByTestId('state.share.formError');
    expect(error.props.children).toBe('服务器暂时不可用，请稍后重试');
    expect(Alert.alert).not.toHaveBeenCalledWith(
      '创建分享失败',
      expect.anything(),
    );
    expect(getByTestId('action.share.create')).toBeTruthy();
  });

  test('删除失败使用轻提示，不再弹阻塞错误框（NA-SHARE-09）', async () => {
    noteShareApi.getNoteShares.mockResolvedValue([
      {
        id: 'share-fail',
        share_code: 'FailCode123456',
        share_url: '/share/FailCode123456',
        share_type: 'link',
        created_at: '2026-12-01T10:00:00Z',
        view_count: 0,
      },
    ]);
    noteShareApi.deleteNoteShare.mockRejectedValue({
      response: { status: 500, data: {} },
    });
    const { findByTestId, getByText } = mount();

    await waitFor(() => {
      expect(noteShareApi.getNoteShares).toHaveBeenCalledWith(NOTE_ID);
    });
    fireEvent.press(getByText('分享管理'));
    fireEvent.press(await findByTestId('action.share.delete.share-fail'));

    const deleteCall = Alert.alert.mock.calls.find(
      call => call[0] === '删除分享',
    );
    const destructive = deleteCall[2].find(
      button => button.style === 'destructive',
    );
    await destructive.onPress();

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('删除失败，请稍后重试');
    });
    expect(Alert.alert).not.toHaveBeenCalledWith('删除失败', '请稍后重试');
  });
});
