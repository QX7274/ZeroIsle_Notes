/**
 * 回归 AUD-A-002 / AUD-A-003：
 * - 编辑后 isDirty 必须为 true，返回被拦截；
 * - 保存走 notesApi.updateNote（入离线队列 + is_synced=false），不再只写 Realm。
 */
const React = require('react');
const { render, waitFor, fireEvent } = require('@testing-library/react-native');
const { Alert } = require('react-native');

const mockTheme = {
  colors: {
    background: '#FFFFFF',
    card: '#F5F5F5',
    surface: '#FFFFFF',
    text: '#111111',
    textSecondary: '#666666',
    textLight: '#999999',
    primary: '#2563EB',
    success: '#4CAF50',
    warning: '#FF9500',
    border: '#DDDDDD',
  },
  dimensions: {
    FONT_SIZE: { XSMALL: 10, SMALL: 12, MEDIUM: 16, LARGE: 18, XLARGE: 22 },
    LINE_HEIGHT: { MEDIUM: 24 },
    SPACING: { XSMALL: 2, SMALL: 4, MEDIUM: 8, LARGE: 16 },
    BORDER_RADIUS: { SMALL: 4, MEDIUM: 8 },
  },
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: mockTheme, isDarkMode: false }),
}));

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(),
    createObjectId: jest.fn(() => 'abcdef0123456789abcdef01'),
  },
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: { updateNote: jest.fn(async () => ({ success: true })) },
}));

jest.mock('../../../services/offline/getNotes', () => ({
  markNoteOpenedAt: jest.fn(),
}));

jest.mock('../../../services/api/noteVersionApi', () => ({
  compareVersions: jest.fn(),
  restoreVersion: jest.fn(),
  createVersion: jest.fn(async () => ({ created: false })),
}));

jest.mock('../../../components/common', () => {
  const ReactMock = require('react');
  const { TouchableOpacity } = require('react-native');
  return {
    MarkdownEditorIntegration: ({ onChange }) =>
      ReactMock.createElement(TouchableOpacity, {
        testID: 'mock.editor.change',
        onPress: () => onChange('用户改动后的内容'),
      }),
    NoteShareDialog: () => null,
  };
});

jest.mock('../../../components/common/BlockReferenceModal', () => () => null);
jest.mock('../components/VersionHistoryDrawer', () => () => null);
jest.mock('../components/DiffView', () => () => null);

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const NoteEditorScreen = require('../NoteEditorScreen').default;

const NOTE_ID = 'note-dirty-1';

const createNoteRecord = () => ({
  _id: NOTE_ID,
  title: '脏标记测试',
  content: '原始内容',
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
});

const createFakeRealm = noteRecord => ({
  objectForPrimaryKey: jest.fn(() => noteRecord),
  objects: jest.fn(() => ({ filtered: jest.fn(() => []) })),
  write: jest.fn(fn => fn()),
});

const mountEditor = () => {
  const navigation = {
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    push: jest.fn(),
    dispatch: jest.fn(),
  };
  const route = { params: { noteId: NOTE_ID } };
  const utils = render(React.createElement(NoteEditorScreen, { route, navigation }));
  return { ...utils, navigation };
};

// 每次 isDirty 变化都会重新订阅，必须取当前最新一次注册的处理器
const getLatestBeforeRemove = navigation => {
  const call = navigation.addListener.mock.calls
    .slice()
    .reverse()
    .find(([eventName]) => eventName === 'beforeRemove');
  return call && call[1];
};

const getHeaderRight = navigation => {
  const calls = navigation.setOptions.mock.calls.slice().reverse();
  const found = calls.find(([options]) => options && typeof options.headerRight === 'function');
  return found[0].headerRight;
};

describe('NoteEditorScreen 脏标记与保存链路', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(createFakeRealm(createNoteRecord()));
  });

  test('未改动时返回不拦截', async () => {
    const { getByTestId, navigation } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    const event = { preventDefault: jest.fn(), data: { action: { type: 'GO_BACK' } } };
    getLatestBeforeRemove(navigation)(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  test('编辑后脏标记可见，返回被拦截；放弃后才 dispatch', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, navigation } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.press(getByTestId('mock.editor.change'));
    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });

    const action = { type: 'GO_BACK' };
    const event = { preventDefault: jest.fn(), data: { action } };
    getLatestBeforeRemove(navigation)(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalled();

    // 选择「放弃并继续」
    const buttons = alertSpy.mock.calls[0][2];
    const discard = buttons.find(button => button.text === '放弃并继续');
    discard.onPress();
    expect(navigation.dispatch).toHaveBeenCalledWith(action);

    alertSpy.mockRestore();
  });

  test('保存调用 notesApi.updateNote 并显式传 is_synced=false', async () => {
    const { getByTestId, navigation } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    const header = render(React.createElement(React.Fragment, null, getHeaderRight(navigation)()));
    fireEvent.press(header.getByTestId('action.noteEditor.save'));

    await waitFor(() => {
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        NOTE_ID,
        expect.objectContaining({ is_synced: false }),
      );
    });
  });
});
