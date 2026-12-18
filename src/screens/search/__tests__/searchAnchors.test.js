/**
 * 搜索链路锚点回归测试（GAP-MOBILE-001 / ACC-SEARCH-001）
 *
 * 目的：为 uiautomator 自动化取证提供稳定 testID 锚点回归，
 * 覆盖「搜索页面」(SearchScreen)、「搜索结果页面」(SearchResultsScreen)、
 * 「统一搜索栏」(UnifiedSearchBar)、「多模态搜索弹层」(MultiModalSearch)、
 * 「搜索历史」(SearchHistory)、「搜索建议」(SearchSuggestions)、
 * 「搜索结果组件」(SearchResults) 与「搜索过滤」(SearchFilters)。
 *
 * 约定：
 * - 断言只依赖锚点命名，不依赖中文文案，避免文案调整导致用例失效。
 * - 仅在测试内补齐 jestSetup 整体 mock 掉的 react-native 宿主组件
 *   （KeyboardAvoidingView / BackHandler / Keyboard / PermissionsAndroid / Alert
 *   以及可遍历 renderItem 的 FlatList），不触碰任何业务逻辑。
 * - 重依赖（音频、图片选择、AsyncStorage、Redux store）做最小 mock，
 *   它们不承载本次登记的锚点，mock 只为隔离被测锚点。
 */

const React = require('react');
const {
  render,
  fireEvent,
  waitFor,
  act,
} = require('@testing-library/react-native');

// ---------------------------------------------------------------------------
// react-native 宿主组件补桩：全局 jestSetup 已把 react-native 整体替换为字符串组件，
// 这里仅补齐被测页面用到、但全局桩缺失的宿主组件与可遍历列表实现。
// ---------------------------------------------------------------------------
const mockRN = require('react-native');

mockRN.KeyboardAvoidingView = 'KeyboardAvoidingView';
mockRN.Keyboard = { dismiss: jest.fn() };
mockRN.BackHandler = {
  addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  removeEventListener: jest.fn(),
};
mockRN.Alert = { alert: jest.fn() };
mockRN.PermissionsAndroid = {
  PERMISSIONS: { CAMERA: 'android.permission.CAMERA' },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'granted'),
};

// 让 FlatList 真正遍历 renderItem / ListEmptyComponent，以便断言列表项与空态锚点。
mockRN.FlatList = ({
  data = [],
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  ListHeaderComponent,
  ListFooterComponent,
  refreshControl,
  ...rest
}) => {
  const toElement = (candidate, key) => {
    if (!candidate) {
      return null;
    }
    if (React.isValidElement(candidate)) {
      return React.cloneElement(candidate, { key });
    }
    return React.createElement(candidate, { key });
  };

  const rows = (data || []).map((item, index) => {
    const key = keyExtractor ? String(keyExtractor(item, index)) : `row-${index}`;
    return React.createElement(
      React.Fragment,
      { key },
      renderItem({ item, index, separators: {} }),
    );
  });

  const emptyRow = rows.length === 0
    ? toElement(ListEmptyComponent, 'empty')
    : null;

  // 下拉刷新在真实 RefreshControl 里不可点；把 onRefresh 暴露成可点击锚点，
  // 供「空查询刷新」等行为用例触发（不改变业务组件）。
  const refreshAction = refreshControl?.props?.onRefresh
    ? React.createElement(mockRN.TouchableOpacity, {
        key: 'refresh',
        testID: 'action.searchResults.refresh',
        onPress: refreshControl.props.onRefresh,
      })
    : null;

  return React.createElement(
    mockRN.View,
    rest,
    [
      toElement(ListHeaderComponent, 'header'),
      refreshAction,
      ...rows,
      emptyRow,
      toElement(ListFooterComponent, 'footer'),
    ].filter(Boolean),
  );
};

// ---------------------------------------------------------------------------
// 最小依赖 mock
// ---------------------------------------------------------------------------
const mockTheme = {
  colors: {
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

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  push: jest.fn(),
  setOptions: jest.fn(),
};

// 与真实 Redux dispatch 一致：同步返回 action，thunk mock 自带 unwrap。
const mockDispatch = jest.fn(action => action);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => mockUseTheme(),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
}));

jest.mock('react-native-paper', () => ({
  Portal: ({ children }) => children,
}));

jest.mock('../../../navigation/navigationRef', () => ({
  getCurrentRouteName: () => 'SearchAnchorTest',
  navigationRef: { isReady: () => false },
}));

jest.mock('../../../utils/hooks/useOrientation', () => ({
  __esModule: true,
  default: () => ({ isPortrait: true, isLandscape: false, orientation: 'portrait' }),
}));

jest.mock('../../../native/debugLog', () => ({
  __esModule: true,
  default: jest.fn(),
  reportDebugLogBridgeState: jest.fn(),
}));

jest.mock('../../../services/audio/nativeAudioService', () => ({
  __esModule: true,
  default: {
    addListener: jest.fn(() => ({ remove: jest.fn() })),
    removeListener: jest.fn(),
    destroy: jest.fn(),
    startSpeechToText: jest.fn(async () => ({})),
    stopSpeechToText: jest.fn(async () => ({})),
    playRecording: jest.fn(async () => ({})),
    stopPlaying: jest.fn(async () => ({})),
  },
}));

jest.mock('../../../services/networkErrorService', () => ({
  __esModule: true,
  default: { showNetworkError: jest.fn() },
}));

// 空查询刷新会给出非阻塞提示；这里只断言提示内容，不拉起 Redux store/Toast 计时器。
jest.mock('../../../components/common/ToastHelper', () => ({
  __esModule: true,
  showToast: {
    success: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}));

const mockAsyncHistory = [
  { query: '历史关键词一', mode: 'text', timestamp: '2026-01-01T00:00:00.000Z' },
  { query: '历史关键词二', mode: 'voice', timestamp: '2026-01-02T00:00:00.000Z' },
];

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => JSON.stringify(mockAsyncHistory)),
    setItem: jest.fn(async () => null),
    removeItem: jest.fn(async () => null),
  },
}));

// NA-SEARCH-09：搜索历史改为 Realm StorageItem 持久化，
// 弹层与结果页共用 searchHistoryStore；锚点测试只关心历史是否被渲染。
jest.mock('../../../services/search/searchHistoryStore', () => ({
  __esModule: true,
  loadSearchHistory: jest.fn(async () => mockAsyncHistory),
  saveSearchHistory: jest.fn(async () => mockAsyncHistory),
  clearSearchHistoryStore: jest.fn(async () => {}),
}));

