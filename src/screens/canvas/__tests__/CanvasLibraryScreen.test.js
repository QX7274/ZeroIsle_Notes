/**
 * 画布库屏幕（NA-CANVAS-09）行为：
 * 列表/空态/错误重试、打开、新建（样式即模板）、重命名、复制、删除确认。
 */

const React = require('react');
const { render, fireEvent, waitFor, act } = require('@testing-library/react-native');
const { Alert } = require('react-native');

const mockColors = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  primary: '#2563EB',
  white: '#FFFFFF',
  error: '#DC2626',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: mockColors, theme: { colors: mockColors } }),
}));

const mockListCanvases = jest.fn();
const mockDuplicateCanvas = jest.fn();
const mockRenameCanvas = jest.fn();
const mockDeleteCanvas = jest.fn();
jest.mock('../../../services/canvas/canvasLibraryService', () => ({
  listCanvases: (...args) => mockListCanvases(...args),
  duplicateCanvas: (...args) => mockDuplicateCanvas(...args),
  renameCanvas: (...args) => mockRenameCanvas(...args),
  deleteCanvas: (...args) => mockDeleteCanvas(...args),
  canvasStyleName: style => style,
}));

const mockCreateObjectId = jest.fn(() => 'created-canvas-id');
jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: { createObjectId: (...args) => mockCreateObjectId(...args) },
}));

const mockToast = { success: jest.fn(), error: jest.fn() };
jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: mockToast,
}));

jest.mock('../../../components/canvas/CanvasStyleModal', () => {
  const ReactMock = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return function MockCanvasStyleModal({ visible, onSelect }) {
    if (!visible) {
      return null;
    }
    return ReactMock.createElement(
      TouchableOpacity,
      {
        testID: 'stub.canvasStyle.grid',
        onPress: () => onSelect('grid', '测试画布'),
      },
      ReactMock.createElement(Text, null, '方格纸'),
    );
  };
});

const CanvasLibraryScreen = require('../CanvasLibraryScreen').default;

const makeCanvas = (overrides = {}) => ({
  id: 'canvas-1',
  title: '画布一',
  canvasStyle: 'white',
  styleName: '白色纸张',
  updatedAt: new Date('2026-12-10T08:30:00'),
  updatedAtMs: 0,
  ...overrides,
});

const renderScreen = async listResult => {
  mockListCanvases.mockResolvedValue(listResult);
  const listeners = {};
  const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    addListener: jest.fn((event, callback) => {
      listeners[event] = callback;
      return () => {
        delete listeners[event];
      };
    }),
  };
  const utils = render(<CanvasLibraryScreen navigation={navigation} />);
  await waitFor(() =>
    expect(utils.getByTestId('state.canvasLibrary.state.ready')).toBeTruthy(),
  );
  return { ...utils, navigation, listeners };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateObjectId.mockReturnValue('created-canvas-id');
});

