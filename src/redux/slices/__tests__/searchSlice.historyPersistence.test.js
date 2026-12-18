/**
 * 搜索历史持久化（NA-SEARCH-09）与离线清除语义。
 *
 * 旧实现：`addToSearchHistory` 的保存分支为空，历史重启即失；
 * `clearSearchHistoryAsync` 在服务端失败时 reject，本地历史清不掉。
 */
const mockSaveSearchHistory = jest.fn(async () => []);
const mockClearSearchHistoryStore = jest.fn(async () => {});
const mockLoadSearchHistory = jest.fn(async () => []);

jest.mock('../../../services/search/searchHistoryStore', () => ({
  saveSearchHistory: (...args) => mockSaveSearchHistory(...args),
  clearSearchHistoryStore: (...args) => mockClearSearchHistoryStore(...args),
  loadSearchHistory: (...args) => mockLoadSearchHistory(...args),
}));

jest.mock('../../../services/api/searchApi', () => ({
  __esModule: true,
  default: {
    clearSearchHistory: jest.fn(),
    getSearchHistory: jest.fn(),
  },
}));

const searchApi = require('../../../services/api/searchApi').default;
const searchSliceModule = require('../searchSlice');
const reducer = searchSliceModule.default;
const {
  addToSearchHistory,
  clearSearchHistory,
  clearSearchHistoryAsync,
  fetchSearchHistory,
  localSearch,
} = searchSliceModule;

const getState = () => ({
  search: { searchHistory: [], recentSearches: [] },
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSaveSearchHistory.mockResolvedValue([]);
  mockClearSearchHistoryStore.mockResolvedValue(undefined);
  mockLoadSearchHistory.mockResolvedValue([]);
});

describe('searchSlice 搜索历史持久化', () => {
  test('新增历史时写入对应作用域并带 scope 字段', () => {
    const next = reducer(
      undefined,
      addToSearchHistory({ query: '周会', mode: 'text', scope: 'home' }),
    );

    expect(next.searchHistory[0]).toMatchObject({
      query: '周会',
      mode: 'text',
      scope: 'home',
    });
    expect(mockSaveSearchHistory).toHaveBeenCalledTimes(1);
    expect(mockSaveSearchHistory.mock.calls[0][0]).toBe('home');
    expect(mockSaveSearchHistory.mock.calls[0][1]).toEqual([
      expect.objectContaining({ query: '周会', mode: 'text', scope: 'home' }),
    ]);
  });

  test('不同作用域的同名查询不会互相挤掉', () => {
    const withHome = reducer(
      undefined,
      addToSearchHistory({ query: '周会', mode: 'text', scope: 'home' }),
    );
    const withCommunity = reducer(
      withHome,
      addToSearchHistory({ query: '周会', mode: 'text', scope: 'community' }),
    );

    expect(withCommunity.searchHistory).toHaveLength(2);
    expect(withCommunity.searchHistory.map(item => item.scope).sort()).toEqual([
      'community',
      'home',
    ]);
    expect(mockSaveSearchHistory).toHaveBeenLastCalledWith(
      'community',
      [expect.objectContaining({ query: '周会', scope: 'community' })],
    );
  });

  test('localSearch fulfilled 自动记录的历史同样落盘', () => {
    const next = reducer(undefined, {
      type: localSearch.fulfilled.type,
      payload: {
        query: '社区公告',
        mode: 'text',
        scope: 'community',
        results: [{ id: 'note-1' }],
        hasResults: true,
        timestamp: '2026-02-01T00:00:00.000Z',
      },
    });

    expect(next.searchHistory[0]).toMatchObject({
      query: '社区公告',
      scope: 'community',
    });
    expect(mockSaveSearchHistory).toHaveBeenCalledWith(
      'community',
      [expect.objectContaining({ query: '社区公告' })],
    );
  });

  test('清除历史同时清空内存与本地存储', () => {
    const withHistory = reducer(
      undefined,
      addToSearchHistory({ query: '周会', mode: 'text', scope: 'home' }),
    );

    const cleared = reducer(withHistory, clearSearchHistory());

    expect(cleared.searchHistory).toEqual([]);
    expect(mockClearSearchHistoryStore).toHaveBeenCalled();
  });

  test('useLocalOnly 读取优先使用持久化历史（冷启动可恢复）', async () => {
    mockLoadSearchHistory.mockResolvedValue([
      {
        query: '持久化关键词',
        mode: 'text',
        timestamp: '2026-01-01T00:00:00.000Z',
        scope: 'home',
      },
    ]);

    const action = await fetchSearchHistory({
      scope: 'home',
      limit: 5,
      useLocalOnly: true,
    })(() => {}, getState);

    expect(mockLoadSearchHistory).toHaveBeenCalledWith('home', 5);
    expect(action.payload).toMatchObject({
      isLocalData: true,
      isPersisted: true,
    });
    expect(action.payload.history).toHaveLength(1);
  });

  test('持久化历史为空时回退 Redux 内存', async () => {
    mockLoadSearchHistory.mockResolvedValue([]);
    const state = {
      search: {
        searchHistory: [
          { query: '内存关键词', mode: 'text', scope: 'home' },
        ],
      },
    };

    const action = await fetchSearchHistory({
      scope: 'home',
      useLocalOnly: true,
    })(() => {}, () => state);

    expect(action.payload).toMatchObject({ isLocalData: true });
    expect(action.payload.isPersisted).toBeUndefined();
    expect(action.payload.history[0].query).toBe('内存关键词');
  });

  test('持久化历史与会话内新历史合并，最新在前', async () => {
    mockLoadSearchHistory.mockResolvedValue([
      { query: '旧关键词', mode: 'text', scope: 'home' },
    ]);
    const state = {
      search: {
        searchHistory: [
          { query: '新关键词', mode: 'text', scope: 'home' },
        ],
      },
    };

    const action = await fetchSearchHistory({
      scope: 'home',
      useLocalOnly: true,
    })(() => {}, () => state);

    expect(action.payload.history.map(item => item.query)).toEqual([
      '新关键词',
      '旧关键词',
    ]);
  });

  test('服务端清除失败时仍然清空本地历史（离线可用）', async () => {
    searchApi.clearSearchHistory.mockRejectedValue(new Error('network down'));
    const dispatched = [];
    const dispatch = action => {
      dispatched.push(action);
      return action;
    };

    const action = await clearSearchHistoryAsync()(dispatch, getState);

    expect(action.type).toBe('search/clearSearchHistoryAsync/fulfilled');
    expect(action.payload).toMatchObject({
      localCleared: true,
      remoteCleared: false,
    });

    const next = reducer(
      { searchHistory: [{ query: '周会', mode: 'text', scope: 'home' }] },
      action,
    );
    expect(next.searchHistory).toEqual([]);
    expect(mockClearSearchHistoryStore).toHaveBeenCalled();
  });

  test('服务端清除成功时报告远端已清除', async () => {
    searchApi.clearSearchHistory.mockResolvedValue({ success: true, data: {} });

    const action = await clearSearchHistoryAsync()(
      () => {},
      getState,
    );

    expect(action.payload).toMatchObject({
      localCleared: true,
      remoteCleared: true,
    });
  });
});