// NA-SEARCH-13：保存搜索同样走本地持久化；测试用内存数组模拟。
const mockSavedSearches = [];
jest.mock('../../../services/search/savedSearchesStore', () => ({
  isSavedSearch: (searches, query, mode = 'text') => {
    const target = String(query || '').trim();
    if (!target) {
      return false;
    }
    return (Array.isArray(searches) ? searches : []).some(
      item => item.query === target && (item.mode || 'text') === mode,
    );
  },
  loadSavedSearches: jest.fn(async () => [...mockSavedSearches]),
  saveSavedSearch: jest.fn(async (scope, search) => {
    const entry = {
      query: search.query,
      mode: search.mode || 'text',
      scope,
      filters: search.filters || {},
      createdAt: '2026-12-09T00:00:00.000Z',
    };
    const index = mockSavedSearches.findIndex(
      item => item.query === entry.query && item.mode === entry.mode,
    );
    if (index >= 0) {
      mockSavedSearches.splice(index, 1);
    }
    mockSavedSearches.unshift(entry);
    return [...mockSavedSearches];
  }),
  removeSavedSearch: jest.fn(async (scope, target) => {
    const query = typeof target === 'string' ? target : target?.query;
    const mode = typeof target === 'string' ? null : target?.mode;
    for (let index = mockSavedSearches.length - 1; index >= 0; index -= 1) {
      const item = mockSavedSearches[index];
      if (item.query === query && (!mode || item.mode === mode)) {
        mockSavedSearches.splice(index, 1);
      }
    }
    return [...mockSavedSearches];
  }),
}));

// NA-SEARCH-15：长按操作复用 notesSlice 的 updateNote/deleteNote thunk。
// updateNote 只需返回带 meta 的 action；deleteNote 的调用方会 unwrap。
jest.mock('../../../redux/slices/notesSlice', () => ({
  updateNote: jest.fn(payload => ({
    type: 'notes/updateNote',
    payload,
    meta: { requestStatus: 'fulfilled' },
  })),
  deleteNote: jest.fn(id => ({
    type: 'notes/deleteNote',
    payload: id,
    unwrap: () => Promise.resolve(id),
  })),
}));

jest.mock('../../../components/common/Typography', () => {
  const ReactMock = require('react');
  const RN = require('react-native');
  const Text = (props) => ReactMock.createElement(RN.Text, props, props.children);
  return { Text, Heading: Text, default: Text };
});

jest.mock('../../../components/common', () => {
  const ReactMock = require('react');
  const RN = require('react-native');
  const Card = (props) => ReactMock.createElement(RN.View, props, props.children);
  // ScreenState 的 testID 由组件内部按 scope/status 生成，mock 需保持同一约定，
  // 否则空态/错误态锚点会在测试中消失。
  const ScreenState = (props) =>
    ReactMock.createElement(
      RN.View,
      {
        testID: `state.${props.scope}.${props.status}`,
        title: props.title,
      },
      props.onRetry
        ? ReactMock.createElement(RN.View, {
            testID: `action.${props.scope}.retry`,
            onPress: props.onRetry,
          })
        : null,
    );
  const resolveStateMessage = (error, fallback = '请稍后重试') =>
    typeof error === 'string' ? error : error?.message || fallback;
  return {
    Card,
    Button: Card,
    Skeleton: Card,
    EmptyState: Card,
    ScreenState,
    resolveStateMessage,
  };
});

jest.mock('../../../components/common/AdvancedMarkdownPreview', () => {
  const ReactMock = require('react');
  const RN = require('react-native');
  return (props) => ReactMock.createElement(RN.View, props);
});

const mockLocalSearch = Object.assign(
  jest.fn((payload) => ({
    type: 'search/localSearch/fulfilled',
    payload: { results: [{ id: 'note-1', type: 'note', title: '示例笔记' }], hasResults: true, ...payload },
  })),
  { fulfilled: { match: (action) => action && action.type === 'search/localSearch/fulfilled' } },
);

let mockReduxState = {
  search: {
    results: [{ id: 'note-1', type: 'note', title: '示例笔记' }],
    isLoading: false,
    error: null,
    history: [...mockAsyncHistory],
    suggestions: [],
    isFetchingSuggestions: false,
    suggestionsError: null,
    mode: 'text',
  },
};

const resetReduxState = () => {
  mockReduxState = {
    search: {
      results: [{ id: 'note-1', type: 'note', title: '示例笔记' }],
      isLoading: false,
      error: null,
      history: [...mockAsyncHistory],
      suggestions: [],
      isFetchingSuggestions: false,
      suggestionsError: null,
      mode: 'text',
    },
  };
};

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector) => selector(mockReduxState),
}));

// WS-U：「最近访问」记录 —— 只把 markNoteOpenedAt 换成 spy，其余实现保持真实，
// 避免影响同文件其它用例（它们不依赖这个函数）。
jest.mock('../../../services/offline/getNotes', () => {
  const actual = jest.requireActual('../../../services/offline/getNotes');
  return { ...actual, markNoteOpenedAt: jest.fn(() => Promise.resolve(true)) };
});

// 搜索结果点击现在会先按本地 Note 判定真实类型；锚点测试不需要真实 Realm。
jest.mock('../../../services/database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => null),
  },
}));

jest.mock('../../../services/api/tagApi', () => ({
  __esModule: true,
  default: {
    getTags: jest.fn(async () => ([
      { id: '1', name: '学习' },
      { id: '2', name: '工作' },
    ])),
  },
}));

jest.mock('../../../redux/slices/searchSlice', () => ({
  localSearch: mockLocalSearch,
  search: jest.fn(payload => ({
    type: 'search/search',
    payload,
    unwrap: () =>
      Promise.resolve({
        results: [{ id: 'remote-1', type: 'note', title: '远程结果' }],
      }),
  })),
  setSearchMode: jest.fn((mode) => ({ type: 'search/setSearchMode', payload: mode })),
  clearSearchResults: jest.fn(() => ({ type: 'search/clearSearchResults' })),
  addToSearchHistory: jest.fn((payload) => ({ type: 'search/addToSearchHistory', payload })),
  fetchSearchHistory: jest.fn((payload) => ({ type: 'search/fetchSearchHistory', payload })),
  clearSearchHistoryAsync: jest.fn(() => ({ type: 'search/clearSearchHistoryAsync' })),
  fetchSearchSuggestions: jest.fn((payload) => ({ type: 'search/fetchSearchSuggestions', payload })),
  clearSuggestions: jest.fn(() => ({ type: 'search/clearSuggestions' })),
  selectSearchResults: (state) => state.search.results,
  selectIsLoading: (state) => state.search.isLoading,
  selectError: (state) => state.search.error,
  selectSearchHistory: (state) => state.search.history,
  selectSuggestions: (state) => state.search.suggestions,
  selectIsFetchingSuggestions: (state) => state.search.isFetchingSuggestions,
  selectSuggestionsError: (state) => state.search.suggestionsError,
  selectSearchMode: (state) => state.search.mode,
}));

