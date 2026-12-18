/**
 * 搜索历史本地持久化（NA-SEARCH-09）：读写同一 Realm StorageItem 键。
 */
const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockGetAllKeys = jest.fn();

jest.mock('../../../utils/realmStorage', () => ({
  __esModule: true,
  default: {
    getItem: (...args) => mockGetItem(...args),
    setItem: (...args) => mockSetItem(...args),
    removeItem: (...args) => mockRemoveItem(...args),
    getAllKeys: (...args) => mockGetAllKeys(...args),
  },
}));

const {
  loadSearchHistory,
  saveSearchHistory,
  clearSearchHistoryStore,
  getSearchHistoryKey,
  normalizeSearchHistoryEntry,
} = require('../searchHistoryStore');

beforeEach(() => {
  mockGetItem.mockReset();
  mockSetItem.mockReset();
  mockRemoveItem.mockReset();
  mockGetAllKeys.mockReset();
  mockSetItem.mockResolvedValue(undefined);
  mockRemoveItem.mockResolvedValue(undefined);
  mockGetAllKeys.mockResolvedValue([]);
});

describe('searchHistoryStore', () => {
  test('按作用域生成稳定的存储键', () => {
    expect(getSearchHistoryKey('home')).toBe('search_history_home');
    expect(getSearchHistoryKey('community')).toBe('search_history_community');
    expect(getSearchHistoryKey()).toBe('search_history_home');
  });

  test('读取历史时兼容字符串与对象，并限制条数', async () => {
    mockGetItem.mockResolvedValue(JSON.stringify([
      '旧格式关键词',
      { query: '新格式关键词', mode: 'voice', timestamp: '2026-01-01T00:00:00.000Z' },
      { query: '   ' },
      null,
    ]));

    const history = await loadSearchHistory('home', 5);

    expect(mockGetItem).toHaveBeenCalledWith('search_history_home');
    expect(history).toEqual([
      { query: '旧格式关键词', mode: 'text', timestamp: null, scope: 'home' },
      {
        query: '新格式关键词',
        mode: 'voice',
        timestamp: '2026-01-01T00:00:00.000Z',
        scope: 'home',
      },
    ]);
    await expect(loadSearchHistory('home', 1)).resolves.toHaveLength(1);
  });

  test('损坏的 JSON / 非数组返回空历史，不抛异常', async () => {
    mockGetItem.mockResolvedValue('{not-json');
    await expect(loadSearchHistory('home')).resolves.toEqual([]);

    mockGetItem.mockResolvedValue(JSON.stringify({ history: [] }));
    await expect(loadSearchHistory('home')).resolves.toEqual([]);

    mockGetItem.mockRejectedValue(new Error('realm unavailable'));
    await expect(loadSearchHistory('home')).resolves.toEqual([]);
  });

  test('保存时去空、补 scope 并写回同一键', async () => {
    const saved = await saveSearchHistory('community', [
      { query: ' 社区帖子 ', mode: 'text' },
      { query: '' },
      '字符串历史',
    ]);

    expect(mockSetItem).toHaveBeenCalledTimes(1);
    const [key, raw] = mockSetItem.mock.calls[0];
    expect(key).toBe('search_history_community');
    expect(JSON.parse(raw)).toEqual([
      { query: '社区帖子', mode: 'text', timestamp: null, scope: 'community' },
      { query: '字符串历史', mode: 'text', timestamp: null, scope: 'community' },
    ]);
    expect(saved).toHaveLength(2);
  });

  test('保存上限 100 条，写失败时仍返回归一化结果', async () => {
    mockSetItem.mockRejectedValue(new Error('disk full'));
    const entries = Array.from({ length: 120 }, (_, index) => ({
      query: `关键词-${index}`,
    }));

    const saved = await saveSearchHistory('home', entries);

    expect(saved).toHaveLength(100);
    const [, raw] = mockSetItem.mock.calls[0];
    expect(JSON.parse(raw)).toHaveLength(100);
  });

  test('清除历史覆盖全部登记作用域（幂等，单键失败不阻断）', async () => {
    mockRemoveItem
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('one key failed'))
      .mockResolvedValue(undefined);

    await clearSearchHistoryStore();

    expect(mockRemoveItem.mock.calls.map(call => call[0])).toEqual([
      'search_history_home',
      'search_history_category',
      'search_history_community',
      'search_history_all',
    ]);
  });

  test('清除历史会覆盖从存储中发现的新作用域（如 mind_map）', async () => {
    mockGetAllKeys.mockResolvedValue([
      'search_history_home',
      'search_history_mind_map',
      'search_history_knowledge_graph',
      'persist:root',
    ]);

    await clearSearchHistoryStore();

    const removedKeys = mockRemoveItem.mock.calls.map(call => call[0]);
    expect(removedKeys).toEqual(expect.arrayContaining([
      'search_history_home',
      'search_history_category',
      'search_history_community',
      'search_history_all',
      'search_history_mind_map',
      'search_history_knowledge_graph',
    ]));
    expect(removedKeys).not.toContain('persist:root');
  });

  test('normalizeSearchHistoryEntry 保留已有 scope', () => {
    expect(normalizeSearchHistoryEntry(
      { query: '关键词', scope: 'community' },
      'home',
    )).toMatchObject({ query: '关键词', scope: 'community' });
  });
});
