/**
 * syncManager 兼容层测试
 * 旧实现把本地 Realm 当服务端（假同步），现全部委托给真实 syncService。
 * 覆盖：初始化/全量同步/离线队列/下行拉取/按集合方法/废弃接口不崩溃。
 */

jest.mock('../syncService', () => ({
  __esModule: true,
  default: {
    initialize: jest.fn(() => Promise.resolve()),
    sync: jest.fn(() => Promise.resolve({ success: true })),
    processOfflineQueue: jest.fn(() => Promise.resolve({ processed: 0, success: true })),
    pullChanges: jest.fn(() => Promise.resolve({ success: true, count: 0 })),
    setRetryOptions: jest.fn(() => ({ maxRetries: 3 })),
    cancelPendingRetries: jest.fn(() => 0),
  },
}));

jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const syncService = require('../syncService').default;
const { logService } = require('../../../utils/logService');
const { SyncManager } = require('../syncManager');

describe('syncManager 兼容层', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('initialize 委托 syncService', async () => {
    const manager = new SyncManager();
    await manager.initialize();
    expect(syncService.initialize).toHaveBeenCalledTimes(1);
  });

  it('syncAll 委托真实 sync 且记录废弃告警', async () => {
    const manager = new SyncManager();
    const result = await manager.syncAll();

    expect(syncService.sync).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true });
    expect(logService.warn).toHaveBeenCalledWith(expect.stringContaining('syncManager 已废弃'));
  });

  it('syncPendingOperations 委托 processOfflineQueue', async () => {
    const manager = new SyncManager();
    const result = await manager.syncPendingOperations();

    expect(syncService.processOfflineQueue).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 0, success: true });
  });

  it('pullFromServer 委托 pullChanges（真实游标拉取）', async () => {
    const manager = new SyncManager();
    const result = await manager.pullFromServer();

    expect(syncService.pullChanges).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true, count: 0 });
  });

  it.each(['syncNotes', 'syncTags', 'syncCategories', 'syncSettings'])(
    '%s 不做本地假写，统一走真实 sync',
    async method => {
      const manager = new SyncManager();
      await manager[method]();

      expect(syncService.sync).toHaveBeenCalledTimes(1);
    },
  );

  it('废弃接口保留且不抛错', () => {
    const manager = new SyncManager();

    expect(() => manager.setRetryOptions({ maxRetries: 3 })).not.toThrow();
    expect(syncService.setRetryOptions).toHaveBeenCalledWith({ maxRetries: 3 });
    expect(manager.cancelPendingRetries()).toBe(0);
    expect(syncService.cancelPendingRetries).toHaveBeenCalledTimes(1);
    expect(() => manager.setClientResetRecoveryOptions({})).not.toThrow();
    expect(manager.getClientResetState()).toBeNull();
  });

  it('离线/失败错误会原样向上抛出，不吞成成功', async () => {
    syncService.sync.mockRejectedValueOnce(new Error('网络离线，无法同步'));
    const manager = new SyncManager();

    await expect(manager.syncAll()).rejects.toThrow('网络离线，无法同步');
  });
});
