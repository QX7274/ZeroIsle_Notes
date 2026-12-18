/**
 * NA-STACK-08 / NA-HOME-01 行为回归：首页卡片点击必须消费父级 onPress。
 *
 * 旧缺陷是 `NoteItem` 内部的 TouchableOpacity 调用了自己的 handleFilePress，
 * 于是选择模式点卡片会打开笔记而不是勾选，文本/Markdown 路由也从未生效。
 * 之前的静态契约测试只断言源码字符串，没能发现这条死接线；
 * 这里真正渲染 HomeScreen 并点击卡片。
 *
 * 注意：HomeScreen 初始化会多次 setState（loading/排序/历史缓存），
 * 每次重渲染都会替换 FlatList 子树。必须在状态稳定后重新取元素再点击，
 * 否则拿到的是已卸载的旧实例，fireEvent 会静默无效。
 */
const React = require('react');
const {
  render,
  fireEvent,
  waitFor: rtlWaitFor,
  act,
} = require('@testing-library/react-native');
const { resolveGridColumns } = require('../../../utils/homeGrid');

jest.setTimeout(60000);

// 主机高负载时首页初始化可能超过 RNTL 默认 1s。
// 放宽等待窗口，仍由 Jest 超时兜底，避免把环境慢误判为功能回归。
const waitFor = (callback, options = {timeout: 15000}) =>
  rtlWaitFor(callback, options);

const mockRN = require('react-native');

// FlatList 在测试渲染器里不产生布局，直接按 data 展开，模拟可见卡片。
let lastFlatListProps = null;
mockRN.FlatList = ({ data = [], renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent, ...rest }) => {
  lastFlatListProps = {
    ...rest,
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListFooterComponent,
  };
  const toElement = (candidate, key) => {
    if (!candidate) {
      return null;
    }
    return React.isValidElement(candidate)
      ? React.cloneElement(candidate, { key })
      : React.createElement(candidate, { key });
  };
  const rows = (data || []).map((item, index) =>
    React.createElement(
      React.Fragment,
      { key: keyExtractor ? String(keyExtractor(item, index)) : `row-${index}` },
      renderItem({ item, index, separators: {} }),
    ),
  );
  return React.createElement(
    mockRN.View,
    rest,
    [toElement(ListHeaderComponent, 'header'), ...rows, toElement(ListFooterComponent, 'footer')].filter(Boolean),
  );
};

const mockPalette = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  surface: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  textHint: '#999999',
  primary: '#2196F3',
  primaryLight: '#E3F2FD',
  border: '#DDDDDD',
  error: '#DC2626',
  errorLight: '#FEE2E2',
  onPrimary: '#FFFFFF',
  success: '#16A34A',
  warning: '#D97706',
  disabled: '#CBD5E1',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: { colors: mockPalette },
    colors: mockPalette,
    dimensions: {
      FONT_SIZE: { XSMALL: 10, SMALL: 12, MEDIUM: 16, LARGE: 18, XLARGE: 22 },
      LINE_HEIGHT: { MEDIUM: 24 },
      SPACING: { XSMALL: 2, SMALL: 4, MEDIUM: 8, LARGE: 16 },
      BORDER_RADIUS: { SMALL: 4, MEDIUM: 8 },
    },
    isDarkMode: false,
  }),
}));

// NA-HOME-04：记录 HomeScreen 注册的 focus 监听器，模拟「从其他页面返回首页」。
let mockFocusListeners = [];

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
  getParent: jest.fn(() => undefined),
  addListener: jest.fn((event, listener) => {
    if (event === 'focus' && typeof listener === 'function') {
      mockFocusListeners.push(listener);
    }
    return jest.fn();
  }),
};

// dispatch 必须是稳定引用：HomeScreen 的 loadNotes/初始化 effect 以它为依赖，
// 每次渲染返回新函数会导致加载 effect 无限重跑（测试表现为挂起）。
const mockDispatch = jest.fn((action) => {
  const result = Promise.resolve(action);
  result.unwrap = () => Promise.resolve(action && action.payload !== undefined ? action.payload : action);
  return result;
});

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector({ notes: { isLoading: false } }),
}));

const mockNotes = [
  {
    _id: 'note-text-1',
    title: '文本笔记',
    type: 'text',
    noteType: 'text',
    content: '正文',
    is_synced: true,
    tags: ['工作'],
    created_at: new Date(),
    updated_at: new Date('2026-12-09T00:00:00Z'),
  },
  {
    _id: 'note-summary-1',
    title: '有摘要的笔记',
    type: 'text',
    noteType: 'text',
    previewText: '这是摘要内容',
    hasContent: true,
    is_synced: false,
    tags: ['生活'],
    created_at: new Date(2026, 10, 1, 10, 0),
    updated_at: new Date(2026, 11, 9, 13, 5),
  },
];

