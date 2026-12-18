jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));
jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));

const api = require('../../api/apiClient').default;
const realmService = require('../../database/realmService').default;
const {
  resolveServerCategoryId,
  resetServerCategoryCache,
} = require('../noteCategory');

const SERVER_ID = '22222222-2222-5222-8222-222222222222';
const CREATED_ID = '33333333-3333-5333-8333-333333333333';
const LOCAL_ID = '507f1f77bcf86cd799439011';

const makeRealm = category => ({
  objectForPrimaryKey: jest.fn((schema, id) =>
    schema === 'Category' && String(id) === LOCAL_ID ? category : null,
  ),
});

describe('noteCategory 本地分类 → 服务端 UUID 映射（NA-ORG-08）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerCategoryCache();
    realmService.getRealm.mockResolvedValue(
      makeRealm({name: '工作', color: '#2196F3', parent_id: null}),
    );
  });

  test('服务端 UUID 原样返回，不发起请求', async () => {
    await expect(resolveServerCategoryId(SERVER_ID)).resolves.toBe(SERVER_ID);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('空值返回 null', async () => {
    await expect(resolveServerCategoryId(null)).resolves.toBeNull();
    await expect(resolveServerCategoryId('')).resolves.toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });

  test('本地 ObjectId 按名称映射到服务端已有分类 UUID', async () => {
    api.get.mockResolvedValue([{id: SERVER_ID, name: '工作'}]);

    await expect(resolveServerCategoryId(LOCAL_ID)).resolves.toBe(SERVER_ID);

    expect(api.get).toHaveBeenCalledWith('/notes/categories/');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('映射结果缓存：同一本地分类不重复查服务端', async () => {
    api.get.mockResolvedValue([{id: SERVER_ID, name: '工作'}]);

    await resolveServerCategoryId(LOCAL_ID);
    await resolveServerCategoryId(LOCAL_ID);

    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('服务端没有同名分类时按本地名称/颜色创建', async () => {
    api.get.mockResolvedValueOnce([{id: SERVER_ID, name: '其他'}]);
    api.post.mockResolvedValue({id: CREATED_ID, name: '工作'});

    await expect(resolveServerCategoryId(LOCAL_ID)).resolves.toBe(CREATED_ID);

    expect(api.post).toHaveBeenCalledWith('/notes/categories/', {
      name: '工作',
      color: '#2196F3',
    });
  });

  test('创建返回 400（并发同名）时刷新目录并复用已有分类', async () => {
    api.get
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{id: SERVER_ID, name: '工作'}]);
    api.post.mockRejectedValue(
      Object.assign(new Error('duplicate'), {response: {status: 400}}),
    );

    await expect(resolveServerCategoryId(LOCAL_ID)).resolves.toBe(SERVER_ID);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  test('本地分类不存在时返回 null，不伪造 UUID', async () => {
    realmService.getRealm.mockResolvedValue(makeRealm(null));

    await expect(resolveServerCategoryId(LOCAL_ID)).resolves.toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('网络失败向上抛出，交给离线队列重试', async () => {
    api.get.mockRejectedValue(new Error('offline'));

    await expect(resolveServerCategoryId(LOCAL_ID)).rejects.toThrow('offline');
    expect(api.post).not.toHaveBeenCalled();
  });
});
