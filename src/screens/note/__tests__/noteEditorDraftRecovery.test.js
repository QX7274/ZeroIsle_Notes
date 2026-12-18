/**
 * 编辑器草稿恢复（NA-EDIT-24）。
 *
 * 崩溃/强杀后重新进入笔记：若本地草稿与已保存内容不同，提示恢复；
 * 恢复后进入脏态，保存成功后草稿被清除；内容一致时不提示并清掉陈旧草稿。
 */
const React = require('react');
const {
  render,
  fireEvent,
  waitFor,
  act,
  configure,
} = require('@testing-library/react-native');

// 主机高负载时首屏与草稿读取会超过 RNTL 默认 5s；放宽等待窗口，
// 与其它编辑器套件保持一致（断言不放宽，只放宽超时）。
configure({asyncUtilTimeout: 15000});
jest.setTimeout(60000);
const {ReactReduxContext} = require('react-redux');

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
    FONT_SIZE: {XSMALL: 10, SMALL: 12, MEDIUM: 16, LARGE: 18, XLARGE: 22},
    LINE_HEIGHT: {MEDIUM: 24},
    SPACING: {XSMALL: 2, SMALL: 4, MEDIUM: 8, LARGE: 16},
    BORDER_RADIUS: {SMALL: 4, MEDIUM: 8},
  },
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({theme: mockTheme, isDarkMode: false}),
}));

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(),
    createObjectId: jest.fn(() => 'abcdef0123456789abcdef01'),
  },
}));

const mockSaveDraft = jest.fn(async () => null);
const mockLoadDraft = jest.fn(async () => null);
const mockClearDraft = jest.fn(async () => {});
jest.mock('../../../services/notes/noteDraftStore', () => {
  const actual = jest.requireActual('../../../services/notes/noteDraftStore');
  return {
    ...actual,
    saveDraft: (...args) => mockSaveDraft(...args),
    loadDraft: (...args) => mockLoadDraft(...args),
    clearDraft: (...args) => mockClearDraft(...args),
  };
});

jest.mock('../../../services/notes/noteUploadPreparation', () => ({
  __esModule: true,
  ensureNoteUploaded: jest.fn(),
  default: {ensureNoteUploaded: jest.fn()},
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: jest.fn(async () => ({success: true})),
    createNoteVersion: jest.fn(async () => ({success: true})),
    createNote: jest.fn(async () => ({success: true, data: {_id: 'created-note'}})),
  },
}));

jest.mock('../../../services/offline/getNotes', () => ({
  markNoteOpenedAt: jest.fn(),
}));

jest.mock('../../../services/api/noteVersionApi', () => ({
  compareVersions: jest.fn(),
  restoreVersion: jest.fn(),
  createVersion: jest.fn(async () => ({created: false})),
}));

jest.mock('../../../components/common', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return {
    MarkdownEditorIntegration: () => ReactMock.createElement(View),
    NoteShareDialog: () => null,
  };
});

jest.mock('../../../components/common/BlockReferenceModal', () => () => null);
jest.mock('../components/VersionHistoryDrawer', () => () => null);
jest.mock('../components/DiffView', () => () => null);

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const NoteEditorScreen = require('../NoteEditorScreen').default;
const {Alert} = require('react-native');

const NOTE_ID = 'note-draft-1';

const createNoteRecord = () => ({
  _id: NOTE_ID,
  title: '已保存标题',
  content: '已保存正文',
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
});

const mountEditor = () => {
  const navigation = {
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    navigate: jest.fn(),
    push: jest.fn(),
    dispatch: jest.fn(),
  };
  const route = {params: {noteId: NOTE_ID}};
  const fakeStore = {
    getState: () => ({settings: {autoSave: false}}),
    subscribe: () => () => {},
  };
  const wrapper = ({children}) =>
    React.createElement(ReactReduxContext.Provider, {value: {store: fakeStore}}, children);
  const utils = render(
    React.createElement(NoteEditorScreen, {route, navigation}),
    {wrapper},
  );
  return {...utils, navigation};
};

const findDraftAlert = () =>
  Alert.alert.mock.calls.find(([title]) => title === '恢复未保存的草稿？');

beforeEach(() => {
  jest.clearAllMocks();
  realmService.getRealm.mockResolvedValue({
    objectForPrimaryKey: jest.fn(() => createNoteRecord()),
    objects: jest.fn(() => ({filtered: jest.fn(() => [])})),
    write: jest.fn(fn => fn()),
  });
  notesApi.updateNote.mockResolvedValue({success: true});
  mockLoadDraft.mockResolvedValue(null);
});

describe('NoteEditor 草稿恢复', () => {
  test('草稿与已保存内容不同时提示恢复', async () => {
    mockLoadDraft.mockResolvedValue({
      noteId: NOTE_ID,
      title: '草稿标题',
      content: '草稿正文',
      savedAt: '2026-12-09T10:00:00.000Z',
      version: 1,
    });

    const {getByTestId} = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    const alert = await waitFor(() => {
      const found = findDraftAlert();
      expect(found).toBeTruthy();
      return found;
    });

    // 点「恢复草稿」后进入脏态，内容替换为草稿。
    const restoreButton = alert[2].find(button => button.text === '恢复草稿');
    act(() => restoreButton.onPress());

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });
    expect(mockClearDraft).not.toHaveBeenCalled();
  });

  test('草稿与已保存内容一致时清掉陈旧草稿且不提示', async () => {
    mockLoadDraft.mockResolvedValue({
      noteId: NOTE_ID,
      title: '已保存标题',
      content: '已保存正文',
      savedAt: '2026-12-09T10:00:00.000Z',
      version: 1,
    });

    const {getByTestId} = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    await waitFor(() => expect(mockClearDraft).toHaveBeenCalledWith(NOTE_ID));
    expect(findDraftAlert()).toBeUndefined();
  });

  test('点「丢弃草稿」清除草稿但保持已保存内容', async () => {
    mockLoadDraft.mockResolvedValue({
      noteId: NOTE_ID,
      title: '草稿标题',
      content: '草稿正文',
      savedAt: '2026-12-09T10:00:00.000Z',
      version: 1,
    });

    const {getByTestId} = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    const alert = await waitFor(() => {
      const found = findDraftAlert();
      expect(found).toBeTruthy();
      return found;
    });
    const discardButton = alert[2].find(button => button.text === '丢弃草稿');
    act(() => discardButton.onPress());

    expect(mockClearDraft).toHaveBeenCalledWith(NOTE_ID);
    expect(getByTestId('state.noteEditor.dirty.visibility.hidden')).toBeTruthy();
  });

  test('保存成功后清除草稿', async () => {
    mockLoadDraft.mockResolvedValue(null);
    const {getByTestId, navigation} = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.noteEditor.title'), '新标题');
    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });

    const calls = navigation.setOptions.mock.calls.slice().reverse();
    const header = calls.find(([options]) => options && typeof options.headerRight === 'function');
    const headerView = render(React.createElement(React.Fragment, null, header[0].headerRight()));
    fireEvent.press(headerView.getByTestId('action.noteEditor.save'));

    await waitFor(() => expect(notesApi.updateNote).toHaveBeenCalled());
    await waitFor(() => expect(mockClearDraft).toHaveBeenCalledWith(NOTE_ID));
  });
});
