jest.mock('../apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../network/networkService', () => ({
  __esModule: true,
  default: { checkConnectionState: jest.fn(async () => ({ isOnline: true })) },
}));

jest.mock('../../auth/authService', () => ({
  __esModule: true,
  default: {
    initialized: true,
    initialize: jest.fn(async () => true),
    getAuthToken: jest.fn(async () => 'test-token'),
  },
}));

const fs = require('fs');
const path = require('path');
const apiClient = require('../apiClient').default;
const networkService = require('../../network/networkService').default;
const knowledgeGraphApi = require('../knowledgeGraphApi');

describe('knowledgeGraphApi contracts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('findPath posts ids because backend find_path is a POST action', async () => {
    apiClient.post.mockResolvedValue({ config: {}, status: 200, data: { path: [{ node: { id: 'a' } }] } });

    const result = await knowledgeGraphApi.findPath('a', 'b');

    expect(apiClient.post).toHaveBeenCalledWith('/knowledge-graph/graph/find-path/', {
      source_id: 'a',
      target_id: 'b',
    });
    expect(apiClient.get).not.toHaveBeenCalled();
    expect(result.data).toEqual({ path: [{ node: { id: 'a' } }] });
  });

  test('analysis screen uses existing API names and unwraps payloads', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', 'screens', 'knowledge', 'KnowledgeAnalysisScreen.js'),
      'utf8'
    );
    expect(source).toContain('knowledgeGraphApi.analyzeGraph()');
    expect(source).toContain('response?.data?.path');
    expect(source).toContain('response?.data || response');
  });

  test('AUD-C-001: 完整图谱走 /knowledge-graph/graph/ 并解包 {data:{nodes,edges}}', async () => {
    apiClient.get.mockResolvedValue({
      config: {},
      status: 200,
      data: {
        data: { nodes: [{ id: 'n1', title: '节点' }], edges: [{ id: 'e1' }] },
        error: null,
      },
    });

    const result = await knowledgeGraphApi.getKnowledgeGraph({ node_types: ['note'] });

    expect(apiClient.get).toHaveBeenCalledWith('/knowledge-graph/graph/', {
      params: { node_types: ['note'] },
    });
    expect(result).toEqual({
      success: true,
      data: { nodes: [{ id: 'n1', title: '节点' }], edges: [{ id: 'e1' }] },
    });
  });

  test('AUD-C-001: 空图谱返回空数组而不是抛错', async () => {
    apiClient.get.mockResolvedValue({
      config: {},
      status: 200,
      data: { data: { nodes: [], edges: [] }, error: null },
    });

    const result = await knowledgeGraphApi.getKnowledgeGraph();

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ nodes: [], edges: [] });
  });

  test('AUD-C-001: 旧分页节点数组不再被当成图谱', async () => {
    apiClient.get.mockResolvedValue({
      config: {},
      status: 200,
      data: [{ id: 'n1' }, { id: 'n2' }],
    });

    await expect(knowledgeGraphApi.getKnowledgeGraph()).rejects.toThrow(
      '知识图谱响应缺少 nodes/edges 字段'
    );
  });

  test('AUD-C-001: 断网时给出可重试的网络错误', async () => {
    networkService.checkConnectionState.mockResolvedValueOnce({ isOnline: false });

    await expect(knowledgeGraphApi.getKnowledgeGraph()).rejects.toMatchObject({
      isNetworkError: true,
    });
  });
});
