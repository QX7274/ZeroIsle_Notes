/**
 * 回收站页面行为（NA-HOME-07）：
 * - 进入页面展示软删除笔记，四态可切换；
 * - 恢复后行消失并弹出成功提示；
 * - 彻底删除需二次确认，确认后行消失；
 * - 清空回收站需二次确认，完成后列表为空；
 * - 加载失败提供重试。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const Alert = require('react-native').Alert;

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
        error: '#DC2626',
        border: '#DDDDDD',
      },
    },
  }),
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    getDeletedNotes: jest.fn(),
    syncTrashFromServer: jest.fn(),
    restoreNote: jest.fn(),
    permanentlyDeleteNote: jest.fn(),
    emptyTrash: jest.fn(),
  },
}));

jest.mock('../../../services/network/networkService', () => ({
  __esModule: true,
  default: { isOnline: () => true },
  networkService: { isOnline: () => true },
}));

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

const notesApi = require('../../../services/api/notesApi').default;
const { showToast } = require('../../../components/common/ToastHelper');
const TrashScreen = require('../TrashScreen').default;

const deletedNote = (id, title, deletedAt = '2026-12-09T08:00:00Z') => ({
  _id: id,
  id,
  title,
  type: 'text',
  is_deleted: true,
  deleted_at: deletedAt,
});

const mount = () => {
  const navigation = { goBack: jest.fn() };
  const utils = render(React.createElement(TrashScreen, { navigation }));
  return { ...utils, navigation };
};

const pressDestructiveAlertButton = () => {
  jest.spyOn(Alert, 'alert').mockImplementation((title, message, buttons) => {
    const destructive = (buttons || []).find(button => button.style === 'destructive');
    if (destructive && typeof destructive.onPress === 'function') {
      destructive.onPress();
    }
  });
};

describe('TrashScreen', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    notesApi.syncTrashFromServer.mockResolvedValue({ success: true });
    notesApi.getDeletedNotes.mockResolvedValue({ success: true, data: [] });
  });

  test('加载后展示回收站列表', async () => {
    notesApi.getDeletedNotes.mockResolvedValue({
      success: true,
      data: [
        deletedNote('note-1', '待恢复笔记'),
        deletedNote('note-2', '另一条', '2026-12-09T09:00:00Z'),
      ],
    });

    const { findByTestId, getByTestId, getByText } = mount();

    await findByTestId('state.trash.state.ready');
    expect(getByTestId('state.trash.count.2')).toBeTruthy();
    expect(getByText('待恢复笔记')).toBeTruthy();
    expect(notesApi.syncTrashFromServer).toHaveBeenCalled();
  });

  test('恢复笔记后从列表移除并提示成功', async () => {
    notesApi.getDeletedNotes.mockResolvedValue({
      success: true,
      data: [deletedNote('note-1', '待恢复笔记')],
    });
    notesApi.restoreNote.mockResolvedValue({ success: true, serverRestored: true });

    const { findByTestId, queryByText, getByTestId } = mount();
    await findByTestId('state.trash.state.ready');

    fireEvent.press(getByTestId('action.trash.restore.note-1'));

    await waitFor(() => {
      expect(notesApi.restoreNote).toHaveBeenCalledWith('note-1');
      expect(queryByText('待恢复笔记')).toBeNull();
    });
    expect(showToast.success).toHaveBeenCalledWith('笔记已恢复');
  });

  test('彻底删除需要二次确认', async () => {
    notesApi.getDeletedNotes.mockResolvedValue({
      success: true,
      data: [deletedNote('note-1', '待删除笔记')],
    });
    notesApi.permanentlyDeleteNote.mockResolvedValue({ success: true, serverDeleted: true });
    pressDestructiveAlertButton();

    const { findByTestId, queryByText, getByTestId } = mount();
    await findByTestId('state.trash.state.ready');

    fireEvent.press(getByTestId('action.trash.delete.note-1'));

    expect(Alert.alert).toHaveBeenCalledWith(
      '彻底删除',
      expect.stringContaining('无法恢复'),
      expect.any(Array),
    );
    await waitFor(() => {
      expect(notesApi.permanentlyDeleteNote).toHaveBeenCalledWith('note-1');
      expect(queryByText('待删除笔记')).toBeNull();
    });
    expect(showToast.success).toHaveBeenCalledWith('已彻底删除');
  });

  test('清空回收站需要二次确认并汇总结果', async () => {
    notesApi.getDeletedNotes
      .mockResolvedValueOnce({
        success: true,
        data: [deletedNote('note-1', '笔记一'), deletedNote('note-2', '笔记二')],
      })
      .mockResolvedValueOnce({ success: true, data: [] });
    notesApi.emptyTrash.mockResolvedValue({
      success: true,
      total: 2,
      deleted: 2,
      failed: 0,
    });
    pressDestructiveAlertButton();

    const { findByTestId, getByTestId } = mount();
    await findByTestId('state.trash.state.ready');

    fireEvent.press(getByTestId('action.trash.empty'));

    expect(Alert.alert).toHaveBeenCalledWith(
      '清空回收站',
      expect.stringContaining('2 条笔记'),
      expect.any(Array),
    );
    await waitFor(() => {
      expect(notesApi.emptyTrash).toHaveBeenCalled();
      expect(getByTestId('state.trash.state.empty')).toBeTruthy();
    });
    expect(showToast.success).toHaveBeenCalledWith('回收站已清空');
  });

  test('加载失败展示错误态并可重试', async () => {
    notesApi.getDeletedNotes
      .mockRejectedValueOnce(new Error('读取 Realm 失败'))
      .mockResolvedValueOnce({ success: true, data: [] });

    const { findByTestId, getByTestId } = mount();

    await findByTestId('state.trash.state.error');
    fireEvent.press(getByTestId('action.trash.retry'));

    await findByTestId('state.trash.state.empty');
    expect(notesApi.getDeletedNotes).toHaveBeenCalledTimes(2);
  });
});
