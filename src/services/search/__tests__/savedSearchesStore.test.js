/**
 * 保存搜索本地持久化（NA-SEARCH-13）。
 */

const mockStorage = new Map();

jest.mock('../../../utils/realmStorage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async key => (mockStorage.has(key) ? mockStorage.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async key => {
      mockStorage.delete(key);
    }),
  },
}));

const realmStorage = require('../../../utils/realmStorage').default;
const {
  DEFAULT_SAVED_SEARCH_SCOPE,
  SAVED_SEARCH_LIMIT,
  getSavedSearchesKey,
  isSavedSearch,
  loadSavedSearches,
  normalizeSavedSearch,
  normalizeSavedSearchFilters,
  removeSavedSearch,
  saveSavedSearch,
} = require('../savedSearchesStore');

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
});

describe('savedSearchesStore', () => {
  it('按作用域使用固定键名', () => {
    expect(getSavedSearchesKey()).toBe('saved_searches_home');
    expect(getSavedSearchesKey('category')).toBe('saved_searches_category');
    expect(getSavedSearchesKey('')).toBe(
      `saved_searches_${DEFAULT_SAVED_SEARCH_SCOPE}`,
    );
  });

  it('保存后能读回，并把新条目放在最前', async () => {
    await saveSavedSearch('home', { query: '第一' });
    const list = await saveSavedSearch('home', { query: '第二' });

    expect(list.map(item => item.query)).toEqual(['第二', '第一']);
    expect(await loadSavedSearches('home')).toHaveLength(2);
  });

  it('同一关键词与模式重复保存时去重并更新筛选条件', async () => {
    await saveSavedSearch('home', { query: '周报', mode: 'text' });
    const list = await saveSavedSearch('home', {
      query: '周报',
      mode: 'text',
      filters: { contentType: 'note', sortBy: 'date_desc' },
    });

    expect(list).toHaveLength(1);
    expect(list[0].filters).toEqual(
      expect.objectContaining({ contentType: 'note', sortBy: 'date_desc' }),
    );
  });

  it('最多保存上限条数，超出后丢弃最旧条目', async () => {
    for (let index = 0; index < SAVED_SEARCH_LIMIT + 3; index += 1) {
      await saveSavedSearch('home', { query: `关键词-${index}` });
    }
    const list = await loadSavedSearches('home');

    expect(list).toHaveLength(SAVED_SEARCH_LIMIT);
    expect(list[0].query).toBe(`关键词-${SAVED_SEARCH_LIMIT + 2}`);
  });

  it('容忍损坏 JSON 与非数组数据', async () => {
    mockStorage.set(getSavedSearchesKey('home'), '{坏的');
    expect(await loadSavedSearches('home')).toEqual([]);

    mockStorage.set(getSavedSearchesKey('home'), JSON.stringify({ query: 'x' }));
    expect(await loadSavedSearches('home')).toEqual([]);
  });

  it('兼容旧版纯字符串条目并补齐默认结构', async () => {
    mockStorage.set(
      getSavedSearchesKey('home'),
      JSON.stringify(['旧关键词', { query: '   ', mode: 'text' }]),
    );
    const list = await loadSavedSearches('home');

    expect(list).toHaveLength(1);
    expect(list[0]).toEqual(
      expect.objectContaining({ query: '旧关键词', mode: 'text', scope: 'home' }),
    );
  });

  it('按关键词删除所有模式，按关键词+模式只删指定条目', async () => {
    await saveSavedSearch('home', { query: '同词', mode: 'text' });
    await saveSavedSearch('home', { query: '同词', mode: 'voice' });
    await saveSavedSearch('home', { query: '别的' });

    let list = await removeSavedSearch('home', {
      query: '同词',
      mode: 'voice',
    });
    expect(list.map(item => item.query)).toEqual(['别的', '同词']);
    expect(list.some(item => item.mode === 'voice')).toBe(false);

    list = await removeSavedSearch('home', '同词');
    expect(list.map(item => item.query)).toEqual(['别的']);
  });

  it('落盘失败仍返回内存结果，不抛给页面', async () => {
    realmStorage.setItem.mockRejectedValueOnce(new Error('磁盘不可写'));
    const list = await saveSavedSearch('home', { query: '离线保存' });

    expect(list.map(item => item.query)).toEqual(['离线保存']);
  });

  it('normalize 过滤空关键词，日期统一为 ISO 字符串', () => {
    expect(normalizeSavedSearch({ query: '   ' }, 'home')).toBeNull();
    expect(normalizeSavedSearch({}, 'home')).toBeNull();
    expect(normalizeSavedSearch(null, 'home')).toBeNull();

    const filters = normalizeSavedSearchFilters({
      contentType: 'note',
      tags: ['a', 2, ''],
      dateFrom: new Date('2026-01-02T03:04:05.000Z'),
      dateTo: '2026-02-01',
    });
    expect(filters).toEqual({
      contentType: 'note',
      tags: ['a', '2'],
      dateFrom: '2026-01-02T03:04:05.000Z',
      dateTo: '2026-02-01',
      sortBy: 'relevance',
    });
  });

  it('isSavedSearch 同时匹配关键词与模式', () => {
    const list = [
      { query: '周报', mode: 'text' },
      { query: '语音词', mode: 'voice' },
    ];

    expect(isSavedSearch(list, '周报')).toBe(true);
    expect(isSavedSearch(list, '语音词')).toBe(false);
    expect(isSavedSearch(list, '语音词', 'voice')).toBe(true);
    expect(isSavedSearch(list, '  ')).toBe(false);
  });
});
