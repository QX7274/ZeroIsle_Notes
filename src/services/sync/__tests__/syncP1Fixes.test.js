/**
 * Wave 3 F 域 P1 契约：
 * F-004 拉取 pending 集合字段；F-005 关闭自动同步；
 * F-006 清空覆盖全部状态 + SyncInfo + apiClient 队列；
 * F-007 离线操作记录/过滤 owner；F-008 备份按 owner 导出并合并恢复。
 */
const fs = require('fs');
const path = require('path');

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    findById: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    initialize: jest.fn(),
    update: jest.fn(),
  },
}));

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn(), clearOfflineQueue: jest.fn() },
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

jest.mock('../../../redux/store', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(() => ({ auth: { user: { id: 'owner-1' } } })),
  },
}));

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

const methodBlock = (source, methodName) => {
  // 只匹配方法定义（async xxx(），不要匹配 await this.xxx( 调用点。
  const start = source.indexOf(`async ${methodName}(`);
  if (start === -1) {
    return '';
  }
  const next = source.indexOf('\n  async ', start + methodName.length);
  return source.slice(start, next === -1 ? undefined : next);
};

describe('F 域 P1 静态契约', () => {
  const syncServiceSource = read('../syncService.js');
  const offlineSyncSource = read('../../offline/offlineSyncService.js');
  const syncSettingsScreen = read('../../../screens/settings/SyncSettingsScreen.js');
  const autoBackup = read('../../backup/autoBackupService.js');

  test('AUD-F-004：pullChanges 使用 entity_type/entity_id 建 pending 集合', () => {
    const pullBlock = methodBlock(syncServiceSource, 'pullChanges');
    expect(pullBlock).toContain('op?.entity_type || op?.collection');
    expect(pullBlock).toContain('op?.entity_id || op?.document_id');
    expect(pullBlock).not.toContain('map(op => op.document_id)');
  });

  test('AUD-F-005：关闭自动同步改用 setAutoSyncInterval(0)', () => {
    expect(syncSettingsScreen).toContain('syncService.setAutoSyncInterval(0)');
    expect(syncSettingsScreen).not.toContain('syncService.stopAutoSync()');
  });

  test('AUD-F-006：清空离线数据覆盖 SyncInfo 与 apiClient 队列', () => {
    const clearBlock = methodBlock(syncServiceSource, 'clearOfflineQueue');
    expect(clearBlock).toContain("find('OfflineQueue', {})");
    expect(clearBlock).toContain("find('SyncInfo', {})");
    expect(clearBlock).toContain('apiClient.clearOfflineQueue');
    expect(clearBlock).toContain('clearSyncQueue');
    expect(clearBlock).not.toContain("status: 'pending'");
  });

  test('AUD-F-007：离线操作写入真实 owner，并在重放时过滤', () => {
    const addBlock = methodBlock(syncServiceSource, 'addOfflineOperation');
    expect(addBlock).toContain('getCurrentSyncUserId()');
    expect(addBlock).toContain('user_id: currentUserId');
    expect(syncServiceSource).toContain('isOwnedByUser(operation, currentUserId)');

    const addToQueueBlock = methodBlock(offlineSyncSource, 'addToSyncQueue');
    expect(addToQueueBlock).toContain('getCurrentSyncUserId()');
    expect(addToQueueBlock).toContain('user_id: ownerId');
    expect(offlineSyncSource).toContain('isOwnedByUser(item, currentUserId)');
  });

  test('AUD-F-008：备份按 owner 导出、恢复合并且包含离线队列', () => {
    const exportNotesBlock = methodBlock(autoBackup, 'exportNotes');
    expect(exportNotesBlock).toContain('isOwnedByUser(note, currentUserId)');

    const restoreNotesBlock = methodBlock(autoBackup, 'restoreNotes');
    expect(restoreNotesBlock).not.toContain('realm.delete(existingNotes)');
    expect(restoreNotesBlock).toContain("'modified'");

    expect(autoBackup).toContain('exportOfflineQueue');
    expect(autoBackup).toContain('restoreOfflineQueue');
    expect(autoBackup).toContain('BACKUP_EXCLUDED_SETTING_KEYS');
    expect(autoBackup).toContain("version: '1.1.0'");
  });
});

describe('syncService.processOfflineQueue owner 隔离', () => {
  const realmService = require('../../database/realmService').default;
  const apiClient = require('../../api/apiClient').default;
  const syncService = require('../syncService');

  beforeEach(() => {
    jest.clearAllMocks();
    syncService.offlineQueue = [];
    syncService.isSyncing = false;
  });

  afterEach(() => {
    syncService.offlineQueue = [];
  });

  test('其他账号的待同步操作被跳过，不进入上行请求', async () => {
    syncService.offlineQueue = ['op-other', 'op-mine'];
    realmService.findById.mockImplementation(async (schema, id) => {
      if (schema === 'Note') {
        return null;
      }
      if (id === 'op-other') {
        return {
          _id: 'op-other',
          entity_type: 'Note',
          entity_id: 'note-other',
          status: 'pending',
          user_id: 'owner-2',
          operation: 'update',
          data: JSON.stringify({ title: '别人的笔记' }),
        };
      }
      return {
        _id: 'op-mine',
        entity_type: 'Note',
        entity_id: 'note-mine',
        status: 'pending',
        user_id: 'owner-1',
        operation: 'update',
        data: JSON.stringify({ title: '我的笔记' }),
      };
    });
    apiClient.post.mockResolvedValue({
      success: true,
      data: { created: 0, updated: 1, failed: 0, conflicts: 0, details: [] },
    });

    const result = await syncService.processOfflineQueue();

    expect(result.skipped).toBe(1);
    const payload = apiClient.post.mock.calls[0][1];
    expect(payload.notes).toHaveLength(1);
    expect(payload.notes[0].title).toBe('我的笔记');
  });
});
