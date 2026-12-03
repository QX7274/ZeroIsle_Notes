jest.mock('../apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const fs = require('fs');
const path = require('path');
const apiClient = require('../apiClient').default;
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
});
