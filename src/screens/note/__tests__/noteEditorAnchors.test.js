/**
 * 笔记编辑器链路锚点回归测试（GAP-MOBILE-001）
 *
 * 目的：为 uiautomator 自动化验收与回归提供稳定 testID 锚点，
 * 覆盖「笔记编辑器页面」(NoteEditorScreen) 与「选择笔记样式」弹窗 (NoteStyleModal)。
 *
 * 约定：
 * - 断言只依赖锚点命名，不依赖任何中文文案，避免文案调整导致用例失效。
 * - 重依赖（Markdown 编辑器、版本抽屉、差异视图等）做最小 mock，
 *   它们不承载本次登记的锚点，mock 只为隔离被测锚点。
 */

const React = require('react');
const {
  render,
  waitFor,
  fireEvent,
  act,
} = require('@testing-library/react-native');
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

const mockUseTheme = () => ({
  theme: mockTheme,
  colors: mockTheme.colors,
  dimensions: mockTheme.dimensions,
  isDarkMode: false,
  themeType: 'light',
});

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

// react-native-svg：样式弹窗预览图，只做占位渲染
jest.mock('react-native-svg', () => {
  const ReactMock = require('react');
  const { View } = require('react-native');
  const makeStub = () => {
    const Stub = ({ children, ...props }) => ReactMock.createElement(View, props, children);
    return Stub;
  };
  const Svg = makeStub();
  return {
    __esModule: true,
    default: Svg,
    Svg,
    Rect: makeStub(),
    Line: makeStub(),
    Circle: makeStub(),
  };
});

// 说明：本仓库 node_modules 中未安装 @realm/react（仅 NoteEditorScreen 用到 Realm.BSON.UUID），
// 因此使用 virtual mock，避免为了跑锚点用例而改动依赖或源码。
jest.mock('@realm/react', () => ({
  Realm: {
    BSON: {
      UUID: class UUIDMock {
        toHexString() {
          return 'mock-uuid-hex';
        }
      },
    },
  },
}), { virtual: true });

jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(),
    // markdownBlockUtils.generateBlockId 会用到，保存链路依赖它
    createObjectId: jest.fn(() => 'abcdef0123456789abcdef01'),
  },
}));

// 保存链路现在走 notesApi.updateNote（入离线队列），锚点用例只关心保存后的状态锚点
jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    updateNote: jest.fn(async () => ({ success: true })),
    restoreNoteVersion: jest.fn(async () => ({
      title: '旧标题',
      content: '旧内容',
      version_number: 3,
    })),
  },
}));

// NA-DATA-10：保存为服务端模板。锚点用例只验证标题弹窗与提交参数。
jest.mock('../../../services/api/templateApi', () => ({
  __esModule: true,
  default: {
    createTemplate: jest.fn(async () => ({ id: 'template-1' })),
  },
}));

// NA-EXT-08：评论数徽标。默认离线，避免所有锚点用例都触发计数请求；
// 其余方法保留为桩，供 apiClient/tagApi 等模块加载时调用。
const mockNetworkService = {
  isOnline: jest.fn(() => false),
  addNetworkListener: jest.fn(() => jest.fn()),
  removeNetworkListener: jest.fn(),
  checkConnection: jest.fn(async () => false),
  isConnected: jest.fn(async () => false),
  getConnectionType: jest.fn(() => 'unknown'),
  getNetworkState: jest.fn(() => ({isOnline: false})),
};
jest.mock('../../../services/network/networkService', () => ({
  __esModule: true,
  default: mockNetworkService,
  networkService: mockNetworkService,
}));
jest.mock('../../../services/api/noteCommentApi', () => ({
  __esModule: true,
  default: {
    getCommentCounts: jest.fn(async () => ({})),
  },
  resolveNoteId: jest.fn(id => id),
}));

jest.mock('../../../services/api/noteVersionApi', () => ({
  compareVersions: jest.fn(async () => ({ title_diff: [], content_diff: [] })),
  restoreVersion: jest.fn(async () => ({})),
  createVersion: jest.fn(async () => ({ created: false })),
}));

// Markdown 编辑器集成体：锚点不在其中，仅需占位以免拉起重型依赖
jest.mock('../../../components/common', () => {
  const ReactMock = require('react');
  const { View } = require('react-native');
  return {
    MarkdownEditorIntegration: () => ReactMock.createElement(View, null),
    NoteShareDialog: () => null,
  };
});

