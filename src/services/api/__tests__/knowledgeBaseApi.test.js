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

  test('AUD-C-008: 详情把 snake_case 统计/时间映射为页面读取的 camelCase', async () => {
    apiClient.get.mockResolvedValue({
      id: 'kb-1',
      name: '项目库',
      node_count: 12,
      edge_count: 7,
      note_count: 3,
      updated_at: '2026-12-05T01:00:00Z',
      is_public: true,
      my_role: 'owner',
    });

    const response = await knowledgeBaseApi.getKnowledgeBaseDetails('kb-1');

    expect(response.success).toBe(true);
    expect(response.data.nodeCount).toBe(12);
    expect(response.data.edgeCount).toBe(7);
    expect(response.data.noteCount).toBe(3);
    expect(response.data.updatedAt).toBe('2026-12-05T01:00:00Z');
    expect(response.data.isPublic).toBe(true);
    expect(response.data.myRole).toBe('owner');
    // 原始字段保留，避免其他调用方回归
    expect(response.data.node_count).toBe(12);
  });

  test('AUD-C-008: 列表分页结果逐项映射', async () => {
    apiClient.get.mockResolvedValue({
      count: 2,
      results: [
        {id: 'kb-1', node_count: 1, updated_at: '2026-12-04T00:00:00Z'},
        {id: 'kb-2', edge_count: 9},
      ],
    });

    const response = await knowledgeBaseApi.getKnowledgeBases();

    expect(response.data[0].nodeCount).toBe(1);
    expect(response.data[0].updatedAt).toBe('2026-12-04T00:00:00Z');
    expect(response.data[1].edgeCount).toBe(9);
  });

  test('成员列表调用 /members/ 并补齐页面需要的 id/username/name', async () => {
    apiClient.get.mockResolvedValue([
      {
        user: {id: 'user-1', username: 'alice', email: 'alice@example.com'},
        role: 'editor',
        joined_at: '2026-12-11T00:00:00Z',
      },
    ]);

    const response = await knowledgeBaseApi.getKnowledgeBaseMembers('kb-1');

    expect(apiClient.get).toHaveBeenCalledWith('/knowledge-bases/kb-1/members/');
    expect(response.success).toBe(true);
    expect(response.data[0]).toMatchObject({
      id: 'user-1',
      username: 'alice',
      email: 'alice@example.com',
      name: 'alice',
      role: 'editor',
      joinedAt: '2026-12-11T00:00:00Z',
    });
  });

  test('添加成员按 username/role 提交，成功返回成员列表', async () => {
    apiClient.post.mockResolvedValue([
      {user: {id: 'user-2', username: 'bob'}, role: 'viewer'},
    ]);

    const response = await knowledgeBaseApi.addKnowledgeBaseMember('kb-1', {
      username: 'bob',
      role: 'viewer',
    });

    expect(apiClient.post).toHaveBeenCalledWith('/knowledge-bases/kb-1/members/', {
      username: 'bob',
      role: 'viewer',
    });
    expect(response.data[0].name).toBe('bob');
  });

  test('更新成员角色走 PUT /members/{user_id}/', async () => {
    apiClient.put.mockResolvedValue([
      {user: {id: 'user-2', username: 'bob'}, role: 'admin'},
    ]);

    const response = await knowledgeBaseApi.updateKnowledgeBaseMemberRole(
      'kb-1',
      'user-2',
      'admin',
    );

    expect(apiClient.put).toHaveBeenCalledWith(
      '/knowledge-bases/kb-1/members/user-2/',
      {role: 'admin'},
    );
    expect(response.data[0].role).toBe('admin');
  });

  test('移除成员走 DELETE /members/{user_id}/，失败返回可见错误', async () => {
    apiClient.delete.mockResolvedValue('');
    await knowledgeBaseApi.removeKnowledgeBaseMember('kb-1', 'user-2');

    expect(apiClient.delete).toHaveBeenCalledWith(
      '/knowledge-bases/kb-1/members/user-2/',
    );

    apiClient.delete.mockRejectedValue({
      message: 'Request failed with status code 403',
      response: {data: {detail: '没有权限管理成员'}},
    });
    const failure = await knowledgeBaseApi.removeKnowledgeBaseMember('kb-1', 'user-2');
    expect(failure).toMatchObject({
      success: false,
      message: '没有权限管理成员',
    });
  });
});