// 被测组件（require 必须晚于上面的 mock 变量初始化）
const SearchScreen = require('../SearchScreen').default;
const SearchResultsScreen = require('../SearchResultsScreen').default;
const UnifiedSearchBar = require('../../../components/search/UnifiedSearchBar').default;
const MultiModalSearch = require('../../../components/search/MultiModalSearch').default;
const SearchHistory = require('../../../components/search/SearchHistory').default;
const SearchSuggestions = require('../../../components/search/SearchSuggestions').default;
const SearchResults = require('../../../components/search/SearchResults').default;
const SearchFilters = require('../../../components/search/SearchFilters').default;
const tagApi = require('../../../services/api/tagApi').default;

const searchSlice = require('../../../redux/slices/searchSlice');

beforeEach(() => {
  jest.clearAllMocks();
  mockSavedSearches.length = 0;
  resetReduxState();
});

describe('SearchScreen 锚点', () => {
  const mount = (params = {}) => render(
    React.createElement(SearchScreen, { navigation: mockNavigation, route: { params } }),
  );

  it('提供页面根锚点与搜索状态锚点', () => {
    const { getByTestId } = mount();

    expect(getByTestId('screen.search')).toBeTruthy();
    expect(getByTestId('state.search.performed.false')).toBeTruthy();
    expect(getByTestId('state.search.history.visibility.visible')).toBeTruthy();
    expect(getByTestId('state.search.results.count.1')).toBeTruthy();
    expect(getByTestId('state.search.loading.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.search.error.visibility.hidden')).toBeTruthy();
  });

  it('带初始关键词进入时历史隐藏（行为不变）', () => {
    const { getByTestId, queryByTestId } = mount({ query: '笔记' });

    expect(getByTestId('state.search.history.visibility.hidden')).toBeTruthy();
    expect(queryByTestId('panel.search.history')).toBeNull();
  });

  it('帮助按钮与帮助弹窗锚点可命中，点击后弹窗状态切换', () => {
    const { getByTestId } = mount();

    expect(getByTestId('state.search.helpModal.visibility.hidden')).toBeTruthy();
    expect(getByTestId('action.search.openHelp')).toBeTruthy();
    expect(getByTestId('modal.search.help')).toBeTruthy();

    fireEvent.press(getByTestId('action.search.openHelp'));

    expect(getByTestId('state.search.helpModal.visibility.visible')).toBeTruthy();

    fireEvent.press(getByTestId('action.search.help.close'));

    expect(getByTestId('state.search.helpModal.visibility.hidden')).toBeTruthy();
  });

  it('历史面板锚点由 SearchHistory 组件承载', () => {
    const { getByTestId } = mount();

    expect(getByTestId('panel.search.history')).toBeTruthy();
    expect(getByTestId('action.search.history.clear')).toBeTruthy();
    expect(getByTestId('item.searchHistory.0')).toBeTruthy();
  });
});