jest.mock('../../../components/common/BlockReferenceModal', () => () => null);
// NA-EXT-03/04：协作连接与面板不承载本套件的锚点，最小 mock 隔离。
jest.mock('../../../hooks/useCollaboration', () => ({
  __esModule: true,
  default: () => ({
    isConnected: false,
    isConnecting: false,
    collaborators: {},
    collaboratorCount: 0,
    error: null,
    connect: jest.fn(),
    disconnect: jest.fn(),
  }),
}));
jest.mock('../../../services/auth/tokenService', () => ({
  __esModule: true,
  default: { getAccessToken: jest.fn(async () => null) },
}));
jest.mock('../../../services/sync/syncOwner', () => ({
  getCurrentSyncUserId: jest.fn(async () => null),
}));
jest.mock('../components/CollaborationPanel', () => () => null);
jest.mock('../components/VersionHistoryDrawer', () => {
  const ReactMock = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return ({ onRestore }) => ReactMock.createElement(
    TouchableOpacity,
    {
      testID: 'test.version.restore',
      onPress: () => onRestore && onRestore('v1', { source: 'local' }),
    },
    ReactMock.createElement(Text, null, 'restore'),
  );
});
jest.mock('../components/DiffView', () => () => null);
jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: { success: jest.fn(), error: jest.fn() },
}));

const realmService = require('../../../services/database/realmService').default;
const notesApi = require('../../../services/api/notesApi').default;
const templateApi = require('../../../services/api/templateApi').default;
const noteCommentApi = require('../../../services/api/noteCommentApi').default;
const { networkService } = require('../../../services/network/networkService');
const NoteEditorScreen = require('../NoteEditorScreen').default;
const NoteStyleModal = require('../../../components/note/NoteStyleModal').default;
const { noteStyles } = require('../../../components/note/NoteStyleModal');

const NOTE_ID = 'note-anchor-1';

const createNoteRecord = () => ({
  _id: NOTE_ID,
  title: '锚点测试笔记',
  content: '第一行内容\n第二行内容 ^blockanchor1',
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
});

const createFakeRealm = (noteRecord) => ({
  objectForPrimaryKey: jest.fn(() => noteRecord),
  objects: jest.fn(() => ({ filtered: jest.fn(() => []) })),
  write: jest.fn((fn) => fn()),
});

// 从 navigation.setOptions 的调用中取出 headerRight 渲染函数
const getHeaderRight = (navigation) => {
  const calls = navigation.setOptions.mock.calls.slice().reverse();
  const found = calls.find(
    ([options]) => options && typeof options.headerRight === 'function',
  );
  expect(found).toBeTruthy();
  return found[0].headerRight;
};

