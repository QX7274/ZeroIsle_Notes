/**
 * NA-SYNC-19：同步失败明细读取。
 *
 * 验证 SyncInfo 与 OfflineQueue 合并、失败状态过滤、更新时间倒序、
 * 当前账号隔离与读取失败降级。
 */

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

jest.mock('../syncOwner', () => ({
  getCurrentSyncUserId: jest.fn(async () => 'user-1'),
  isOwnedByUser: (item, currentUserId) =>
    !currentUserId || !item.user_id || item.user_id === currentUserId,
}));

jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const realmService = require('../../database/realmService').default;
const { logService } = require('../../../utils/logService');
const { loadSyncFailures } = require('../syncFailureService');

const makeRealm = rows => ({
  objects: jest.fn(name => ({
    filtered: () => rows[name] || [],
  })),
});

const failure = (id, extra = {}) => ({
  _id: id,
  entity_id: `entity-${id}`,
  entity_type: 'Note',
  operation: 'update',
  status: 'failed',
  error: `error-${id}`,
  retry_count: 1,
  updated_at: new Date('2026-12-10T00:00:00Z'),
  user_id: 'user-1',
  ...extra,
});

describe('loadSyncFailures', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.getRealm.mockResolvedValue(makeRealm({}));
  });

  test('合并 SyncInfo 与 OfflineQueue，按更新时间倒序并保留总数', async () => {
    realmService.getRealm.mockResolvedValue(
      makeRealm({
        SyncInfo: [
          failure('sync-old', {
            entity_type: 'Reminder',
            operation: 'create',
            updated_at: new Date('2026-12-09T00:00:00Z'),
          }),
        ],
        OfflineQueue: [
          failure('queue-new', {
            updated_at: new Date('2026-12-10T01:00:00Z'),
          }),
          failure('queue-other-user', { user_id: 'user-2' }),
        ],
      }),
    );

    const result = await loadSyncFailures(10);

    expect(result.count).toBe(2);
    expect(result.items.map(item => item.id)).toEqual([
      'OfflineQueue:queue-new',
      'SyncInfo:sync-old',
    ]);
    expect(result.items[0]).toMatchObject({
      source: 'OfflineQueue',
      entityType: 'Note',
      operation: 'update',
      error: 'error-queue-new',
      retryCount: 1,
    });
  });

  test('limit 只裁剪明细，count 仍为失败总数', async () => {
    realmService.getRealm.mockResolvedValue(
      makeRealm({
        SyncInfo: [failure('a'), failure('b')],
        OfflineQueue: [failure('c')],
      }),
    );

    const result = await loadSyncFailures(2);

    expect(result.count).toBe(3);
    expect(result.items).toHaveLength(2);
  });

  test('Realm 读取失败时降级为空列表并记录告警', async () => {
    realmService.getRealm.mockRejectedValue(new Error('realm closed'));

    const result = await loadSyncFailures();

    expect(result).toEqual({ count: 0, items: [] });
    expect(logService.warn).toHaveBeenCalledWith(
      '读取同步失败明细失败',
      expect.any(Error),
    );
  });
});