describe('SearchResultsScreen 锚点', () => {
  const results = [
    // 离线搜索结果带本地 `_id`；在线结果只有 `object_id`（索引 id 在 `id`）。
    { _id: 'note-1', id: 'note-1', type: 'note', title: '示例笔记' },
    { id: 'tag-2', type: 'tag', title: '示例标签' },
  ];

  const mount = (params = {}) => render(
    React.createElement(SearchResultsScreen, { navigation: mockNavigation, route: { params } }),
  );

  it('提供页面根锚点、返回锚点与结果列表锚点', () => {
    const { getByTestId } = mount({ results, query: '示例' });

    expect(getByTestId('screen.searchResults')).toBeTruthy();
    expect(getByTestId('action.searchResults.back')).toBeTruthy();
    expect(getByTestId('list.searchResults.results')).toBeTruthy();
    expect(getByTestId('item.searchResult.note-1')).toBeTruthy();
    expect(getByTestId('item.searchResult.tag-2')).toBeTruthy();
    expect(getByTestId('panel.searchResults.stats')).toBeTruthy();
  });

  it('结果项与头部开关提供无障碍语义（NA-UX-16）', () => {
    const { getByTestId } = mount({ results, query: '示例' });

    const resultItem = getByTestId('item.searchResult.note-1');
    expect(resultItem.props.accessibilityRole).toBe('button');
    expect(resultItem.props.accessibilityLabel).toBe('笔记：示例笔记');
    expect(resultItem.props.accessibilityHint).toBe('双击打开，长按查看更多操作');

    const savedToggle = getByTestId('action.searchResults.toggleSaved');
    expect(savedToggle.props.accessibilityRole).toBe('button');
    expect(savedToggle.props.accessibilityLabel).toBe('保存搜索');
    expect(savedToggle.props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false }),
    );

    const historyToggle = getByTestId('action.searchResults.toggleHistory');
    expect(historyToggle.props.accessibilityLabel).toBe('搜索历史');
    expect(historyToggle.props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: false }),
    );

    const filterToggle = getByTestId('action.searchResults.toggleFilters');
    expect(filterToggle.props.accessibilityLabel).toBe('搜索筛选');
    expect(filterToggle.props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: false }),
    );

    fireEvent.press(getByTestId('action.searchResults.toggleHistory'));
    expect(
      getByTestId('action.searchResults.toggleHistory').props.accessibilityState,
    ).toEqual(expect.objectContaining({ expanded: true }));
  });

  it('提供页面状态与结果计数锚点', () => {
    const { getByTestId } = mount({ results, query: '示例' });

    expect(getByTestId('state.searchResults.state.ready')).toBeTruthy();
    expect(getByTestId('state.searchResults.results.count.2')).toBeTruthy();
    expect(getByTestId('state.searchResults.results.total.2')).toBeTruthy();
    expect(getByTestId('state.searchResults.history.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.searchResults.filters.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.searchResults.filters.modified.false')).toBeTruthy();
  });

  it('无结果时提供空态锚点', () => {
    const { getByTestId } = mount({ results: [], query: '不存在的关键词' });

    expect(getByTestId('state.searchResults.state.empty')).toBeTruthy();
    expect(getByTestId('state.searchResults.empty')).toBeTruthy();
    expect(getByTestId('state.searchResults.results.count.0')).toBeTruthy();
  });

  it('打开结果时记录最近访问（WS-U）：笔记类写 last_opened_at，tag 不写', async () => {
    const getNotesModule = require('../../../services/offline/getNotes');
    const { getByTestId } = mount({ results, query: '示例' });

    fireEvent.press(getByTestId('item.searchResult.note-1'));
    // 点击处理要先解析本地 Realm 笔记，记录访问与跳转都是异步完成的。
    await waitFor(() =>
      expect(getNotesModule.markNoteOpenedAt).toHaveBeenCalledWith('note-1'),
    );
    await waitFor(() => expect(mockNavigation.navigate).toHaveBeenCalled());

    fireEvent.press(getByTestId('item.searchResult.tag-2'));
    await waitFor(() => expect(mockNavigation.navigate).toHaveBeenCalledTimes(2));
    expect(getNotesModule.markNoteOpenedAt).not.toHaveBeenCalledWith('tag-2');
    expect(getNotesModule.markNoteOpenedAt).toHaveBeenCalledTimes(1);
  });

  it('历史与过滤开关提供操作锚点，点击后可见性状态切换', () => {
    const { getByTestId } = mount({ results, query: '示例' });

    expect(getByTestId('action.searchResults.toggleHistory')).toBeTruthy();
    expect(getByTestId('action.searchResults.toggleFilters')).toBeTruthy();

    fireEvent.press(getByTestId('action.searchResults.toggleHistory'));
    expect(getByTestId('state.searchResults.history.visibility.visible')).toBeTruthy();
    expect(getByTestId('panel.search.history')).toBeTruthy();

    fireEvent.press(getByTestId('action.searchResults.toggleFilters'));
    expect(getByTestId('state.searchResults.filters.visibility.visible')).toBeTruthy();
    expect(getByTestId('panel.search.filters')).toBeTruthy();
  });

  it('本地/离线搜索结果暴露标记并显示「本地搜索」（NA-SEARCH-06）', () => {
    const { getByTestId, getByText } = mount({
      results,
      query: '示例',
      isOfflineSearch: true,
    });

    expect(getByTestId('state.searchResults.offline.true')).toBeTruthy();
    expect(getByText(/本地搜索/)).toBeTruthy();
  });

  it('结果类型标签按真实笔记类型显示（NA-SEARCH-17）', () => {
    const typedResults = [
      { _id: 'note-paged', id: 'note-paged', type: 'paged_note', title: '手写页' },
      { _id: 'note-pdf', id: 'note-pdf', type: 'note', note_type: 'pdf', title: '资料' },
    ];
    const { getByText } = mount({ results: typedResults, query: '示例' });

    expect(getByText('分页手写')).toBeTruthy();
    expect(getByText('PDF')).toBeTruthy();
  });

  it('结果片段围绕命中词展示并高亮（NA-SEARCH-04）', () => {
    const highlighted = [
      {
        _id: 'note-hl',
        id: 'note-hl',
        type: 'note',
        title: '周会纪要',
        content: '很长的正文，不应被直接截断展示',
        matchDetails: {
          matches: [{ context: '讨论发布计划与排期', highlight: '计划' }],
        },
      },
    ];
    const { getByTestId, getByText } = mount({
      results: highlighted,
      query: '计划',
    });

    expect(getByTestId('text.searchResult.excerpt.note-hl')).toBeTruthy();
    expect(getByText('计划')).toBeTruthy();
  });

  it('空查询下拉刷新给出提示而不是静默返回（NA-SEARCH-03）', async () => {
    const { showToast } = require('../../../components/common/ToastHelper');
    const { getByTestId } = mount({ results: [], query: '' });

    await act(async () => {
      fireEvent.press(getByTestId('action.searchResults.refresh'));
    });

    expect(showToast.info).toHaveBeenCalledWith('请输入关键词后再刷新');
  });

  it('恢复已保存搜索，点击后带筛选重跑（NA-SEARCH-13）', async () => {
    mockSavedSearches.push({
      query: '已存',
      mode: 'text',
      scope: 'home',
      filters: {
        contentType: 'note',
        tags: [],
        dateFrom: null,
        dateTo: null,
        sortBy: 'relevance',
      },
    });
    const { getByTestId } = mount({ results, query: '示例' });

    await waitFor(() =>
      expect(getByTestId('state.searchResults.saved.count.1')).toBeTruthy(),
    );
    expect(getByTestId('item.searchResult.saved.0')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByTestId('item.searchResult.saved.0'));
    });

    expect(searchSlice.search).toHaveBeenCalledWith({
      query: '已存',
      mode: 'text',
    });
  });

  it('保存当前搜索并落盘当前筛选条件（NA-SEARCH-13）', async () => {
    const savedStore = require('../../../services/search/savedSearchesStore');
    const { getByTestId } = mount({ results, query: '示例' });

    await act(async () => {
      fireEvent.press(getByTestId('action.searchResults.toggleSaved'));
    });

    await waitFor(() => expect(savedStore.saveSavedSearch).toHaveBeenCalled());
    expect(savedStore.saveSavedSearch.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        query: '示例',
        mode: 'text',
        filters: expect.objectContaining({ contentType: 'all' }),
      }),
    );
    await waitFor(() =>
      expect(
        getByTestId('state.searchResults.saved.current.true'),
      ).toBeTruthy(),
    );
    expect(getByTestId('item.searchResult.saved.0')).toBeTruthy();
  });

  it('空关键词不保存，只给出提示（NA-SEARCH-13）', async () => {
    const { getByTestId } = mount({ results: [], query: '' });
    const { showToast } = require('../../../components/common/ToastHelper');

    await act(async () => {
      fireEvent.press(getByTestId('action.searchResults.toggleSaved'));
    });

    expect(showToast.info).toHaveBeenCalledWith('请先输入关键词');
  });

  it('结果按 20 条增量渲染，加载更多补齐（NA-SEARCH-14）', () => {
    const many = Array.from({ length: 25 }, (_, index) => ({
      _id: `note-${index}`,
      id: `note-${index}`,
      type: 'note',
      title: `笔记${index}`,
    }));
    const { getByTestId, queryByTestId } = mount({
      results: many,
      query: '笔记',
    });

    expect(getByTestId('state.searchResults.pagination.visible.20')).toBeTruthy();
    expect(getByTestId('state.searchResults.pagination.hasMore.true')).toBeTruthy();
    expect(queryByTestId('item.searchResult.note-24')).toBeNull();

    fireEvent.press(getByTestId('action.searchResults.loadMore'));

    expect(getByTestId('state.searchResults.pagination.visible.25')).toBeTruthy();
    expect(getByTestId('state.searchResults.pagination.hasMore.false')).toBeTruthy();
    expect(getByTestId('item.searchResult.note-24')).toBeTruthy();
  });

  it('按创建日期筛选结果，缺日期/区间外结果被排除（NA-SEARCH-05）', async () => {
    const dated = [
      {
        _id: 'old',
        id: 'old',
        type: 'note',
        title: '旧笔记',
        created_at: new Date('2026-01-05T10:00:00.000Z'),
      },
      {
        _id: 'new',
        id: 'new',
        type: 'note',
        title: '新笔记',
        created_at: new Date('2026-01-20T10:00:00.000Z'),
      },
      { _id: 'undated', id: 'undated', type: 'note', title: '无日期' },
    ];
    const { getByTestId, queryByTestId } = mount({
      results: dated,
      query: '笔记',
    });

    fireEvent.press(getByTestId('action.searchResults.toggleFilters'));
    fireEvent.press(getByTestId('filter.search.filters.dateFrom'));
    await act(async () => {
      fireEvent(
        getByTestId('picker.search.filters.dateFrom'),
        'onChange',
        {},
        new Date('2026-01-10T00:00:00.000Z'),
      );
    });
    fireEvent.press(getByTestId('action.search.filters.apply'));

    await waitFor(() =>
      expect(getByTestId('state.searchResults.results.count.1')).toBeTruthy(),
    );
    expect(getByTestId('item.searchResult.new')).toBeTruthy();
    expect(queryByTestId('item.searchResult.old')).toBeNull();
    expect(queryByTestId('item.searchResult.undated')).toBeNull();
  });

  it('长按本地笔记结果打开操作面板并收藏（NA-SEARCH-15）', async () => {
    const realmService = require('../../../services/database/realmService').default;
    const notesSlice = require('../../../redux/slices/notesSlice');
    const { showToast } = require('../../../components/common/ToastHelper');
    const localNote = {
      _id: 'note-1',
      id: 'note-1',
      title: '示例笔记',
      is_favorite: false,
      is_archived: false,
    };
    realmService.getRealm.mockResolvedValueOnce({
      objectForPrimaryKey: () => localNote,
    });
    const { getByTestId, getByText } = mount({ results, query: '示例' });

    fireEvent(getByTestId('item.searchResult.note-1'), 'longPress');

    await waitFor(() =>
      expect(
        getByTestId('state.searchResults.actions.visibility.visible'),
      ).toBeTruthy(),
    );
    expect(getByTestId('state.searchResults.action.noteId.note-1')).toBeTruthy();
    expect(getByText('收藏')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByTestId('action.noteActions.favorite'));
    });

    await waitFor(() =>
      expect(notesSlice.updateNote).toHaveBeenCalledWith({
        id: 'note-1',
        noteData: { is_favorite: true },
      }),
    );
    expect(showToast.success).toHaveBeenCalledWith('已收藏笔记');
  });

  it('长按删除需二次确认，确认后调用 deleteNote 并移除结果（NA-SEARCH-15）', async () => {
    const realmService = require('../../../services/database/realmService').default;
    const notesSlice = require('../../../redux/slices/notesSlice');
    const localNote = {
      _id: 'note-1',
      id: 'note-1',
      title: '示例笔记',
      is_favorite: false,
      is_archived: false,
    };
    realmService.getRealm.mockResolvedValueOnce({
      objectForPrimaryKey: () => localNote,
    });
    const { getByTestId, queryByTestId } = mount({ results, query: '示例' });

    fireEvent(getByTestId('item.searchResult.note-1'), 'longPress');
    await waitFor(() =>
      expect(getByTestId('action.noteActions.delete')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(getByTestId('action.noteActions.delete'));
    });

    expect(mockRN.Alert.alert).toHaveBeenCalled();
    const buttons = mockRN.Alert.alert.mock.calls.at(-1)[2];

    await act(async () => {
      await buttons[1].onPress();
    });

    expect(notesSlice.deleteNote).toHaveBeenCalledWith('note-1');
    expect(queryByTestId('item.searchResult.note-1')).toBeNull();
  });

  it('未同步到本机的笔记长按只提示，不打开空操作面板（NA-SEARCH-15）', async () => {
    const { showToast } = require('../../../components/common/ToastHelper');
    const { getByTestId } = mount({ results, query: '示例' });

    fireEvent(getByTestId('item.searchResult.note-1'), 'longPress');

    await waitFor(() =>
      expect(showToast.info).toHaveBeenCalledWith(
        '该笔记尚未同步到本机，请先同步后再操作',
      ),
    );
    expect(
      getByTestId('state.searchResults.actions.visibility.hidden'),
    ).toBeTruthy();
  });

  it('返回锚点仍然只触发 navigation.goBack（行为不变）', () => {
    const { getByTestId } = mount({ results, query: '示例' });

    fireEvent.press(getByTestId('action.searchResults.back'));

    expect(mockNavigation.goBack).toHaveBeenCalled();
  });
});

