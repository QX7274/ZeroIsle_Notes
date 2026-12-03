import apiClient from '../apiClient';
import knowledgeBaseApi from '../knowledgeBaseApi';

jest.mock('../apiClient', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
}));

describe('knowledgeBaseApi', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('unwraps paginated knowledge base list into data array', async () => {
    apiClient.get.mockResolvedValue({count: 1, results: [{id: 'kb-1', name: 'A'}]});

    const response = await knowledgeBaseApi.getKnowledgeBases({page: 1});

    expect(response).toEqual({success: true, data: [{id: 'kb-1', name: 'A'}]});
    expect(apiClient.get).toHaveBeenCalledWith('/knowledge-bases/', {params: {page: 1}});
  });

  test('unwraps backend {success,data} envelope from analysis', async () => {
    apiClient.get.mockResolvedValue({
      success: true,
      data: {densityScore: 0.4, knowledgeGaps: [], keyNodes: []},
    });

    const response = await knowledgeBaseApi.getKnowledgeBaseAnalysis('kb-1');

    expect(response.success).toBe(true);
    expect(response.data.densityScore).toBe(0.4);
    expect(apiClient.get).toHaveBeenCalledWith('/knowledge-bases/kb-1/analysis/');
  });

  test('returns a visible failure object instead of throwing on API error', async () => {
    apiClient.post.mockRejectedValue(new Error('网络不可用'));

    const response = await knowledgeBaseApi.createKnowledgeBase({name: 'A'});

    expect(response.success).toBe(false);
    expect(response.message).toBe('网络不可用');
  });

  test('uses the real node endpoints', async () => {
    apiClient.post.mockResolvedValue({id: 'node-1', title: '概念'});
    apiClient.put.mockResolvedValue({id: 'node-1', title: '新概念'});

    await knowledgeBaseApi.createNode('kb-1', {title: '概念'});
    await knowledgeBaseApi.updateNode('kb-1', 'node-1', {title: '新概念'});

    expect(apiClient.post).toHaveBeenCalledWith('/knowledge-bases/kb-1/nodes/', {title: '概念'});
    expect(apiClient.put).toHaveBeenCalledWith('/knowledge-bases/kb-1/nodes/node-1/', {
      title: '新概念',
    });
  });
});
