/**
 * NA-SYNC-13/15：SyncInfo 旧队列不得再「写本地 Realm 后标记已同步」。
 *
 * 现在只有标签走真实 REST 重放；提醒等没有真实接口的实体必须显式失败，
 * 让问题留在 SyncInfo（可重试/可审计），而不是伪装成同步成功。
 */
const mockApiClient = {
  post: jest.fn(),
  get: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
};

const mockRealm = {
  write: jest.fn(callback => callback()),
  objects: jest.fn(() => []),
  objectForPrimaryKey: jest.fn(() => null),
};

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: mockApiClient,
}));

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    initialized: true,
    getRealm: jest.fn(async () => mockRealm),
  },
}));

jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn(() => true) },
}));

jest.mock('../../app/configService', () => ({
  configService: {
    initialize: jest.fn(async () => undefined),
    get: jest.fn(async () => null),
    getConfig: jest.fn(async () => ({ sync: { autoSync: false } })),
  },
}));

const { OfflineSyncService } = require('../offlineSyncService');

describe('SyncInfo 真实重放', () => {
  let service;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OfflineSyncService();
    service._markSyncInfoSynced = jest.fn(async () => undefined);
    service._markSyncInfoFailed = jest.fn(async () => undefined);
  });

  const item = (overrides = {}) => ({
    id: 'sync-1',
    entity_type: 'tag',
    operation: 'create',
    entity_id: 'local-tag-1',
    data: JSON.stringify({ _id: 'local-tag-1', name: '工作', color: '#4CAF50' }),
    ...overrides,
  });

  test('标签 create 在服务端不存在时 POST 创建并标记已同步', async () => {
    mockApiClient.get.mockResolvedValue([]);

    await service.processSyncItem(item());

    expect(mockApiClient.post).toHaveBeenCalledWith('/notes/tags/', {
      name: '工作',
      color: '#4CAF50',
    });
    expect(service._markSyncInfoSynced).toHaveBeenCalledWith('sync-1');
  });

  test('标签 update 按名称解析服务端 id 后 PUT', async () => {
    mockApiClient.get.mockResolvedValue([{ id: 'server-tag-1', name: '工作' }]);

    await service.processSyncItem(item({ operation: 'update' }));

    expect(mockApiClient.put).toHaveBeenCalledWith('/notes/tags/server-tag-1/', {
      name: '工作',
      color: '#4CAF50',
    });
  });

  test('标签 delete 按名称解析服务端 id 后 DELETE', async () => {
    mockApiClient.get.mockResolvedValue([{ id: 'server-tag-1', name: '工作' }]);

    await service.processSyncItem(item({ operation: 'delete' }));

    expect(mockApiClient.delete).toHaveBeenCalledWith('/notes/tags/server-tag-1/');
  });

  test('本地软删除的标签重放为 DELETE', async () => {
    mockApiClient.get.mockResolvedValue([{ _id: 'server-tag-2', name: '工作' }]);

    await service.processSyncItem(
      item({ operation: 'update', data: JSON.stringify({ name: '工作', is_deleted: true }) }),
    );

    expect(mockApiClient.delete).toHaveBeenCalledWith('/notes/tags/server-tag-2/');
  });

  test('NA-ORG-11：create 把本地 parent_id 解析为服务端父标签 UUID', async () => {
    mockApiClient.get.mockResolvedValue([{ id: 'server-parent', name: '项目' }]);
    mockRealm.objectForPrimaryKey.mockImplementation((schema, id) =>
      id === 'local-parent-1' ? { name: '项目' } : null,
    );

    await service.processSyncItem(
      item({
        entity_id: 'local-child',
        data: JSON.stringify({
          _id: 'local-child',
          name: '周报',
          color: '#111111',
          parent_id: 'local-parent-1',
        }),
      }),
    );

    expect(mockApiClient.post).toHaveBeenCalledWith('/notes/tags/', {
      name: '周报',
      color: '#111111',
      parent: 'server-parent',
    });
  });

  test('NA-ORG-11：update 解析不到父标签时显式提交 parent=null', async () => {
    mockApiClient.get.mockResolvedValue([{ id: 'server-tag-1', name: '工作' }]);

    await service.processSyncItem(
      item({
        operation: 'update',
        data: JSON.stringify({
          name: '工作',
          color: '#4CAF50',
          parent_id: 'deleted-local-parent',
        }),
      }),
    );

    expect(mockApiClient.put).toHaveBeenCalledWith('/notes/tags/server-tag-1/', {
      name: '工作',
      color: '#4CAF50',
      parent: null,
    });
  });

  test('标签缺少名称时失败且不标记已同步', async () => {
    await expect(
      service.processSyncItem(item({ data: JSON.stringify({ color: '#000' }) })),
    ).rejects.toThrow('标签同步缺少名称');
    expect(service._markSyncInfoSynced).not.toHaveBeenCalled();
  });

  test('提醒不再走本地假同步：显式失败', async () => {
    await expect(
      service.processSyncItem(
        item({ entity_type: 'reminder', data: JSON.stringify({ title: '提醒' }) }),
      ),
    ).rejects.toThrow('暂不支持真实同步');
    expect(service._markSyncInfoSynced).not.toHaveBeenCalled();
    expect(mockApiClient.post).not.toHaveBeenCalled();
  });

  test('未知实体类型显式失败，不写本地 Realm', async () => {
    await expect(
      service.processSyncItem(item({ entity_type: 'note', operation: 'update' })),
    ).rejects.toThrow('暂不支持真实同步');
    expect(mockRealm.write).not.toHaveBeenCalled();
  });
});