describe('UnifiedSearchBar 锚点', () => {
  it('提供搜索栏入口锚点与作用域状态锚点', () => {
    const { getByTestId } = render(
      React.createElement(UnifiedSearchBar, { searchScope: 'home', onSearch: jest.fn() }),
    );

    expect(getByTestId('action.search.bar.open')).toBeTruthy();
    expect(getByTestId('state.search.bar.scope.home')).toBeTruthy();
    expect(getByTestId('state.search.bar.modal.visibility.hidden')).toBeTruthy();
  });

  it('不同作用域暴露可预测的 scope 锚点', () => {
    const { getByTestId } = render(
      React.createElement(UnifiedSearchBar, { searchScope: 'community', onSearch: jest.fn() }),
    );

    expect(getByTestId('state.search.bar.scope.community')).toBeTruthy();
  });

  it('点击搜索栏后展开多模态搜索弹层（行为不变）', () => {
    const { getByTestId } = render(
      React.createElement(UnifiedSearchBar, { searchScope: 'home', onSearch: jest.fn() }),
    );

    fireEvent.press(getByTestId('action.search.bar.open'));

    expect(getByTestId('state.search.bar.modal.visibility.visible')).toBeTruthy();
    expect(getByTestId('screen.search.modal')).toBeTruthy();
  });
});

