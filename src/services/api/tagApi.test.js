/**
 * tagApi 契约回归：路径必须是相对 /notes/tags/（不带 /api/v1），
 * 且在线时服务端错误必须抛出，不能用本地 adapter 伪造成功。
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
jest.mock('../network/networkService', () => ({
  networkService: { isOnline: jest.fn() },
}));
jest.mock('../../adapters', () => ({
  tagAdapter: { getTags: jest.fn(), createBatchTags: jest.fn() },
}));
jest.mock('../../utils/logService', () => ({
  logService: { error: jest.fn(), warn: jest.fn() },
}));

const api = require('./apiClient').default;
const { networkService } = require('../network/networkService');
const { tagAdapter } = require('../../adapters');
const tagApi = require('./tagApi').default;

describe('tagApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
  });

  test('getTags 使用相对路径 /notes/tags/', async () => {
    api.get.mockResolvedValue({ data: [{ id: 1 }] });
    const result = await tagApi.getTags();
    expect(api.get).toHaveBeenCalledWith('/notes/tags/', expect.any(Object));
    expect(result).toEqual([{ id: 1 }]);
  });

  test('在线时服务端错误必须抛出，不得回退本地伪造成功', async () => {
    const err = new Error('404 Not Found');
    api.get.mockRejectedValue(err);
    await expect(tagApi.getTags()).rejects.toThrow('404 Not Found');
    expect(tagAdapter.getTags).not.toHaveBeenCalled();
  });

  test('离线时才回退本地 adapter', async () => {
    networkService.isOnline.mockReturnValue(false);
    tagAdapter.getTags.mockResolvedValue([{ id: 'local' }]);
    const result = await tagApi.getTags();
    expect(result.data).toEqual([{ id: 'local' }]);
    expect(api.get).not.toHaveBeenCalled();
  });

  test('searchTags 走 /notes/tags/ 的 search 参数（后端无 /tags/search/）', async () => {
    api.get.mockResolvedValue({ data: [] });
    await tagApi.searchTags('abc');
    expect(api.get).toHaveBeenCalledWith('/notes/tags/', { params: { search: 'abc' } });
  });
});
