/**
 * 知识图谱适配器 URL 契约测试
 *
 * RN 的 fetch 不支持相对路径（会直接 Network request failed），
 * 且后端统一挂在 /api/v1/knowledge-graph/。这里断言每个 fetch 都是绝对地址。
 */

jest.mock('../../services/database/realmService', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/auth/tokenService', () => ({
  __esModule: true,
  default: { getAccessToken: jest.fn().mockResolvedValue({ token: 'test-token' }) },
}));
jest.mock('../../utils/logService', () => ({ __esModule: true, logService: { error: jest.fn(), warn: jest.fn() } }));
jest.mock('../../services/offline/offlineSyncService', () => ({
  __esModule: true,
  offlineSyncService: { addToSyncQueue: jest.fn() },
}));
jest.mock('../../models', () => ({ __esModule: true, SearchIndex: {} }));

const { API_URL } = require('../../config');
const { suggestEdges, acceptSuggestions, ignoreSuggestions } = require('../knowledgeGraphAdapter');

const okResponse = body => ({
  ok: true,
  json: async () => body,
});

describe('knowledgeGraphAdapter endpoint contract', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue(okResponse({ data: [] }));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('suggestEdges uses absolute /api/v1 URL', async () => {
    await suggestEdges('node-1', 5);
    const [url] = global.fetch.mock.calls[0];
    expect(url.startsWith(API_URL)).toBe(true);
    expect(url).toContain('/api/v1/knowledge-graph/auto/suggest-edges/');
    expect(url).toContain('node_id=node-1');
  });

  it('acceptSuggestions uses absolute /api/v1 URL', async () => {
    await acceptSuggestions([{ source: 'a', target: 'b' }]);
    const [url] = global.fetch.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/v1/knowledge-graph/auto/accept-suggestions/`);
  });

  it('ignoreSuggestions uses absolute /api/v1 URL', async () => {
    await ignoreSuggestions([{ source: 'a', target: 'b' }]);
    const [url] = global.fetch.mock.calls[0];
    expect(url).toBe(`${API_URL}/api/v1/knowledge-graph/auto/ignore-suggestions/`);
  });
});