describe('MultiModalSearch 锚点', () => {
  const mount = (props = {}) => render(
    React.createElement(MultiModalSearch, {
      navigation: mockNavigation,
      onSearch: jest.fn(),
      onCancel: jest.fn(),
      searchScope: 'home',
      initialQuery: '',
      ...props,
    }),
  );

  it('文本模式提供弹层根锚点、输入锚点与提交锚点', () => {
    const { getByTestId } = mount();

    expect(getByTestId('screen.search.modal')).toBeTruthy();
    expect(getByTestId('action.search.modal.back')).toBeTruthy();
    expect(getByTestId('input.search.modal.query')).toBeTruthy();
    expect(getByTestId('action.search.modal.submit')).toBeTruthy();
    expect(getByTestId('filter.search.modal.mode.text')).toBeTruthy();
    expect(getByTestId('filter.search.modal.mode.voice')).toBeTruthy();
    expect(getByTestId('filter.search.modal.mode.image')).toBeTruthy();
  });

  it('提供弹层状态锚点（作用域/模式/查询/历史/错误）', () => {
    const { getByTestId } = mount({ searchScope: 'category' });

    expect(getByTestId('state.search.modal.scope.category')).toBeTruthy();
    expect(getByTestId('state.search.modal.mode.text')).toBeTruthy();
    expect(getByTestId('state.search.modal.query.empty.true')).toBeTruthy();
    expect(getByTestId('state.search.modal.error.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.search.modal.loading.visibility.hidden')).toBeTruthy();
    expect(getByTestId('state.search.modal.image.selected.false')).toBeTruthy();
    expect(getByTestId('state.search.modal.voice.listening.false')).toBeTruthy();
  });

  it('空查询提交仍走原有错误分支，并暴露错误态锚点', () => {
    const onSearch = jest.fn();
    const { getByTestId } = mount({ onSearch });

    fireEvent.press(getByTestId('action.search.modal.submit'));

    expect(getByTestId('state.search.modal.error.visibility.visible')).toBeTruthy();
    expect(getByTestId('state.search.modal.error')).toBeTruthy();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('输入关键词后提交仍然按原有回调签名回调（行为不变）', async () => {
    const onSearch = jest.fn();
    const { getByTestId } = mount({ onSearch });

    fireEvent.changeText(getByTestId('input.search.modal.query'), '锚点');

    expect(getByTestId('state.search.modal.query.empty.false')).toBeTruthy();
    // NA-SEARCH-18：输入过程中不得自动提交/跳转，只有显式提交才回调。
    expect(onSearch).not.toHaveBeenCalled();
    expect(mockNavigation.navigate).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(getByTestId('action.search.modal.submit'));
    });

    await waitFor(() => {
      expect(onSearch).toHaveBeenCalled();
    });

    expect(onSearch.mock.calls[0][1]).toBe('锚点');
    expect(searchSlice.addToSearchHistory).toHaveBeenCalled();
  });

  it('语音模式提供录制/播放/提交锚点', async () => {
    mockReduxState.search.mode = 'voice';
    const { getByTestId, unmount } = mount();

    expect(getByTestId('state.search.modal.mode.voice')).toBeTruthy();
    expect(getByTestId('panel.search.modal.voiceSearch')).toBeTruthy();
    expect(getByTestId('action.search.modal.voice.toggle')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByTestId('action.search.modal.voice.toggle'));
    });

    await waitFor(() => {
      expect(getByTestId('state.search.modal.voice.listening.true')).toBeTruthy();
    });

    // 关闭录音计时器，保持测试环境干净
    await act(async () => {
      fireEvent.press(getByTestId('action.search.modal.voice.toggle'));
    });

    unmount();
  });

  it('图片模式提供拍照/相册/清除/提交锚点', () => {
    mockReduxState.search.mode = 'image';
    const { getByTestId } = mount();

    expect(getByTestId('state.search.modal.mode.image')).toBeTruthy();
    expect(getByTestId('panel.search.modal.imageSearch')).toBeTruthy();
    expect(getByTestId('panel.search.modal.imageSource')).toBeTruthy();
    expect(getByTestId('action.search.modal.image.camera')).toBeTruthy();
    expect(getByTestId('action.search.modal.image.gallery')).toBeTruthy();
  });

  it('历史与建议面板提供锚点，快速历史项带可预测下标', async () => {
    const { getByTestId } = mount();

    await waitFor(() => {
      expect(getByTestId('item.searchHistory.quick.0')).toBeTruthy();
    });

    expect(getByTestId('item.searchHistory.quick.1')).toBeTruthy();
    expect(getByTestId('panel.search.modal.quickHistory')).toBeTruthy();
    expect(getByTestId('panel.search.modal.history')).toBeTruthy();
    expect(getByTestId('state.search.modal.history.count.2')).toBeTruthy();
  });
});

describe('SearchHistory 锚点', () => {
  it('有历史时提供面板根、清除操作与历史项锚点', () => {
    const { getByTestId } = render(
      React.createElement(SearchHistory, { onHistoryItemPress: jest.fn(), visible: true }),
    );

    expect(getByTestId('panel.search.history')).toBeTruthy();
    expect(getByTestId('list.searchHistory')).toBeTruthy();
    expect(getByTestId('action.search.history.clear')).toBeTruthy();
    expect(getByTestId('item.searchHistory.0')).toBeTruthy();
    expect(getByTestId('item.searchHistory.1')).toBeTruthy();
  });

  it('历史项与清除按钮提供无障碍语义（NA-UX-16）', () => {
    const { getByTestId } = render(
      React.createElement(SearchHistory, { onHistoryItemPress: jest.fn(), visible: true }),
    );

    const historyItem = getByTestId('item.searchHistory.0');
    expect(historyItem.props.accessibilityRole).toBe('button');
    expect(historyItem.props.accessibilityLabel).toMatch(/^搜索历史：/);
    expect(historyItem.props.accessibilityHint).toBe('双击重新搜索该关键词');

    const clearButton = getByTestId('action.search.history.clear');
    expect(clearButton.props.accessibilityRole).toBe('button');
    expect(clearButton.props.accessibilityLabel).toBe('清除搜索历史');
  });

  it('点击历史项仍然回调原始对象（行为不变）', () => {
    const onHistoryItemPress = jest.fn();
    const { getByTestId } = render(
      React.createElement(SearchHistory, { onHistoryItemPress, visible: true }),
    );

    fireEvent.press(getByTestId('item.searchHistory.1'));

    expect(onHistoryItemPress).toHaveBeenCalledWith(mockAsyncHistory[1]);
  });

  it('点击清除仍然弹确认框（行为不变）', () => {
    const { getByTestId } = render(
      React.createElement(SearchHistory, { onHistoryItemPress: jest.fn(), visible: true }),
    );

    fireEvent.press(getByTestId('action.search.history.clear'));

    expect(mockRN.Alert.alert).toHaveBeenCalled();
  });

  it('无历史时提供空态锚点', () => {
    mockReduxState.search.history = [];
    const { getByTestId } = render(
      React.createElement(SearchHistory, { onHistoryItemPress: jest.fn(), visible: true }),
    );

    expect(getByTestId('state.search.history.empty')).toBeTruthy();
  });
});

