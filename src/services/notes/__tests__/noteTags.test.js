/**
 * AUD-A-010：笔记标签两端映射的契约测试。
 *
 * 本地 Note.tags 是名称，服务端是标签 UUID；解析失败必须抛错交给离线队列，
 * 不能把名称当 UUID 上行（后端会过滤掉，等价静默清空标签）。
 */
jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: {get: jest.fn(), post: jest.fn()},
}));

const api = require('../../api/apiClient').default;
const {
  resetServerTagCache,
  isServerTagId,
  fetchServerTagNameToId,
  getServerTagNameMap,
  resolveServerTagIds,
} = require('../noteTags');

const TAG_A = '11111111-1111-5111-8111-111111111111';
const TAG_B = '22222222-2222-5222-8222-222222222222';

describe('noteTags', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTagCache();
  });

  test('识别服务端标签 UUID', () => {
    expect(isServerTagId(TAG_A)).toBe(true);
    expect(isServerTagId('  11111111-1111-5111-8111-111111111111  ')).toBe(true);
    expect(isServerTagId('工作')).toBe(false);
    expect(isServerTagId('')).toBe(false);
    expect(isServerTagId(null)).toBe(false);
  });

  test('空标签不发请求', async () => {
    await expect(resolveServerTagIds([])).resolves.toEqual([]);
    await expect(resolveServerTagIds(null)).resolves.toEqual([]);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('UUID 直通，不拉取目录', async () => {
    await expect(resolveServerTagIds([TAG_A, TAG_B])).resolves.toEqual([TAG_A, TAG_B]);
    expect(api.get).not.toHaveBeenCalled();
  });

  test('名称解析为服务端已有标签的 UUID', async () => {
    api.get.mockResolvedValue([
      {id: TAG_A, name: '工作'},
      {id: TAG_B, name: '生活'},
    ]);

    await expect(resolveServerTagIds(['工作', '生活'])).resolves.toEqual([TAG_A, TAG_B]);
    expect(api.get).toHaveBeenCalledWith('/notes/tags/');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('服务端缺失的标签按名称创建', async () => {
    api.get.mockResolvedValue([]);
    api.post.mockResolvedValue({id: TAG_B, name: '新标签'});

    await expect(resolveServerTagIds(['新标签'])).resolves.toEqual([TAG_B]);
    expect(api.post).toHaveBeenCalledWith('/notes/tags/', {name: '新标签'});
  });

  test('名称去重且与 UUID 合并去重', async () => {
    api.get.mockResolvedValue([{id: TAG_A, name: '工作'}]);

    const result = await resolveServerTagIds(['工作', '工作', TAG_A, TAG_B]);

    expect(result).toEqual([TAG_A, TAG_B]);
    expect(api.post).not.toHaveBeenCalled();
  });

  test('创建时遇到同名 400 会刷新目录并复用已有标签', async () => {
    api.get
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{id: TAG_A, name: '重复'}]);
    api.post.mockRejectedValue(Object.assign(new Error('400'), {response: {status: 400}}));

    await expect(resolveServerTagIds(['重复'])).resolves.toEqual([TAG_A]);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  test('目录拉取失败会抛错（交给离线队列重试）', async () => {
    api.get.mockRejectedValue(new Error('network down'));

    await expect(resolveServerTagIds(['工作'])).rejects.toThrow('network down');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('缓存命中时不重复拉取目录', async () => {
    api.get.mockResolvedValue([{id: TAG_A, name: '工作'}]);

    await fetchServerTagNameToId();
    await fetchServerTagNameToId();
    await resolveServerTagIds(['工作']);

    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('下行映射把 UUID 反转为名称', async () => {
    api.get.mockResolvedValue([{id: TAG_A, name: '工作'}]);

    const byId = await getServerTagNameMap();

    expect(byId.get(TAG_A)).toBe('工作');
  });
});