// NA-UX-11：单条用例需要「真正空列表」来观察首屏骨架，其余用例仍用 mockNotes。
let mockAllNotes = mockNotes;

jest.mock('../../../redux/slices/notesSlice', () => ({
  setNotes: (payload) => ({ type: 'notes/setNotes', payload }),
  addNote: (payload) => ({ type: 'notes/addNote', payload }),
  deleteNote: (payload) => ({ type: 'notes/deleteNote', payload }),
  updateNote: (payload) => ({ type: 'notes/updateNote', payload }),
  selectAllNotes: () => mockAllNotes,
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockRealmStore = new Map();
const mockRealmService = {
  createObjectId: jest.fn(() => 'generated-id'),
  findOne: jest.fn(async () => null),
  getRealm: jest.fn(async () => ({
    objects: jest.fn(() => ({
      filtered: jest.fn((query, key) =>
        mockRealmStore.has(key) ? [mockRealmStore.get(key)] : [],
      ),
      sorted: jest.fn(() => []),
    })),
    objectForPrimaryKey: jest.fn(() => null),
    write: jest.fn((fn) => fn()),
    create: jest.fn((schema, object) => {
      mockRealmStore.set(object.key, object);
      return object;
    }),
  })),
  isReady: jest.fn(() => true),
  getCurrentUser: jest.fn(() => 'user-1'),
};
jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
  realmService: mockRealmService,
}));

const mockNetworkService = {
  checkConnection: jest.fn(async () => false),
  isConnected: jest.fn(async () => false),
  isOnline: jest.fn(() => false),
  addNetworkListener: jest.fn(() => jest.fn()),
  removeNetworkListener: jest.fn(),
};
jest.mock('../../../services/network/networkService', () => ({
  __esModule: true,
  default: mockNetworkService,
  networkService: mockNetworkService,
}));

// NA-EXT-08：卡片评论数。默认返回空，单条用例按需打开联网并给计数。
const mockGetCommentCounts = jest.fn(async () => ({}));
jest.mock('../../../services/api/noteCommentApi', () => ({
  __esModule: true,
  default: {getCommentCounts: (...args) => mockGetCommentCounts(...args)},
  resolveNoteId: jest.fn(id => String(id)),
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    getAllNotes: jest.fn(async () => ({ success: true, data: [] })),
    getAllNotesSummaries: jest.fn(async () => ({ success: true, data: [] })),
    getById: jest.fn(async () => null),
    updateNote: jest.fn(async () => ({ success: true })),
    deleteNote: jest.fn(async () => ({ success: true })),
  },
}));

jest.mock('../../../services/fileHistoryService', () => ({
  __esModule: true,
  default: {
    getHistory: jest.fn(() => []),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    recordFileOpen: jest.fn(),
  },
}));

jest.mock('../../../services/notes/backfillNotePreviewMetadata', () => ({
  backfillNotePreviewMetadata: jest.fn(async () => ({ updated: 0 })),
  withPreviewSelfHealFlag: (promise) => promise,
  createPreviewSelfHealController: () => ({
    handleUntagged: jest.fn(async () => ({ updated: 0 })),
    reload: jest.fn(),
  }),
}));

// NA-HOME-05：首页轻量 summary 分页数据源，默认空（既有用例仍走回退路径）。
const mockGetSummariesPage = jest.fn(async () => []);

jest.mock('../../../services/offline/getNotes', () => {
  const actual = jest.requireActual('../../../services/offline/getNotes');
  return {
    ...actual,
    // 打开笔记前的「最近访问」写入不是本用例目标，替身避免它依赖完整 Realm。
    markNoteOpenedAt: jest.fn(async () => false),
    // 分页用例按 skip 控制返回页；未设置时返回空数组，等价于既有行为。
    getNoteSummariesFromOfflineStorage: (...args) => mockGetSummariesPage(...args),
  };
});

jest.mock('../../../services/notes/noteTemplateService', () => ({
  createNoteFromTemplate: jest.fn(async () => ({ success: false })),
}));
jest.mock('../../../services/notes/textImportService', () => ({
  createNoteFromTextFile: jest.fn(async () => null),
}));
jest.mock('../../../services/notes/textNoteService', () => ({
  createBlankTextNote: jest.fn(async () => ({ id: 'new-note' })),
}));

