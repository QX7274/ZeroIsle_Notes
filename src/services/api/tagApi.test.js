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
  tagAdapter: { getTags: jest.fn(), createTag: jest.fn(), createBatchTags: jest.fn(), findOrCreateTag: jest.fn(), updateTag: jest.fn(), deleteTag: jest.fn() },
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
    api.get.mockResolvedValue([{ id: 1 }]);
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

  test('createTag 返回服务端标签本体并同步到本地', async () => {
    api.post.mockResolvedValue({ id: 'tag-1', name: '学习', color: '#fff' });
    tagAdapter.findOrCreateTag.mockResolvedValue({});
    const result = await tagApi.createTag({ name: '学习' });
    expect(result).toEqual({ id: 'tag-1', name: '学习', color: '#fff' });
    expect(tagAdapter.findOrCreateTag).toHaveBeenCalledWith('学习', 'current_user', {
      color: '#fff',
      _id: 'tag-1',
      parent_id: null,
    });
  });

  test('NA-ORG-11：createTag 把服务端 parent 同步为本地 parent_id', async () => {
    api.post.mockResolvedValue({
      id: 'tag-child',
      name: '周报',
      color: '#111',
      parent: 'tag-root',
    });
    tagAdapter.findOrCreateTag.mockResolvedValue({});

    await tagApi.createTag({ name: '周报', parent: 'tag-root' });

    expect(tagAdapter.findOrCreateTag).toHaveBeenCalledWith('周报', 'current_user', {
      color: '#111',
      _id: 'tag-child',
      parent_id: 'tag-root',
    });
  });

  test('getTags 对拦截器已解包的裸数组不再二次取 data', async () => {
    api.get.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    await expect(tagApi.getTags()).resolves.toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  test('createBatchTags 走批量端点并保留逐条汇总（NA-ORG-15）', async () => {
    api.post.mockResolvedValue({
      created: [{ id: 't1', name: 'a' }],
      skipped: ['b'],
      failed: [{ name: 'c', error: '创建失败' }],
    });
    tagAdapter.createBatchTags.mockResolvedValue([]);

    const result = await tagApi.createBatchTags(['a', 'b', 'c']);

    expect(api.post).toHaveBeenCalledWith('/notes/tags/batch/', {
      names: ['a', 'b', 'c'],
    });
    expect(result).toEqual({
      success: false,
      data: [{ id: 't1', name: 'a' }],
      skipped: ['b'],
      failed: [{ name: 'c', error: '创建失败' }],
    });
    expect(tagAdapter.createBatchTags).toHaveBeenCalledWith(
      ['a', 'b', 'c'],
      'current_user',
    );
  });

  test('createBatchTags 全部成功时 success 为 true', async () => {
    api.post.mockResolvedValue({
      created: [{ id: 't1', name: 'a' }],
      skipped: [],
      failed: [],
    });
    tagAdapter.createBatchTags.mockResolvedValue([]);

    await expect(tagApi.createBatchTags(['a'])).resolves.toMatchObject({
      success: true,
      data: [{ id: 't1', name: 'a' }],
    });
  });


  test.each([
    ['createTag', () => tagApi.createTag({ name: 'x' }), 'post'],
    ['updateTag', () => tagApi.updateTag('t1', { name: 'y' }), 'put'],
    ['deleteTag', () => tagApi.deleteTag('t1'), 'delete'],
    ['createBatchTags', () => tagApi.createBatchTags(['a', 'b']), 'post'],
  ])('%s 在线失败必须抛出，不得回退本地 adapter 伪造成功', async (name, call, method) => {
    const err = new Error('500 Server Error');
    api[method].mockRejectedValue(err);
    await expect(call()).rejects.toThrow('500 Server Error');
    expect(tagAdapter.createTag).not.toHaveBeenCalled();
    expect(tagAdapter.updateTag).not.toHaveBeenCalled();
    expect(tagAdapter.deleteTag).not.toHaveBeenCalled();
    expect(tagAdapter.createBatchTags).not.toHaveBeenCalled();
  });

  test('searchTags 走 /notes/tags/ 的 search 参数（后端无 /tags/search/）', async () => {
    api.get.mockResolvedValue([]);
    await tagApi.searchTags('abc');
    expect(api.get).toHaveBeenCalledWith('/notes/tags/', { params: { search: 'abc' } });
  });
});