describe('NoteEditorScreen 锚点', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(createFakeRealm(createNoteRecord()));
    notesApi.updateNote.mockResolvedValue({ success: true });
    networkService.isOnline.mockReturnValue(false);
    noteCommentApi.getCommentCounts.mockResolvedValue({});
  });

  const mountEditor = () => {
    const navigation = { setOptions: jest.fn(), push: jest.fn() };
    const route = { params: { noteId: NOTE_ID } };
    const utils = render(
      React.createElement(NoteEditorScreen, { route, navigation }),
    );
    return { ...utils, navigation };
  };

  // 顶栏由 navigation.setOptions 注入，单独渲染以校验锚点
  const mountHeader = (navigation) => render(
    React.createElement(React.Fragment, null, getHeaderRight(navigation)()),
  );

  it('加载中提供页面根锚点与 loading 状态锚点', () => {
    // 让笔记读取一直挂起，稳定停留在加载态
    realmService.getRealm.mockImplementation(() => new Promise(() => {}));
    const { getByTestId } = mountEditor();

    expect(getByTestId('screen.noteEditor')).toBeTruthy();
    expect(getByTestId('state.noteEditor.state.loading')).toBeTruthy();
  });

  it('加载完成后提供页面根锚点、状态锚点与编辑器输入区锚点', async () => {
    const { getByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    expect(getByTestId('screen.noteEditor')).toBeTruthy();
    expect(getByTestId('input.noteEditor.content')).toBeTruthy();
    expect(getByTestId('state.noteEditor.dirty.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.noteEditor.history.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.noteEditor.diff.visibility.hidden')).toBeTruthy();
  });

  it('联网时在评论入口显示服务端评论数，超过 99 显示 99+', async () => {
    networkService.isOnline.mockReturnValue(true);
    noteCommentApi.getCommentCounts.mockResolvedValue({ 'mock-uuid': 120 });

    const { getByTestId, getByText } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.commentCount')).toBeTruthy();
    });
    expect(getByText('99+')).toBeTruthy();
    expect(noteCommentApi.getCommentCounts).toHaveBeenCalledWith([NOTE_ID]);
  });

  it('离线时不请求评论计数，也不显示徽标', async () => {
    const { queryByTestId } = mountEditor();

    await waitFor(() => {
      expect(queryByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    expect(noteCommentApi.getCommentCounts).not.toHaveBeenCalled();
    expect(queryByTestId('state.noteEditor.commentCount')).toBeNull();
  });

  it('顶栏提供保存操作锚点与工具栏历史锚点', async () => {
    const { navigation, getByTestId } = mountEditor();

    await waitFor(() => {
      expect(navigation.setOptions).toHaveBeenCalled();
    });

    const header = mountHeader(navigation);

    expect(header.getByTestId('action.noteEditor.save')).toBeTruthy();
    expect(header.getByTestId('action.noteEditor.tool.history')).toBeTruthy();
    expect(header.getByTestId('action.noteEditor.tool.share')).toBeTruthy();
    // NA-EXT-01：编辑页评论区入口锚点。
    expect(header.getByTestId('action.noteEditor.tool.comments')).toBeTruthy();
    // NA-EXT-03：编辑页协作入口锚点。
    expect(header.getByTestId('action.noteEditor.tool.collaboration')).toBeTruthy();

    // 历史锚点可驱动：点击后版本历史抽屉可见性锚点翻转
    fireEvent.press(header.getByTestId('action.noteEditor.tool.history'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.history.visibility.visible')).toBeTruthy();
    });
  });

  it('NA-DATA-10：顶栏可把当前笔记保存为服务端模板', async () => {
    const { getByTestId, navigation } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    const header = mountHeader(navigation);
    fireEvent.press(header.getByTestId('action.noteEditor.tool.saveAsTemplate'));

    await waitFor(() => {
      expect(getByTestId('input.noteEditor.templateTitleEditor')).toBeTruthy();
    });
    // RNTL 对编辑器内嵌 Modal 子树不派发合成事件（同一用例直接渲染弹窗时可派发），
    // 这里直接调用宿主 handler，仍覆盖「输入 → 提交 → 服务」整条链路。
    act(() => {
      getByTestId('input.noteEditor.templateTitleEditor').props.onChangeText(
        '  我的模板  ',
      );
    });
    await act(async () => {
      await getByTestId(
        'action.noteEditor.templateTitleEditor.save',
      ).props.onPress();
    });

    await waitFor(() => {
      expect(templateApi.createTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '我的模板',
          content: '第一行内容\n第二行内容 ^blockanchor1',
          template_type: 'custom',
        }),
      );
    });
    expect(Alert.alert).toHaveBeenCalledWith(
      '已保存为模板',
      expect.stringContaining('我的模板'),
    );
  });

  it('顶栏在页面内真实渲染，历史按钮可直接打开版本抽屉', async () => {
    // 回归：顶栏此前只存在于 navigation.setOptions.headerRight，
    // 而路由注册为 headerShown:false，运行时分享/历史/保存全部不可达。
    const { getByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    expect(getByTestId('header.noteEditor')).toBeTruthy();
    expect(getByTestId('action.noteEditor.back')).toBeTruthy();
    expect(getByTestId('action.noteEditor.save')).toBeTruthy();
    expect(getByTestId('action.noteEditor.tool.share')).toBeTruthy();

    fireEvent.press(getByTestId('action.noteEditor.tool.history'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.history.visibility.visible')).toBeTruthy();
    });
  });

  it('NA-VER-03：恢复历史版本前二次确认，确认后才落库', async () => {
    Alert.alert.mockClear();
    notesApi.restoreNoteVersion.mockClear();

    const { getByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    fireEvent.press(getByTestId('test.version.restore'));

    expect(Alert.alert).toHaveBeenCalledWith(
      '恢复历史版本',
      expect.any(String),
      expect.any(Array),
    );
    // 未确认前不得覆盖当前正文
    expect(notesApi.restoreNoteVersion).not.toHaveBeenCalled();

    const confirmCall = Alert.alert.mock.calls.find(call => call[0] === '恢复历史版本');
    const confirmButton = confirmCall[2].find(button => button.text === '恢复');
    await act(async () => {
      await confirmButton.onPress();
    });

    expect(notesApi.restoreNoteVersion).toHaveBeenCalledWith(NOTE_ID, 'v1');
  });

  it('NA-EDIT-03：笔记不存在时显示错误态，重试成功后进入编辑态', async () => {
    // 旧实现只有成功分支：objectForPrimaryKey 返回 null 时永久停在 loading。
    realmService.getRealm.mockResolvedValue(createFakeRealm(null));
    const { getByTestId, getByText, queryByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.error')).toBeTruthy();
    });
    expect(getByText('笔记不存在或已被删除')).toBeTruthy();
    expect(getByTestId('action.noteEditor.backFromError')).toBeTruthy();

    // 重试时笔记已经可用：错误态消失，进入正常编辑态。
    realmService.getRealm.mockResolvedValue(createFakeRealm(createNoteRecord()));
    fireEvent.press(getByTestId('action.noteEditor.retryLoad'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });
    expect(queryByTestId('state.noteEditor.state.error')).toBeNull();
  });

  it('版本差异弹窗提供弹窗根锚点与关闭操作锚点', async () => {
    const { getByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    expect(getByTestId('modal.noteEditor.diff')).toBeTruthy();
    expect(getByTestId('action.noteEditor.diff.close')).toBeTruthy();

    // 关闭锚点可驱动：点击后差异弹窗可见性锚点保持 hidden
    fireEvent.press(getByTestId('action.noteEditor.diff.close'));

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.diff.visibility.hidden')).toBeTruthy();
    });
  });

  it('保存进行中状态锚点切换为 saving', async () => {
    const { navigation, getByTestId } = mountEditor();

    await waitFor(() => {
      expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
    });

    const header = mountHeader(navigation);

    // 让保存阶段的上行调用一直挂起，稳定停留在保存中
    notesApi.updateNote.mockImplementation(() => new Promise(() => {}));

    await act(async () => {
      fireEvent.press(header.getByTestId('action.noteEditor.save'));
    });

    expect(getByTestId('state.noteEditor.state.saving')).toBeTruthy();
  });

  it('保存完成后状态锚点切换为 saved', async () => {
    // handleSave 成功后会挂一个 2 秒的提示定时器，用假定时器避免测试进程遗留 open handle
    jest.useFakeTimers();
    try {
      const { navigation, getByTestId } = mountEditor();

      await waitFor(() => {
        expect(getByTestId('state.noteEditor.state.idle')).toBeTruthy();
      });

      const header = mountHeader(navigation);

      await act(async () => {
        fireEvent.press(header.getByTestId('action.noteEditor.save'));
      });

      await waitFor(() => {
        expect(getByTestId('state.noteEditor.state.saved')).toBeTruthy();
      });

      expect(getByTestId('state.noteEditor.dirty.visibility.hidden')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('NoteStyleModal 锚点', () => {
  const mountModal = (props = {}) => render(
    React.createElement(NoteStyleModal, {
      visible: true,
      onClose: jest.fn(),
      onSelect: jest.fn(),
      ...props,
    }),
  );

  it('提供弹窗根锚点与关闭/创建操作锚点', () => {
    const { getByTestId } = mountModal();

    expect(getByTestId('modal.noteStyle')).toBeTruthy();
    expect(getByTestId('action.noteStyle.close')).toBeTruthy();
    expect(getByTestId('action.noteStyle.create')).toBeTruthy();
  });

  it('为每个内置样式提供 option.noteStyle.<styleId> 锚点', () => {
    const { getByTestId } = mountModal();

    noteStyles.forEach((style) => {
      expect(getByTestId(`option.noteStyle.${style.id}`)).toBeTruthy();
    });

    ['blank', 'lined', 'grid', 'dotted'].forEach((styleId) => {
      expect(getByTestId(`option.noteStyle.${styleId}`)).toBeTruthy();
    });
  });

  it('提供样式名称输入锚点', () => {
    const { getByTestId } = mountModal();

    expect(getByTestId('input.noteStyle.name')).toBeTruthy();
  });

  it('选择样式并填写名称后创建，仍以所选样式 id 与名称回调（行为不变）', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = mountModal({ onSelect, onClose });

    fireEvent.press(getByTestId('option.noteStyle.grid'));
    fireEvent.changeText(getByTestId('input.noteStyle.name'), '我的方格本');
    fireEvent.press(getByTestId('action.noteStyle.create'));

    expect(onSelect).toHaveBeenCalledWith('grid', '我的方格本');
    expect(onClose).toHaveBeenCalled();
  });

  it('关闭按钮仍然只触发 onClose（行为不变）', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = mountModal({ onSelect, onClose });

    fireEvent.press(getByTestId('action.noteStyle.close'));

    expect(onClose).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });
});