// NA-DATA-11：系统打印面板由原生模块负责，这里只断言首页按 id 取正文后调用服务。
const mockPrintNote = jest.fn(async () => '打印任务');
jest.mock('../../../services/print/notePrintService', () => {
  const actual = jest.requireActual('../../../services/print/notePrintService');
  return {
    ...actual,
    printNote: (...args) => mockPrintNote(...args),
  };
});

jest.mock('../../../components/common/ToastHelper', () => ({
  showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() },
}));
const { showToast: mockShowToast } = require('../../../components/common/ToastHelper');

// NA-DATA-08：批量导出只验证首页接线与参数，ZIP 细节由服务套件覆盖。
const mockExportNotesAsZip = jest.fn(async () => ({
  path: '/docs/exports/笔记导出-1条.md.zip',
  count: 1,
  failed: [],
}));
jest.mock('../../../services/export/noteBatchExportService', () => ({
  __esModule: true,
  exportNotesAsZip: (...args) => mockExportNotesAsZip(...args),
}));
jest.mock('react-native-share', () => ({
  __esModule: true,
  default: {open: jest.fn(async () => ({success: true}))},
}));

// NA-UX-14：触觉反馈在测试里只断言调用，不真正振动。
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

const mockStubComponent = (name) => {
  const Stub = (props) => React.createElement(mockRN.View, { testID: `stub.${name}`, ...props });
  Stub.displayName = name;
  return Stub;
};
jest.mock('../../../components/common/RenameDialog', () => mockStubComponent('RenameDialog'));
jest.mock('../../../components/common/ProcessingProgressModal', () => mockStubComponent('ProcessingProgressModal'));
jest.mock('../../../components/common/CreateContentModal', () => mockStubComponent('CreateContentModal'));
jest.mock('../../../components/common/CardTypeModal', () => mockStubComponent('CardTypeModal'));
jest.mock('../../../components/canvas/CanvasStyleModal', () => mockStubComponent('CanvasStyleModal'));
jest.mock('../../../components/note/NoteStyleModal', () => mockStubComponent('NoteStyleModal'));
jest.mock('../../../components/common/TemplatePickerModal', () => mockStubComponent('TemplatePickerModal'));
jest.mock('../../../components/note/NoteActionsSheet', () => mockStubComponent('NoteActionsSheet'));
jest.mock('../../../components/note/NoteOrganizationModal', () => mockStubComponent('NoteOrganizationModal'));
jest.mock('../../../components/common/OfflineBanner', () => mockStubComponent('OfflineBanner'));
jest.mock('../../../components/search/UnifiedSearchBar', () => mockStubComponent('UnifiedSearchBar'));
jest.mock('../../../components/home/SortControl', () => mockStubComponent('SortControl'));
jest.mock('../../../components/home/HomeStatsBar', () => mockStubComponent('HomeStatsBar'));
jest.mock('../../../components/home/TagFilterModal', () => mockStubComponent('TagFilterModal'));
jest.mock('../../../components/home/SmartViewModal', () => mockStubComponent('SmartViewModal'));
jest.mock('../../../components/home/BatchTagModal', () => mockStubComponent('BatchTagModal'));
jest.mock('../../../components/home/BatchCategoryModal', () => mockStubComponent('BatchCategoryModal'));
jest.mock('../../../components/SyncIndicator', () => mockStubComponent('SyncIndicator'));

const HomeScreen = require('../HomeScreen').default;

const renderHome = async () => {
  const utils = render(<HomeScreen navigation={mockNavigation} route={{ params: {} }} />);
  await waitFor(() => utils.getByTestId('state.home.state.ready'));
  await waitFor(() => utils.getByTestId('state.home.loading.visibility.hidden'));
  // 初始化后的收尾 setState（笔记排序/历史缓存）可能还有一次提交，
  // 等一拍再取卡片，避免拿到被替换的旧实例。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return utils;
};

