/**
 * 笔记编辑器撤销/重做：
 * - 用户输入后撤销按钮可用，撤销回到输入前正文；
 * - 撤销后可重做；
 * - 外部 value（撤销结果）会同步到编辑器（由 MarkdownEditorIntegration 负责）。
 */
const React = require('react');
const {
  render,
  waitFor,
  fireEvent,
} = require('@testing-library/react-native');
const { ReactReduxContext } = require('react-redux');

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
    error: '#DC2626',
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
  default: {
    updateNote: jest.fn(async () => ({ success: true })),
    createNoteVersion: jest.fn(async () => ({ success: true })),
    createNote: jest.fn(async () => ({ success: true, data: { _id: 'created-note' } })),
  },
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
  const { Text, TouchableOpacity } = require('react-native');
  return {
    MarkdownEditorIntegration: ({ value, onChange }) =>
      ReactMock.createElement(
        ReactMock.Fragment,
        null,
        ReactMock.createElement(Text, { testID: 'mock.editor.value' }, value),
        ReactMock.createElement(TouchableOpacity, {
          testID: 'mock.editor.change',
          onPress: () => onChange('用户编辑后的正文'),
        }),
      ),
    NoteShareDialog: () => null,
  };
});

jest.mock('../../../components/common/BlockReferenceModal', () => () => null);
jest.mock('../components/VersionHistoryDrawer', () => () => null);
jest.mock('../components/DiffView', () => () => null);

const realmService = require('../../../services/database/realmService').default;
const NoteEditorScreen = require('../NoteEditorScreen').default;

const NOTE_ID = 'note-undo-redo-1';

const createNoteRecord = () => ({
  _id: NOTE_ID,
  title: '标题',
  content: '原始内容',
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
});

const createFakeRealm = noteRecord => ({
  objectForPrimaryKey: jest.fn(() => noteRecord),
  objects: jest.fn(() => ({ filtered: jest.fn(() => []) })),
  write: jest.fn(fn => fn()),
});

// 关闭自动保存，避免 1.2 秒定时器干扰；撤销/重做本身不依赖保存。
const wrapper = ({ children }) =>
  React.createElement(
    ReactReduxContext.Provider,
    {
      value: {
        store: {
          getState: () => ({ settings: { autoSave: false } }),
          subscribe: () => () => {},
        },
      },
    },
    children,
  );

const mountEditor = () => {
  const navigation = {
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    push: jest.fn(),
    dispatch: jest.fn(),
  };
  const utils = render(
    React.createElement(NoteEditorScreen, {
      route: { params: { noteId: NOTE_ID } },
      navigation,
    }),
    { wrapper },
  );
  return { ...utils, navigation };
};

describe('NoteEditor 撤销/重做', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(createFakeRealm(createNoteRecord()));
  });

  test('输入后可撤销并回到原始内容，撤销结果同步到编辑器', async () => {
    const { getByTestId, unmount } = mountEditor();
    await waitFor(() =>
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy(),
    );
    expect(getByTestId('mock.editor.value').props.children).toBe('原始内容');
    expect(getByTestId('state.noteEditor.undo.enabled.false')).toBeTruthy();

    fireEvent.press(getByTestId('mock.editor.change'));
    expect(getByTestId('mock.editor.value').props.children).toBe(
      '用户编辑后的正文',
    );
    expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    expect(getByTestId('state.noteEditor.undo.enabled.true')).toBeTruthy();

    fireEvent.press(getByTestId('action.noteEditor.undo'));
    expect(getByTestId('mock.editor.value').props.children).toBe('原始内容');
    expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    expect(getByTestId('state.noteEditor.redo.enabled.true')).toBeTruthy();

    fireEvent.press(getByTestId('action.noteEditor.redo'));
    expect(getByTestId('mock.editor.value').props.children).toBe(
      '用户编辑后的正文',
    );
    expect(getByTestId('state.noteEditor.undo.enabled.true')).toBeTruthy();
    unmount();
  });
});
