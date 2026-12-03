/**
 * HTTP 方法/载荷契约：路径存在不代表方法与 body 对。
 * - canvas bulk_update/bulk_delete 后端是 @action(methods=['post'])
 * - bulk_delete 读取顶层 element_ids（不是 {data:{...}}）
 * - personal-activity 详情后端是 api_view(['GET','PUT','DELETE'])
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const api = require('../apiClient').default;
const canvasApi = require('../canvasApi');
const personalActivityApi = require('../personalActivityApi').default;

describe('HTTP 方法契约', () => {
  beforeEach(() => jest.clearAllMocks());

  test('canvas 批量接口使用 POST，删除载荷为顶层 element_ids', async () => {
    await canvasApi.updateElements([{ id: '1' }]);
    expect(api.post.mock.calls[0][0]).toContain('bulk_update/');
    await canvasApi.deleteElements(['1']);
    expect(api.post.mock.calls[1][0]).toContain('bulk_delete/');
    expect(api.post.mock.calls[1][1]).toEqual({ element_ids: ['1'] });
    expect(api.put).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  test('活动收藏使用 PUT（后端详情不接受 PATCH）', async () => {
    await personalActivityApi.toggleActivityFavorite('a1', true);
    expect(api.put.mock.calls[0][0]).toContain('/activities/a1/');
    expect(api.patch).not.toHaveBeenCalled();
  });
});
