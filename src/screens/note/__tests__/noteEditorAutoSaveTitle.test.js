/**
 * 笔记编辑器 Stage 1：标题编辑 + 自动保存（笔记功能增强批次 1）。
 *
 * 覆盖：
 * - 标题输入会置脏，并随手动保存写入 notesApi.updateNote；
 * - 停止输入后自动保存，仍走统一写路径（is_synced=false）；
 * - 设置页关闭 autoSave 后不自动保存，但手动保存仍可用；
 * - 保存失败进入 error 态、显示可重试错误，且不静默丢脏标记。
 */
const React = require('react');
const {
  render,
  waitFor: rtlWaitFor,
  fireEvent,
  act,
} = require('@testing-library/react-native');
const { ReactReduxContext } = require('react-redux');

jest.setTimeout(60000);

// 主机高负载/模拟器环境首屏初始化可能超过 RNTL 默认 1s。
// 放宽等待窗口，仍由 Jest 超时兜底，避免把环境慢误判为功能回归。
const waitFor = (callback, options = {timeout: 15000}) =>
  rtlWaitFor(callback, options);

const flattenStyle = style => {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return style.reduce(
      (acc, item) => Object.assign(acc, flattenStyle(item)),
      {},
    );
  }
  return style;
};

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

// NA-EDIT-08：提醒入口会先确保笔记上行；测试里替换为可控结果，避免真实网络。
const mockEnsureNoteUploaded = jest.fn();
jest.mock('../../../services/notes/noteUploadPreparation', () => ({
  __esModule: true,
  ensureNoteUploaded: (...args) => mockEnsureNoteUploaded(...args),
  default: {
    ensureNoteUploaded: (...args) => mockEnsureNoteUploaded(...args),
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
  const { TouchableOpacity, View } = require('react-native');
  return {
    MarkdownEditorIntegration: ({ onChange }) =>
      ReactMock.createElement(
        TouchableOpacity,
        {
          testID: 'mock.editor.change.auto',
          onPress: () => onChange('自动保存的新内容'),
        },
        ReactMock.createElement(View),
      ),
    NoteShareDialog: () => null,
  };
});

jest.mock('../../../components/common/BlockReferenceModal', () => () => null);
jest.mock('../components/VersionHistoryDrawer', () => () => null);
jest.mock('../components/DiffView', () => () => null);

// NA-UX-14：只断言触觉调用，不真正振动。
jest.mock('../../../utils/haptics', () => ({
  lightFeedback: jest.fn(),
  mediumFeedback: jest.fn(),
  heavyFeedback: jest.fn(),
  successFeedback: jest.fn(),
  warningFeedback: jest.fn(),
  errorFeedback: jest.fn(),
  selectionFeedback: jest.fn(),
}));
const haptics = require('../../../utils/haptics');

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const noteVersionApi = require('../../../services/api/noteVersionApi');
const NoteEditorScreen = require('../NoteEditorScreen').default;

const NOTE_ID = 'note-autosave-1';

const createNoteRecord = () => ({
  _id: NOTE_ID,
  title: '旧标题',
  content: '原始内容',
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
});

const createFakeRealm = noteRecord => ({
  objectForPrimaryKey: jest.fn(() => noteRecord),
  objects: jest.fn(() => ({ filtered: jest.fn(() => []) })),
  write: jest.fn(fn => fn()),
});

const getHeaderRight = navigation => {
  const calls = navigation.setOptions.mock.calls.slice().reverse();
  const found = calls.find(([options]) => options && typeof options.headerRight === 'function');
  expect(found).toBeTruthy();
  return found[0].headerRight;
};

const mountEditor = ({ wrapper } = {}) => {
  const navigation = {
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    navigate: jest.fn(),
    push: jest.fn(),
    dispatch: jest.fn(),
  };
  const route = { params: { noteId: NOTE_ID } };
  const utils = render(
    React.createElement(NoteEditorScreen, { route, navigation }),
    wrapper ? { wrapper } : undefined,
  );
  return { ...utils, navigation };
};

const flushPromises = async (rounds = 6) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

const makeAutoSaveWrapper = enabled => {
  const fakeStore = {
    getState: () => ({ settings: { autoSave: enabled } }),
    subscribe: () => () => {},
  };
  return ({ children }) =>
    React.createElement(ReactReduxContext.Provider, { value: { store: fakeStore } }, children);
};

describe('NoteEditor 标题与自动保存', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(createFakeRealm(createNoteRecord()));
    notesApi.updateNote.mockResolvedValue({ success: true });
    notesApi.createNoteVersion.mockResolvedValue({ success: true });
  });

  test('标题输入进入脏态，手动保存同时写入标题与正文', async () => {
    const { getByTestId, navigation, unmount } = mountEditor({
      wrapper: makeAutoSaveWrapper(false),
    });
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.noteEditor.title'), '新的标题');
    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });

    const header = render(
      React.createElement(React.Fragment, null, getHeaderRight(navigation)()),
    );
    fireEvent.press(header.getByTestId('action.noteEditor.save'));

    await waitFor(() => {
      expect(notesApi.updateNote).toHaveBeenCalledWith(
        NOTE_ID,
        expect.objectContaining({
          title: '新的标题',
          is_synced: false,
        }),
      );
    });
    // 服务端版本快照必须记录保存前内容（NA-VER-05）。
    expect(noteVersionApi.createVersion).toHaveBeenCalledWith(
      NOTE_ID,
      expect.objectContaining({
        title: '旧标题',
        content: '原始内容',
        autoSave: false,
      }),
    );
    // NA-UX-14：手动保存成功给一次触觉确认。
    expect(haptics.successFeedback).toHaveBeenCalledTimes(1);
    unmount();
  });

  test('停止输入后自动保存，走统一写路径并进入 saved 态', async () => {
    const { getByTestId, unmount } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    jest.useFakeTimers();
    try {
      fireEvent.press(getByTestId('mock.editor.change.auto'));
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();

      await act(async () => {
        jest.advanceTimersByTime(1300);
        await flushPromises();
      });

      expect(notesApi.updateNote).toHaveBeenCalledWith(
        NOTE_ID,
        expect.objectContaining({
          content: expect.stringContaining('自动保存的新内容'),
          is_synced: false,
        }),
      );
      expect(noteVersionApi.createVersion).toHaveBeenCalledWith(
        NOTE_ID,
        expect.objectContaining({ autoSave: true, title: '旧标题' }),
      );
      expect(getByTestId('state.noteEditor.state.saved')).toBeTruthy();
      // 自动保存不振动，避免每次停顿都触发触觉。
      expect(haptics.successFeedback).not.toHaveBeenCalled();
    } finally {
      unmount();
      jest.useRealTimers();
    }
  });

  test('设置页关闭自动保存后不自动写库，手动保存仍可用', async () => {
    const { getByTestId, navigation, unmount } = mountEditor({
      wrapper: makeAutoSaveWrapper(false),
    });
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());
    expect(getByTestId('state.noteEditor.autoSave.enabled.false')).toBeTruthy();

    jest.useFakeTimers();
    try {
      fireEvent.press(getByTestId('mock.editor.change.auto'));
      await act(async () => {
        jest.advanceTimersByTime(5000);
        await flushPromises();
      });
      expect(notesApi.updateNote).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }

    const header = render(
      React.createElement(React.Fragment, null, getHeaderRight(navigation)()),
    );
    fireEvent.press(header.getByTestId('action.noteEditor.save'));
    await waitFor(() => expect(notesApi.updateNote).toHaveBeenCalled());
    unmount();
  });

  test('保存失败显示错误态与重试入口，脏标记保留', async () => {
    notesApi.updateNote.mockRejectedValueOnce(new Error('磁盘空间不足'));
    const { getByTestId, navigation, unmount } = mountEditor({
      wrapper: makeAutoSaveWrapper(false),
    });
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.noteEditor.title'), '保存失败标题');
    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });

    const header = render(
      React.createElement(React.Fragment, null, getHeaderRight(navigation)()),
    );
    fireEvent.press(header.getByTestId('action.noteEditor.save'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.error')).toBeTruthy();
    });
    expect(getByTestId('state.noteEditor.saveError.visibility.visible')).toBeTruthy();
    expect(getByTestId('state.noteEditor.saveError.message').props.children).toBe('磁盘空间不足');
    // NA-EDIT-23：错误横幅不再固定浅粉底，改用半透明错误色（暗色主题可读）。
    expect(
      flattenStyle(getByTestId('state.noteEditor.saveError').props.style)
        .backgroundColor,
    ).toBe('rgba(220,38,38,0.10)');
    expect(getByTestId('action.noteEditor.saveRetry')).toBeTruthy();
    expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    unmount();
  });

  test('手动保存失败后不自动在后台重试', async () => {
    notesApi.updateNote.mockRejectedValueOnce(new Error('磁盘空间不足'));
    const { getByTestId, navigation, unmount } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.changeText(getByTestId('input.noteEditor.title'), '手动失败标题');
    await waitFor(() => {
      expect(getByTestId('state.noteEditor.dirty.visibility.visible')).toBeTruthy();
    });

    const header = render(
      React.createElement(React.Fragment, null, getHeaderRight(navigation)()),
    );
    fireEvent.press(header.getByTestId('action.noteEditor.save'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.error')).toBeTruthy();
    });
    expect(notesApi.updateNote).toHaveBeenCalledTimes(1);

    jest.useFakeTimers();
    try {
      act(() => {
        jest.advanceTimersByTime(20000);
      });
      // 手动保存失败只提供显式重试入口，不在后台无限重试
      expect(notesApi.updateNote).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      unmount();
    }
  });

  test('自动保存失败后按退避重试，重试成功进入 saved 态', async () => {
    notesApi.updateNote.mockRejectedValueOnce(new Error('网络抖动'));
    const { getByTestId, unmount } = mountEditor();
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    jest.useFakeTimers();
    try {
      fireEvent.press(getByTestId('mock.editor.change.auto'));

      await act(async () => {
        jest.advanceTimersByTime(1300);
        await flushPromises();
      });
      expect(getByTestId('state.noteEditor.state.error')).toBeTruthy();
      expect(notesApi.updateNote).toHaveBeenCalledTimes(1);

      // 自动保存的退避基数是 5 秒：首次失败后应再次尝试，而不是永久停摆
      await act(async () => {
        jest.advanceTimersByTime(5000);
        await flushPromises();
      });

      expect(notesApi.updateNote).toHaveBeenCalledTimes(2);
      expect(getByTestId('state.noteEditor.state.saved')).toBeTruthy();
      expect(getByTestId('state.noteEditor.dirty.visibility.hidden')).toBeTruthy();
    } finally {
      unmount();
      jest.useRealTimers();
    }
  });

  test('提醒入口先确保笔记上行，再带服务端 id 进入 AddReminder', async () => {
    mockEnsureNoteUploaded.mockResolvedValueOnce({ok: true, serverId: 'server-note-1'});
    const { getByTestId, navigation, unmount } = mountEditor({
      wrapper: makeAutoSaveWrapper(false),
    });
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteEditor.tool.reminder'));

    await waitFor(() => {
      expect(navigation.navigate).toHaveBeenCalledWith(
        'AddReminder',
        expect.objectContaining({noteId: 'server-note-1'}),
      );
    });
    expect(mockEnsureNoteUploaded).toHaveBeenCalledWith(NOTE_ID);
    unmount();
  });

  test('笔记未能上行时提示原因，不进入 AddReminder', async () => {
    const { Alert } = require('react-native');
    mockEnsureNoteUploaded.mockResolvedValueOnce({ok: false, reason: 'offline'});
    const { getByTestId, navigation, unmount } = mountEditor({
      wrapper: makeAutoSaveWrapper(false),
    });
    await waitFor(() => expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy());

    fireEvent.press(getByTestId('action.noteEditor.tool.reminder'));

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        '无法创建提醒',
        '当前离线，请联网并同步笔记后再创建提醒',
      );
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
    unmount();
  });
});