describe('SearchSuggestions 锚点', () => {
  it('有建议时提供面板与建议项锚点', () => {
    mockReduxState.search.suggestions = [{ text: '建议一' }, { text: '建议二' }];

    const { getByTestId } = render(
      React.createElement(SearchSuggestions, {
        query: '锚点',
        onSuggestionPress: jest.fn(),
        visible: true,
      }),
    );

    expect(getByTestId('panel.search.suggestions')).toBeTruthy();
    expect(getByTestId('list.searchSuggestions')).toBeTruthy();
    expect(getByTestId('item.searchSuggestion.0')).toBeTruthy();
    expect(getByTestId('item.searchSuggestion.1')).toBeTruthy();
  });

  it('加载与错误状态提供状态锚点', () => {
    mockReduxState.search.isFetchingSuggestions = true;

    const loading = render(
      React.createElement(SearchSuggestions, { query: '锚点', visible: true }),
    );

    expect(loading.getByTestId('state.search.suggestions.loading')).toBeTruthy();
    loading.unmount();

    mockReduxState.search.isFetchingSuggestions = false;
    mockReduxState.search.suggestionsError = '建议加载失败';

    const failed = render(
      React.createElement(SearchSuggestions, { query: '锚点', visible: true }),
    );

    expect(failed.getByTestId('state.search.suggestions.error')).toBeTruthy();
  });
});

