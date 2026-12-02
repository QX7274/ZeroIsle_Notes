/**
 * searchApi 契约回归：方法与路径必须匹配后端（见 backend/search/urls.py）。
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
jest.mock('../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

const api = require('./apiClient').default;
const searchApi = require('./searchApi');

describe('searchApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ data: {} });
    api.post.mockResolvedValue({ data: {} });
    api.delete.mockResolvedValue({ data: {} });
  });

  test('search 走 GET /search/search/query/（q 参数）', async () => {
    await searchApi.search('abc');
    expect(api.get).toHaveBeenCalledWith('/search/search/query/', {
      params: { q: 'abc' },
    });
  });

  test('semanticSearch 走 POST /search/semantic/（后端为 POST {query}）', async () => {
    await searchApi.semanticSearch('语义');
    expect(api.post).toHaveBeenCalledWith('/search/semantic/', { query: '语义' });
  });

  test('textSearch 走 POST /search/text/ 且参数包在 options 内', async () => {
    await searchApi.textSearch('hello', { limit: 10 });
    expect(api.post).toHaveBeenCalledWith('/search/text/', {
      query: 'hello',
      options: { limit: 10 },
    });
  });

  test('voiceSearch 发送 audio_base64（后端字段名）', async () => {
    await searchApi.voiceSearch('AAA');
    expect(api.post).toHaveBeenCalledWith('/search/voice/', { audio_base64: 'AAA' });
  });

  test('imageSearch 发送 image_base64（后端字段名）', async () => {
    await searchApi.imageSearch('BBB');
    expect(api.post).toHaveBeenCalledWith('/search/image/', { image_base64: 'BBB' });
  });

  test('getSearchSuggestions 使用 prefix 参数（后端读 prefix）', async () => {
    await searchApi.getSearchSuggestions('ab', 5);
    expect(api.get).toHaveBeenCalledWith('/search/suggestions/', {
      params: { prefix: 'ab', limit: 5 },
    });
  });

  test('searchByTags 降级为 /search/search/query/ 的关键词查询', async () => {
    await searchApi.searchByTags(['a', 'b']);
    expect(api.get).toHaveBeenCalledWith('/search/search/query/', {
      params: { q: 'a b' },
    });
  });

  test('clearSearchHistory 走 DELETE /search/clear-history/', async () => {
    await searchApi.clearSearchHistory();
    expect(api.delete).toHaveBeenCalledWith('/search/clear-history/');
  });
});
