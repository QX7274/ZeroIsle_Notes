/**
 * communityApi 契约回归（backend/community/urls.py、views/post.py）
 *
 * - 用户帖子改走真实可用的 GET /community/posts/?user=<id>（PostViewSet 支持 user 过滤）
 * - 后端不存在的 activity / recommended users / note share 必须显式抛错，不得伪成功
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
jest.mock('../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));
jest.mock('../network/networkService', () => ({
  __esModule: true,
  default: { checkConnection: jest.fn(), checkConnectionState: jest.fn() },
}));

const api = require('./apiClient').default;
const communityApi = require('./communityApi');

describe('communityApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ results: [], count: 0 });
    api.post.mockResolvedValue({});
  });

  test('getUserPosts 走 GET /community/posts/，用 user 参数过滤（无 /community/users/{id}/posts/）', async () => {
    const payload = { results: [{ id: 'p1' }], count: 1 };
    api.get.mockResolvedValue(payload);

    const result = await communityApi.getUserPosts('u-1', { page: 2 });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/community/posts/', {
      params: { page: 2, user: 'u-1' },
    });
    expect(result).toEqual({ success: true, data: payload });
  });

  test('getActivityStream 后端无等价路由 → reject，且不发请求', async () => {
    await expect(communityApi.getActivityStream()).rejects.toThrow(
      '后端暂不支持 社区活动流（见 docs/API契约缺陷池.md）'
    );
    expect(api.get).not.toHaveBeenCalled();
  });

  test('getRecommendedUsers 后端无路由 → reject，且不发请求', async () => {
    await expect(communityApi.getRecommendedUsers({ limit: 5 })).rejects.toThrow(
      '后端暂不支持 推荐用户（见 docs/API契约缺陷池.md）'
    );
    expect(api.get).not.toHaveBeenCalled();
  });

  test('shareNoteToCommuity 后端无路由 → reject，且不发请求', async () => {
    await expect(communityApi.shareNoteToCommuity('n-1', { note: 'n-1' })).rejects.toThrow(
      '后端暂不支持 分享笔记到社区（见 docs/API契约缺陷池.md）'
    );
    expect(api.post).not.toHaveBeenCalled();
  });
});