describe('SearchResults 组件锚点', () => {
  const results = [
    { id: 'note-1', type: 'note', title: '示例笔记' },
    { id: 'user-1', type: 'user', nickname: '示例用户' },
  ];

  it('提供面板根锚点、类型筛选锚点与结果项锚点', () => {
    const { getByTestId } = render(
      React.createElement(SearchResults, {
        results,
        isLoading: false,
        error: null,
        onResultPress: jest.fn(),
        navigation: mockNavigation,
      }),
    );

    expect(getByTestId('panel.search.results')).toBeTruthy();
    expect(getByTestId('list.search.results')).toBeTruthy();
    expect(getByTestId('panel.search.results.filters')).toBeTruthy();
    expect(getByTestId('filter.search.results.all')).toBeTruthy();
    expect(getByTestId('filter.search.results.note')).toBeTruthy();
    expect(getByTestId('filter.search.results.user')).toBeTruthy();
    expect(getByTestId('item.searchResult.note.note-1')).toBeTruthy();
    expect(getByTestId('item.searchResult.user.user-1')).toBeTruthy();
    expect(getByTestId('state.search.results.count.2')).toBeTruthy();
    expect(getByTestId('state.search.results.filter.all')).toBeTruthy();
  });

  it('筛选按钮与结果项提供无障碍语义（NA-UX-16）', () => {
    const { getByTestId } = render(
      React.createElement(SearchResults, {
        results,
        isLoading: false,
        error: null,
        onResultPress: jest.fn(),
        navigation: mockNavigation,
      }),
    );

    const allFilter = getByTestId('filter.search.results.all');
    expect(allFilter.props.accessibilityRole).toBe('button');
    expect(allFilter.props.accessibilityLabel).toBe('筛选全部结果');
    expect(allFilter.props.accessibilityState).toEqual({ selected: true });

    const noteFilter = getByTestId('filter.search.results.note');
    expect(noteFilter.props.accessibilityLabel).toBe('筛选笔记结果');
    expect(noteFilter.props.accessibilityState).toEqual({ selected: false });

    fireEvent.press(noteFilter);
    expect(
      getByTestId('filter.search.results.note').props.accessibilityState,
    ).toEqual({ selected: true });

    const resultItem = getByTestId('item.searchResult.note.note-1');
    expect(resultItem.props.accessibilityRole).toBe('button');
    expect(resultItem.props.accessibilityLabel).toBe('笔记：示例笔记');
    expect(resultItem.props.accessibilityHint).toBe('双击打开搜索结果');
  });

  it('类型筛选仍然只影响展示过滤（行为不变）', () => {
    const { getByTestId, queryByTestId } = render(
      React.createElement(SearchResults, {
        results,
        isLoading: false,
        error: null,
        onResultPress: jest.fn(),
        navigation: mockNavigation,
      }),
    );

    fireEvent.press(getByTestId('filter.search.results.note'));

    expect(getByTestId('state.search.results.filter.note')).toBeTruthy();
    expect(getByTestId('state.search.results.count.1')).toBeTruthy();
    expect(queryByTestId('item.searchResult.user.user-1')).toBeNull();
  });

  it('加载、错误与空态提供状态锚点', () => {
    const loading = render(
      React.createElement(SearchResults, { results: [], isLoading: true, error: null }),
    );
    expect(loading.getByTestId('state.search.results.loading')).toBeTruthy();
    loading.unmount();

    const failed = render(
      React.createElement(SearchResults, { results: [], isLoading: false, error: '搜索失败' }),
    );
    expect(failed.getByTestId('state.search.results.error')).toBeTruthy();
    failed.unmount();

    const empty = render(
      React.createElement(SearchResults, { results: [], isLoading: false, error: null }),
    );
    expect(empty.getByTestId('state.search.results.empty')).toBeTruthy();
  });

  it('错误态提供重试锚点并回调 onRetry', () => {
    const onRetry = jest.fn();
    const { getByTestId } = render(
      React.createElement(SearchResults, {
        results: [],
        isLoading: false,
        error: '搜索失败',
        onRetry,
      }),
    );

    fireEvent.press(getByTestId('action.search.results.retry'));

    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('SearchFilters 锚点', () => {
  it('提供面板根锚点与各筛选项锚点', () => {
    const { getByTestId } = render(
      React.createElement(SearchFilters, { onApplyFilters: jest.fn(), initialFilters: {} }),
    );

    expect(getByTestId('panel.search.filters')).toBeTruthy();
    expect(getByTestId('filter.search.filters.contentType')).toBeTruthy();
    expect(getByTestId('filter.search.filters.tags')).toBeTruthy();
    expect(getByTestId('filter.search.filters.dateFrom')).toBeTruthy();
    expect(getByTestId('filter.search.filters.dateTo')).toBeTruthy();
    expect(getByTestId('filter.search.filters.sortBy')).toBeTruthy();
    expect(getByTestId('action.search.filters.reset')).toBeTruthy();
    expect(getByTestId('action.search.filters.apply')).toBeTruthy();
    expect(getByTestId('state.search.filters.contentType.all')).toBeTruthy();
    expect(getByTestId('state.search.filters.sortBy.relevance')).toBeTruthy();
  });

  it('筛选项提供中文标签、按钮角色与选中状态（NA-UX-16）', () => {
    const { getByTestId } = render(
      React.createElement(SearchFilters, { onApplyFilters: jest.fn(), initialFilters: {} }),
    );

    const typeChip = getByTestId('filter.search.filters.contentType');
    expect(typeChip.props.accessibilityRole).toBe('button');
    expect(typeChip.props.accessibilityLabel).toBe('内容类型：全部');

    expect(
      getByTestId('filter.search.filters.tags').props.accessibilityLabel,
    ).toBe('标签筛选：未选择');
    expect(
      getByTestId('filter.search.filters.dateFrom').props.accessibilityLabel,
    ).toBe('开始日期：未选择');
    expect(
      getByTestId('filter.search.filters.dateTo').props.accessibilityLabel,
    ).toBe('结束日期：未选择');
    expect(
      getByTestId('filter.search.filters.sortBy').props.accessibilityLabel,
    ).toBe('排序方式：相关度');

    expect(
      getByTestId('action.search.filters.reset').props.accessibilityRole,
    ).toBe('button');
    expect(
      getByTestId('action.search.filters.reset').props.accessibilityLabel,
    ).toBe('重置搜索过滤条件');
    expect(
      getByTestId('action.search.filters.apply').props.accessibilityLabel,
    ).toBe('应用搜索过滤条件');

    fireEvent.press(typeChip);
    const noteOption = getByTestId('option.search.filters.type.note');
    expect(noteOption.props.accessibilityRole).toBe('button');
    expect(noteOption.props.accessibilityLabel).toBe('内容类型：笔记');
    expect(noteOption.props.accessibilityState).toEqual({ selected: false });

    fireEvent.press(noteOption);
    expect(
      getByTestId('filter.search.filters.contentType').props.accessibilityLabel,
    ).toBe('内容类型：笔记');
  });

  it('弹窗与选项提供 modal./option. 锚点', async () => {
    const { getByTestId } = render(
      React.createElement(SearchFilters, { onApplyFilters: jest.fn(), initialFilters: {} }),
    );

    expect(getByTestId('modal.search.filters.tags')).toBeTruthy();
    expect(getByTestId('modal.search.filters.type')).toBeTruthy();
    expect(getByTestId('modal.search.filters.sort')).toBeTruthy();
    expect(getByTestId('action.search.filters.tags.close')).toBeTruthy();
    expect(getByTestId('action.search.filters.tags.clear')).toBeTruthy();
    expect(getByTestId('action.search.filters.tags.confirm')).toBeTruthy();
    expect(getByTestId('action.search.filters.type.close')).toBeTruthy();
    expect(getByTestId('action.search.filters.sort.close')).toBeTruthy();
    expect(getByTestId('option.search.filters.type.note')).toBeTruthy();
    expect(getByTestId('option.search.filters.sort.date_desc')).toBeTruthy();
    await waitFor(() => expect(getByTestId('option.search.filters.tag.1')).toBeTruthy());
  });

  it('选择内容类型后状态锚点跟随变化，应用过滤器仍然回调（行为不变）', () => {
    const onApplyFilters = jest.fn();
    const { getByTestId } = render(
      React.createElement(SearchFilters, { onApplyFilters, initialFilters: {} }),
    );

    fireEvent.press(getByTestId('filter.search.filters.contentType'));
    expect(getByTestId('state.search.filters.typeModal.visibility.visible')).toBeTruthy();

    fireEvent.press(getByTestId('option.search.filters.type.note'));

    expect(getByTestId('state.search.filters.contentType.note')).toBeTruthy();
    expect(getByTestId('state.search.filters.typeModal.visibility.hidden')).toBeTruthy();

    fireEvent.press(getByTestId('action.search.filters.apply'));

    expect(onApplyFilters).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'note' }));
  });

  it('标签加载失败时展示可见错误而不是静默空列表', async () => {
    tagApi.getTags.mockRejectedValueOnce(new Error('网络不可用'));
    const { getByTestId, getByText } = render(
      React.createElement(SearchFilters, { onApplyFilters: jest.fn(), initialFilters: {} }),
    );

    fireEvent.press(getByTestId('filter.search.filters.tags'));
    await waitFor(() => expect(getByText('网络不可用')).toBeTruthy());
  });

  it('标签筛选与重置仍然按原有逻辑工作（行为不变）', async () => {
    const { getByTestId } = render(
      React.createElement(SearchFilters, { onApplyFilters: jest.fn(), initialFilters: {} }),
    );

    fireEvent.press(getByTestId('filter.search.filters.tags'));
    expect(getByTestId('state.search.filters.tagsModal.visibility.visible')).toBeTruthy();

    await waitFor(() => expect(getByTestId('option.search.filters.tag.1')).toBeTruthy());
    fireEvent.press(getByTestId('option.search.filters.tag.1'));
    expect(getByTestId('state.search.filters.tags.count.1')).toBeTruthy();

    fireEvent.press(getByTestId('action.search.filters.tags.clear'));
    expect(getByTestId('state.search.filters.tags.count.0')).toBeTruthy();

    fireEvent.press(getByTestId('action.search.filters.reset'));
    expect(getByTestId('state.search.filters.contentType.all')).toBeTruthy();
  });
});
