/**
 * RISK-SYNC-RECOVER-001：离线队列重放接入可取消退避重试。
 * - 可重试网络错误按配置重试并最终成功；
 * - 不可重试认证错误立即失败、不重复请求；
 * - setRetryOptions / cancelPendingRetries 透传可用。
 */
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    findById: jest.fn(),
    update: jest.fn(),
    getRealm: jest.fn(),
  },
}));

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
}));

jest.mock('../../network/networkService', () => ({
  networkService: {
    isOnline: jest.fn(() => true),
    addListener: jest.fn(),
    checkConnection: jest.fn(),
  },
}));

jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../utils/eventEmitter', () => ({
  eventEmitter: { emit: jest.fn(), on: jest.fn(), off: jest.fn() },
}));

jest.mock('../../notes/notePull', () => ({ pullNotes: jest.fn() }));

const realmService = require('../../database/realmService').default;
const apiClient = require('../../api/apiClient').default;
const { toServerNoteId } = require('../../notes/noteUplink');
const { resetServerTagCache } = require('../../notes/noteTags');
const { resetServerCategoryCache } = require('../../notes/noteCategory');
const syncService = require('../syncService');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);

const setupOneOperation = () => {
  const op = {
    _id: 'op-retry',
    entity_type: 'Note',
    entity_id: LOCAL_ID,
    operation: 'update',
    status: 'pending',
    data: JSON.stringify({ title: 'A', content: 'a' }),
  };
  realmService.findById.mockImplementation(async (schema, id) =>
    schema === 'Note' ? null : id === 'op-retry' ? op : null,
  );
  realmService.update.mockResolvedValue(true);
  syncService.offlineQueue = ['op-retry'];
};

describe('syncService 重试控制接线', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTagCache();
    resetServerCategoryCache();
    syncService.offlineQueue = [];
    syncService.setRetryOptions({ maxRetries: 1, baseMs: 1, maxMs: 5, jitter: 0 });
  });

  test('网络错误重试后成功，队列项标为 synced', async () => {
    setupOneOperation();
    apiClient.post
      .mockRejectedValueOnce(Object.assign(new Error('network down'), { isNetworkError: true }))
      .mockResolvedValueOnce({
        success: true,
        data: {
          failed: 0,
          conflicts: 0,
          details: [{ id: SERVER_ID, status: 'processed', conflict: false }],
        },
      });

    const result = await syncService.processOfflineQueue();

    expect(apiClient.post).toHaveBeenCalledTimes(2);
    expect(result.processed).toBe(1);
    expect(result.failed).toBe(0);
    expect(realmService.update).toHaveBeenCalledWith(
      'OfflineQueue',
      'op-retry',
      expect.objectContaining({ status: 'synced' }),
    );
  });

  test('不可重试的认证错误不重复请求并标记 failed', async () => {
    setupOneOperation();
    apiClient.post.mockRejectedValue({
      message: 'Unauthorized',
      response: { status: 401 },
    });

    const result = await syncService.processOfflineQueue();

    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(result.failed).toBe(1);
    expect(result.processed).toBe(0);
    expect(realmService.update).toHaveBeenCalledWith(
      'OfflineQueue',
      'op-retry',
      expect.objectContaining({ status: 'failed' }),
    );
  });

  test('setRetryOptions 返回合并参数，无活动重试时 cancel 返回 0', () => {
    expect(syncService.setRetryOptions({ maxRetries: 3, baseMs: 10 })).toEqual(
      expect.objectContaining({ maxRetries: 3, baseMs: 10 }),
    );
    expect(syncService.cancelPendingRetries()).toBe(0);
  });
});