describe('首页卡片点击行为', () => {
  beforeEach(() => {
    mockNavigation.navigate.mockClear();
    mockFocusListeners = [];
    lastFlatListProps = null;
    mockAllNotes = mockNotes;
    mockGetSummariesPage.mockReset();
    mockGetSummariesPage.mockImplementation(async () => []);
    haptics.lightFeedback.mockClear();
    haptics.warningFeedback.mockClear();
    mockNetworkService.isOnline.mockReturnValue(false);
    mockGetCommentCounts.mockReset();
    mockGetCommentCounts.mockResolvedValue({});
    mockExportNotesAsZip.mockClear();
    mockShowToast.success.mockClear();
    mockShowToast.info.mockClear();
    mockPrintNote.mockClear();
    mockRealmStore.clear();
  });

  test('批量导出把选中笔记打包为 ZIP 并提示结果（NA-DATA-08）', async () => {
    const alertSpy = jest
      .spyOn(mockRN.Alert, 'alert')
      .mockImplementation(() => {});
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(
        getByTestId('state.noteItem.selected.true.note-text-1'),
      ).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.home.batchExport'));

    expect(alertSpy).toHaveBeenCalledWith(
      '批量导出',
      '已选 1 条笔记',
      expect.any(Array),
    );
    const formatButtons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1][2];
    await act(async () => {
      await formatButtons[0].onPress();
    });

    expect(mockExportNotesAsZip).toHaveBeenCalledWith(
      [expect.objectContaining({_id: 'note-text-1'})],
      expect.objectContaining({
        format: 'md',
        resolveContent: expect.any(Function),
      }),
    );
    expect(mockShowToast.success).toHaveBeenCalledWith('已导出 1 条笔记');
    alertSpy.mockRestore();
  });

  test('已同步笔记显示评论数徽标（NA-EXT-08）', async () => {
    mockNetworkService.isOnline.mockReturnValue(true);
    mockGetCommentCounts.mockResolvedValue({'note-text-1': 2});

    const { getByTestId, getByText } = await renderHome();

    await waitFor(() => {
      expect(getByTestId('state.noteItem.comments.note-text-1')).toBeTruthy();
    });
    expect(getByText('2')).toBeTruthy();
    // 未同步笔记不参与批量计数请求。
    expect(mockGetCommentCounts).toHaveBeenCalledWith(['note-text-1']);
  });

  test('长列表由 FlatList 自身滚动，不再被 ScrollView 关闭虚拟化', async () => {
    await renderHome();

    expect(lastFlatListProps).toBeTruthy();
    expect(lastFlatListProps.testID).toBe('notes.list');
    // 旧缺陷：FlatList 嵌在 ScrollView 内且 scrollEnabled={false}，长列表一次性渲染。
    expect(lastFlatListProps.scrollEnabled).not.toBe(false);
    expect(typeof lastFlatListProps.onScroll).toBe('function');
  });

  test('网格列数随窗口宽度解析，不再固定竖 3/横 4（NA-HOME-21）', async () => {
    await renderHome();
    // Jest 的 Dimensions mock 为 375 宽 => 2 列。
    expect(resolveGridColumns(375)).toBe(2);
    expect(lastFlatListProps.numColumns).toBe(resolveGridColumns(375));
  });

  test('首屏取满一页后，点击「加载更多」按游标追加下一页（NA-HOME-05）', async () => {
    const makeSummary = (index) => ({
      _id: `page-note-${index}`,
      title: `分页笔记 ${index}`,
      previewText: `摘要 ${index}`,
      hasContent: true,
      updated_at: new Date('2026-12-09T00:00:00Z'),
    });
    const firstPage = Array.from({ length: 50 }, (_, index) => makeSummary(index));
    const secondPage = [makeSummary(50)];
    mockGetSummariesPage.mockImplementation(async ({ skip = 0 } = {}) =>
      (skip === 0 ? firstPage : secondPage));

    const { getByTestId } = await renderHome();

    expect(mockGetSummariesPage).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, limit: 50 }),
    );
    // 首屏恰好取满 LIST_PAGE_SIZE，底部出现「加载更多」
    await waitFor(() => getByTestId('action.home.loadMore'));

    const loadMore = getByTestId('action.home.loadMore');
    expect(loadMore.props.accessibilityRole).toBe('button');
    expect(loadMore.props.accessibilityLabel).toBe('加载更多笔记');

    fireEvent.press(getByTestId('action.home.loadMore'));

    await waitFor(() => {
      expect(mockGetSummariesPage).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 50, limit: 50 }),
      );
    });
  });

  test('下拉刷新复用同一条加载路径并刷新列表（NA-HOME-04）', async () => {
    await renderHome();

    expect(lastFlatListProps.refreshControl).toBeTruthy();
    expect(lastFlatListProps.refreshControl.props.refreshing).toBe(false);
    expect(typeof lastFlatListProps.refreshControl.props.onRefresh).toBe('function');

    mockDispatch.mockClear();
    await act(async () => {
      await lastFlatListProps.refreshControl.props.onRefresh();
    });

    await waitFor(() => {
      expect(mockDispatch).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'notes/setNotes' }),
      );
    });
  });

  test('从其他页面返回首页、超过节流间隔后自动刷新（NA-HOME-04）', async () => {
    await renderHome();
    expect(mockFocusListeners.length).toBeGreaterThan(0);

    const futureNow = Date.now() + 2000;
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(futureNow);
    try {
      mockDispatch.mockClear();
      await act(async () => {
        mockFocusListeners.forEach((listener) => listener());
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(mockDispatch).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'notes/setNotes' }),
        );
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  test('首个 focus 紧跟初始化加载完成时不重复加载（NA-HOME-04 节流）', async () => {
    await renderHome();

    mockDispatch.mockClear();
    await act(async () => {
      mockFocusListeners.forEach((listener) => listener());
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  test('点击文本笔记卡片进入 NoteEditor，而不是走文件分支', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));

    await waitFor(() => {
      expect(mockNavigation.navigate).toHaveBeenCalledWith(
        'NoteEditor',
        expect.objectContaining({ noteId: 'note-text-1', title: '文本笔记' }),
      );
    });
  });

  test('选择模式下点击卡片只切换选择，不打开笔记', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));

    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));

    await waitFor(() => {
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy();
    });
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    // NA-HOME-18：选择态同步给读屏
    expect(
      getByTestId('noteItem.touchable.note-text-1').props.accessibilityState,
    ).toEqual(expect.objectContaining({ selected: true }));
  });

  test('卡片内图标按钮具备可读标签与按钮角色（NA-HOME-18）', async () => {
    const { getByTestId } = await renderHome();

    const card = getByTestId('noteItem.touchable.note-text-1');
    expect(card.props.accessibilityRole).toBe('button');
    expect(card.props.accessibilityLabel).toBe('笔记：文本笔记');
    expect(card.props.accessibilityHint).toBe('长按打开笔记操作面板');

    const rename = getByTestId('noteItem.action.rename.note-text-1');
    expect(rename.props.accessibilityRole).toBe('button');
    expect(rename.props.accessibilityLabel).toBe('重命名笔记：文本笔记');

    const exportButton = getByTestId('noteItem.action.export.note-text-1');
    expect(exportButton.props.accessibilityRole).toBe('button');
    expect(exportButton.props.accessibilityLabel).toBe('导出或分享笔记：文本笔记');

    const deleteButton = getByTestId('noteItem.action.delete.note-text-1');
    expect(deleteButton.props.accessibilityRole).toBe('button');
    expect(deleteButton.props.accessibilityLabel).toBe('删除笔记：文本笔记');

    expect(getByTestId('entry.home.category').props.accessibilityLabel).toBe(
      '分类管理',
    );
    expect(getByTestId('action.home.voiceSearch').props.accessibilityRole).toBe(
      'button',
    );

    const createButton = getByTestId('action.home.create');
    expect(createButton.props.accessibilityRole).toBe('button');
    expect(createButton.props.accessibilityLabel).toBe('新建笔记');
    expect(createButton.props.accessibilityHint).toBe('打开新建内容选项');
    expect(createButton.props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: false }),
    );
  });

  test('批量收藏成功触发轻触反馈（NA-UX-14）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.home.batchFavorite'));
    await waitFor(() => expect(haptics.lightFeedback).toHaveBeenCalled());
  });

  test('批量置顶逐条写入 is_pinned 并退出选择模式（NA-ORG-13）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy(),
    );

    const pinButton = getByTestId('action.home.batchPin');
    expect(pinButton.props.accessibilityRole).toBe('button');
    expect(pinButton.props.accessibilityLabel).toBe('批量置顶');

    fireEvent.press(pinButton);

    await waitFor(() => {
      expect(mockDispatch).toHaveBeenCalledWith({
        type: 'notes/updateNote',
        payload: { id: 'note-text-1', noteData: { is_pinned: true } },
      });
    });
    await waitFor(() =>
      expect(getByTestId('state.home.selectionMode.false')).toBeTruthy(),
    );
  });

  test('批量移动分类逐条写入 category_id 并退出选择模式（NA-ORG-13）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.home.batchCategory'));
    expect(getByTestId('stub.BatchCategoryModal').props.visible).toBe(true);

    mockDispatch.mockClear();
    await act(async () => {
      await getByTestId('stub.BatchCategoryModal').props.onConfirm({
        categoryId: 'cat-work',
        categoryName: '工作',
      });
    });

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'notes/updateNote',
      payload: {
        id: 'note-text-1',
        noteData: { category_id: 'cat-work' },
      },
    });
    await waitFor(() =>
      expect(getByTestId('state.home.selectionMode.false')).toBeTruthy(),
    );
  });

  test('批量移出分类写入 category_id: null（NA-ORG-13）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.home.batchCategory'));
    mockDispatch.mockClear();
    await act(async () => {
      await getByTestId('stub.BatchCategoryModal').props.onConfirm({
        categoryId: null,
        categoryName: '',
      });
    });

    expect(mockDispatch).toHaveBeenCalledWith({
      type: 'notes/updateNote',
      payload: {
        id: 'note-text-1',
        noteData: { category_id: null },
      },
    });
    await waitFor(() =>
      expect(getByTestId('state.home.selectionMode.false')).toBeTruthy(),
    );
  });

  test('确认删除后触发警告触觉（NA-UX-14）', async () => {
    const { getByTestId } = await renderHome();
    mockRN.Alert.alert.mockClear();

    fireEvent.press(getByTestId('noteItem.action.delete.note-text-1'), {
      stopPropagation: jest.fn(),
    });
    const alertCall = mockRN.Alert.alert.mock.calls[0];
    expect(alertCall && alertCall[0]).toBe('确认删除');
    const destructive = (alertCall[2] || []).find(
      button => button.style === 'destructive',
    );
    expect(destructive).toBeTruthy();

    await act(async () => {
      await destructive.onPress();
    });
    expect(haptics.warningFeedback).toHaveBeenCalledTimes(1);
  });

  test('AI 助手与知识图谱入口在有笔记时常驻可达（NA-HOME-16）', async () => {
    const { getByTestId } = await renderHome();

    expect(getByTestId('entry.home.tools')).toBeTruthy();
    // NA-HOME-23：统计条与工具行一起常驻，refreshToken 跟随已加载笔记数。
    expect(getByTestId('stub.HomeStatsBar')).toBeTruthy();
    fireEvent.press(getByTestId('entry.home.ai'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('AIAssistant', undefined);

    // guardQuickNavigate 有 300ms 防重入窗口，等它释放后再点第二个入口。
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 350));
    });
    fireEvent.press(getByTestId('entry.home.knowledgeGraph'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith(
      'KnowledgeGraph',
      undefined,
    );

    // NA-CANVAS-09：画布库与 AI/知识图谱同排常驻，独立于笔记列表。
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 350));
    });
    fireEvent.press(getByTestId('entry.home.canvasLibrary'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith(
      'CanvasLibrary',
      undefined,
    );
  });

  test('选择模式隐藏搜索/回收站/语音与工具入口，全选限定已加载（NA-HOME-13）', async () => {
    const { getByTestId, queryByTestId, getByText } = await renderHome();

    // NA-SYNC-19：同步状态在普通模式常驻，选择模式下与其它头部入口一起隐藏。
    expect(getByTestId('stub.SyncIndicator')).toBeTruthy();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));

    expect(queryByTestId('entry.home.search')).toBeNull();
    expect(queryByTestId('entry.home.trash')).toBeNull();
    expect(queryByTestId('action.home.voiceSearch')).toBeNull();
    expect(queryByTestId('stub.SyncIndicator')).toBeNull();
    expect(queryByTestId('entry.home.tools')).toBeNull();
    expect(queryByTestId('stub.HomeStatsBar')).toBeNull();
    // 全选只覆盖已加载列表，文案不再暗示「全部笔记」。
    expect(getByText('全选已加载')).toBeTruthy();
  });

  test('未同步视图只显示未同步笔记（NA-HOME-11）', async () => {
    const { getByTestId, queryByTestId } = await renderHome();

    fireEvent.press(getByTestId('filter.home.unsynced'));

    await waitFor(() =>
      expect(getByTestId('noteItem.touchable.note-summary-1')).toBeTruthy(),
    );
    expect(queryByTestId('noteItem.touchable.note-text-1')).toBeNull();
  });

  test('标签筛选与视图组合生效，并可清除（NA-HOME-11）', async () => {
    const { getByTestId, queryByTestId } = await renderHome();

    expect(getByTestId('stub.TagFilterModal').props.visible).toBe(false);
    fireEvent.press(getByTestId('filter.home.tag'));
    await waitFor(() =>
      expect(getByTestId('stub.TagFilterModal').props.visible).toBe(true),
    );

    await act(async () => {
      getByTestId('stub.TagFilterModal').props.onSelect('工作');
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(getByTestId('filter.home.tag').props.accessibilityLabel).toBe(
        '标签筛选 工作',
      ),
    );
    expect(getByTestId('noteItem.touchable.note-text-1')).toBeTruthy();
    expect(queryByTestId('noteItem.touchable.note-summary-1')).toBeNull();

    fireEvent.press(getByTestId('filter.home.tag.clear'));
    await waitFor(() =>
      expect(getByTestId('noteItem.touchable.note-summary-1')).toBeTruthy(),
    );
  });

  test('智能视图「本周新建」与主视图组合生效，并可清除（NA-ORG-12）', async () => {
    const { getByTestId, queryByTestId } = await renderHome();

    expect(getByTestId('stub.SmartViewModal').props.visible).toBe(false);
    fireEvent.press(getByTestId('filter.home.smartView'));
    await waitFor(() =>
      expect(getByTestId('stub.SmartViewModal').props.visible).toBe(true),
    );

    await act(async () => {
      getByTestId('stub.SmartViewModal').props.onSelect('week');
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(getByTestId('filter.home.smartView').props.accessibilityLabel).toBe(
        '智能视图 本周新建',
      ),
    );
    // note-text-1 本周创建；note-summary-1 是上月创建，被智能视图裁剪。
    expect(getByTestId('noteItem.touchable.note-text-1')).toBeTruthy();
    expect(queryByTestId('noteItem.touchable.note-summary-1')).toBeNull();

    fireEvent.press(getByTestId('filter.home.smartView.clear'));
    await waitFor(() =>
      expect(getByTestId('noteItem.touchable.note-summary-1')).toBeTruthy(),
    );
  });

  test('批量标签把所选标签追加到选中笔记（NA-HOME-19）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    fireEvent.press(getByTestId('action.home.batchTag'));

    expect(getByTestId('stub.BatchTagModal').props.visible).toBe(true);

    mockDispatch.mockClear();
    await act(async () => {
      await getByTestId('stub.BatchTagModal').props.onConfirm({
        tagNames: ['重要'],
        mode: 'add',
      });
    });

    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'notes/updateNote',
        payload: expect.objectContaining({
          id: 'note-text-1',
          noteData: { tags: ['工作', '重要'] },
        }),
      }),
    );
    await waitFor(() => getByTestId('action.home.batchMode'));
  });

  test('全选视图跨页选中全部匹配笔记（NA-HOME-13）', async () => {
    const fullView = [
      ...mockNotes,
      { _id: 'note-extra-1', title: '第二页笔记', is_synced: true },
    ];
    mockGetSummariesPage.mockImplementation(async options =>
      (options && options.skip === undefined ? fullView : []));
    const { getByTestId, getByText } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    await act(async () => {
      fireEvent.press(getByTestId('action.home.selectAllView'));
    });

    await waitFor(() =>
      expect(getByTestId('state.home.selectedCount.3')).toBeTruthy(),
    );
    expect(getByText('长按可连选')).toBeTruthy();
  });

  test('选择模式下长按卡片从锚点连选到目标（NA-HOME-13）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent.press(getByTestId('action.home.batchMode'));
    await waitFor(() => getByTestId('action.home.exitSelection'));
    fireEvent.press(getByTestId('noteItem.touchable.note-text-1'));
    await waitFor(() =>
      expect(getByTestId('state.noteItem.selected.true.note-text-1')).toBeTruthy(),
    );

    fireEvent(getByTestId('noteItem.touchable.note-summary-1'), 'longPress');

    await waitFor(() =>
      expect(getByTestId('state.home.selectedCount.2')).toBeTruthy(),
    );
  });

  test('卡片渲染摘要、24 小时时间与未同步徽标（NA-HOME-09/17/22）', async () => {
    const { getByTestId, getByText, queryByTestId } = await renderHome();

    // NA-HOME-09：previewText 真正渲染到卡片，而不是定义了不用。
    expect(getByText('这是摘要内容')).toBeTruthy();
    expect(getByTestId('noteItem.snippet.note-summary-1')).toBeTruthy();

    // NA-HOME-17：中文界面统一 24 小时制，不再出现 AM/PM。
    expect(getByText('2026/12/9 13:05')).toBeTruthy();

    // NA-HOME-22：只有 is_synced === false 的卡片显示「未同步」徽标。
    expect(getByTestId('state.noteItem.sync.pending.note-summary-1')).toBeTruthy();
    expect(queryByTestId('state.noteItem.sync.pending.note-text-1')).toBeNull();
  });

  test('文本笔记长按可打印并先取回正文（NA-DATA-11）', async () => {
    const { getByTestId } = await renderHome();

    fireEvent(getByTestId('noteItem.touchable.note-text-1'), 'longPress');
    await waitFor(() =>
      expect(getByTestId('stub.NoteActionsSheet').props.visible).toBe(true),
    );

    const sheet = getByTestId('stub.NoteActionsSheet');
    expect(typeof sheet.props.onPrint).toBe('function');

    await act(async () => {
      sheet.props.onClose();
      await sheet.props.onPrint(sheet.props.note);
    });

    expect(mockPrintNote).toHaveBeenCalledTimes(1);
    const [printedNote, content] = mockPrintNote.mock.calls[0];
    expect(printedNote._id || printedNote.id).toBe('note-text-1');
    expect(content).toBe('正文');
  });

  test('手动排序下移写入本机顺序并立即生效（NA-ORG-12）', async () => {
    const { getByTestId } = await renderHome();

    await act(async () => {
      await getByTestId('stub.SortControl').props.onSortChange('manual');
    });
    await waitFor(() =>
      expect(getByTestId('stub.NoteActionsSheet').props.showManualOrder).toBe(
        true,
      ),
    );

    const initialOrder = lastFlatListProps.data.map(
      note => note._id || note.id,
    );
    expect(initialOrder.length).toBeGreaterThan(1);
    const [firstId, secondId] = initialOrder;

    fireEvent(getByTestId(`noteItem.touchable.${firstId}`), 'longPress');
    await waitFor(() =>
      expect(getByTestId('stub.NoteActionsSheet').props.visible).toBe(true),
    );

    const sheet = getByTestId('stub.NoteActionsSheet');
    expect(sheet.props.note._id || sheet.props.note.id).toBe(firstId);
    expect(sheet.props.canMoveUp).toBe(false);
    expect(sheet.props.canMoveDown).toBe(true);

    await act(async () => {
      sheet.props.onClose();
      await sheet.props.onMoveDown(sheet.props.note);
    });

    await waitFor(() => {
      const reordered = lastFlatListProps.data.map(note => note._id || note.id);
      expect(reordered[0]).toBe(secondId);
      expect(reordered[1]).toBe(firstId);
    });

    const stored = mockRealmStore.get('note_manual_order');
    expect(stored).toBeTruthy();
    const persisted = JSON.parse(stored.value);
    expect(persisted.indexOf(secondId)).toBeLessThan(
      persisted.indexOf(firstId),
    );
    expect(stored.created_at).toBeInstanceOf(Date);
  });

  test('首屏无数据加载显示列表骨架，而不是欢迎空态叠加全屏转圈（NA-UX-11）', async () => {
    mockAllNotes = [];
    // 前一条手动排序用例把偏好写进了 AsyncStorage；这里回到默认「最近访问」，
    // 让首屏走可下推 summary 分页路径（受本用例的挂起替身控制）。
    await require('@react-native-async-storage/async-storage').removeItem(
      'home_sort_preference',
    );
    let resolvePage;
    mockGetSummariesPage.mockImplementation(
      () =>
        new Promise(resolve => {
          resolvePage = resolve;
        }),
    );

    const utils = render(
      <HomeScreen navigation={mockNavigation} route={{ params: {} }} />,
    );

    await waitFor(() =>
      expect(
        utils.getByTestId('state.home.listSkeleton.visibility.visible'),
      ).toBeTruthy(),
    );
    expect(utils.getByTestId('skeleton.home')).toBeTruthy();
    // 骨架期间不再出现「欢迎使用零屿笔记」空态，也不叠加遮罩转圈。
    expect(utils.queryByText('欢迎使用零屿笔记')).toBeNull();
    expect(utils.queryByTestId('state.home.loading.visibility.visible')).toBeTruthy();

    await act(async () => {
      resolvePage([]);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(utils.getByTestId('state.home.state.empty')).toBeTruthy(),
    );
    expect(utils.queryByTestId('skeleton.home')).toBeNull();
    expect(utils.getByText('欢迎使用零屿笔记')).toBeTruthy();
  });

  test('加密笔记与待解锁笔记显示对应徽标，普通笔记不显示', async () => {
    mockAllNotes = [
      {
        _id: 'note-encrypted-1',
        title: '加密笔记',
        type: 'text',
        noteType: 'text',
        is_encrypted: true,
        isEncryptionLocked: false,
        is_synced: true,
        tags: [],
        created_at: new Date(),
        updated_at: new Date('2026-12-18T00:00:00Z'),
      },
      {
        _id: 'note-locked-1',
        title: '加密笔记',
        type: 'text',
        noteType: 'text',
        is_encrypted: true,
        isEncryptionLocked: true,
        is_synced: true,
        tags: [],
        created_at: new Date(),
        updated_at: new Date('2026-12-18T00:00:00Z'),
      },
      {
        _id: 'note-plain-1',
        title: '普通笔记',
        type: 'text',
        noteType: 'text',
        is_synced: true,
        tags: [],
        created_at: new Date(),
        updated_at: new Date('2026-12-18T00:00:00Z'),
      },
    ];
    const { getByTestId, getByText, queryByTestId } = await renderHome();
    expect(getByTestId('state.noteItem.encrypted.note-encrypted-1')).toBeTruthy();
    expect(getByTestId('state.noteItem.encrypted.note-locked-1')).toBeTruthy();
    expect(getByText('加密')).toBeTruthy();
    expect(getByText('待解锁')).toBeTruthy();
    expect(queryByTestId('state.noteItem.encrypted.note-plain-1')).toBeNull();
  });
});