describe('CanvasLibraryScreen', () => {
  test('列出画布，点击条目打开 InfiniteCanvas', async () => {
    const { getByTestId, getByText, navigation } = await renderScreen([
      makeCanvas(),
      makeCanvas({
        id: 'canvas-2',
        title: '画布二',
        canvasStyle: 'grid',
        styleName: '方格纸',
      }),
    ]);

    expect(getByTestId('state.canvasLibrary.count.2')).toBeTruthy();
    expect(getByText('画布一')).toBeTruthy();
    expect(getByText(/方格纸 · 更新于 2026-12-10/)).toBeTruthy();

    fireEvent.press(getByTestId('canvasLibrary.item.canvas-2'));
    expect(navigation.navigate).toHaveBeenCalledWith('InfiniteCanvas', {
      noteId: 'canvas-2',
      title: '画布二',
      canvasStyle: 'grid',
    });
  });

  test('空态提示并可从空态新建（样式选择作为模板）', async () => {
    mockListCanvases.mockResolvedValue([]);
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const { getByTestId, getByText } = render(
      <CanvasLibraryScreen navigation={navigation} />,
    );

    await waitFor(() =>
      expect(getByTestId('state.canvasLibrary.state.empty')).toBeTruthy(),
    );
    expect(getByText('还没有画布')).toBeTruthy();

    fireEvent.press(getByTestId('action.canvasLibrary.createEmpty'));
    expect(
      getByTestId('state.canvasLibrary.styleModal.visibility.visible'),
    ).toBeTruthy();

    fireEvent.press(getByTestId('stub.canvasStyle.grid'));
    expect(mockCreateObjectId).toHaveBeenCalledTimes(1);
    expect(navigation.navigate).toHaveBeenCalledWith('InfiniteCanvas', {
      noteId: 'created-canvas-id',
      title: '测试画布',
      canvasStyle: 'grid',
      createNew: true,
    });
  });

  test('从画布返回（focus）时重新加载，避免标题停留在旧值', async () => {
    const { listeners } = await renderScreen([makeCanvas()]);
    expect(mockListCanvases).toHaveBeenCalledTimes(1);

    // 首次 focus 与挂载加载重合，跳过；之后每次返回都刷新。
    await act(async () => {
      listeners.focus();
    });
    expect(mockListCanvases).toHaveBeenCalledTimes(1);

    await act(async () => {
      listeners.focus();
    });
    await waitFor(() => expect(mockListCanvases).toHaveBeenCalledTimes(2));
  });

  test('加载失败显示错误态，重试后恢复列表', async () => {
    mockListCanvases
      .mockRejectedValueOnce(new Error('读取画布失败'))
      .mockResolvedValueOnce([makeCanvas()]);
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const { getByTestId, getByText } = render(
      <CanvasLibraryScreen navigation={navigation} />,
    );

    await waitFor(() =>
      expect(getByTestId('state.canvasLibrary.state.error')).toBeTruthy(),
    );
    expect(getByText('读取画布失败')).toBeTruthy();

    fireEvent.press(getByTestId('action.canvasLibrary.retry'));

    await waitFor(() =>
      expect(getByTestId('state.canvasLibrary.state.ready')).toBeTruthy(),
    );
    expect(getByTestId('state.canvasLibrary.count.1')).toBeTruthy();
  });

  test('复制画布后刷新列表并提示新标题', async () => {
    mockDuplicateCanvas.mockResolvedValue({ id: 'copy-id', title: '画布一 副本' });
    mockListCanvases
      .mockResolvedValueOnce([makeCanvas()])
      .mockResolvedValueOnce([
        makeCanvas({ id: 'copy-id', title: '画布一 副本' }),
        makeCanvas(),
      ]);
    const navigation = { navigate: jest.fn(), goBack: jest.fn() };
    const { getByTestId, getByText } = render(
      <CanvasLibraryScreen navigation={navigation} />,
    );

    await waitFor(() =>
      expect(getByTestId('state.canvasLibrary.state.ready')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.canvasLibrary.duplicate.canvas-1'));

    await waitFor(() => expect(mockDuplicateCanvas).toHaveBeenCalledWith('canvas-1'));
    await waitFor(() =>
      expect(getByTestId('state.canvasLibrary.count.2')).toBeTruthy(),
    );
    expect(getByText('画布一 副本')).toBeTruthy();
    expect(mockToast.success).toHaveBeenCalledWith('已复制为「画布一 副本」');
  });

  test('重命名提交后调用服务并更新列表标题', async () => {
    mockRenameCanvas.mockResolvedValue('新标题');
    const { getByTestId } = await renderScreen([makeCanvas()]);

    fireEvent.press(getByTestId('action.canvasLibrary.rename.canvas-1'));
    expect(getByTestId('modal.canvasLibrary.renameModal')).toBeTruthy();

    fireEvent.changeText(
      getByTestId('input.canvasLibrary.renameModal'),
      '新标题',
    );
    fireEvent.press(getByTestId('action.canvasLibrary.renameModal.save'));

    await waitFor(() =>
      expect(mockRenameCanvas).toHaveBeenCalledWith('canvas-1', '新标题'),
    );
    await waitFor(() => expect(getByTestId('canvasLibrary.item.canvas-1')).toBeTruthy());
    expect(mockToast.success).toHaveBeenCalledWith('画布已重命名');
  });

  test('删除需确认，确认后从列表移除并调用软删除', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockDeleteCanvas.mockResolvedValue({ success: true });
    const { getByTestId, queryByTestId } = await renderScreen([makeCanvas()]);

    fireEvent.press(getByTestId('action.canvasLibrary.delete.canvas-1'));

    expect(alertSpy).toHaveBeenCalledWith(
      '删除画布',
      expect.stringContaining('画布一'),
      expect.any(Array),
    );
    const buttons = alertSpy.mock.calls[0][2];
    const destructive = buttons.find(button => button.style === 'destructive');
    expect(destructive).toBeTruthy();

    await act(async () => {
      await destructive.onPress();
    });

    expect(mockDeleteCanvas).toHaveBeenCalledWith('canvas-1');
    expect(queryByTestId('canvasLibrary.item.canvas-1')).toBeNull();
    expect(mockToast.success).toHaveBeenCalledWith(
      '画布已删除，可在最近删除中恢复',
    );
    alertSpy.mockRestore();
  });
});
