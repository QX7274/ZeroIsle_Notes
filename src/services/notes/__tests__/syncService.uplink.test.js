/**
 * src/services/notes/syncService.js 的废弃桩行为测试。
 *
 * 重点保证：
 * 1. 推笔记统一走 noteUplink.pushNote（不自造/随机化服务端 id，本地 _id 原样透传）；
 * 2. 任何失败都不能伪造 success:true（返回值带真实错误，pullNotes 直接 reject）；
 * 3. 离线/并发等前置条件如实抛错。
 */
jest.mock('../noteUplink', () => ({ pushNote: jest.fn() }));

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    initialize: jest.fn().mockResolvedValue(undefined),
    getRealm: jest.fn(),
  },
}));

jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn() },
}));

jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const realmService = require('../../database/realmService').default;
const { networkService } = require('../../network/networkService');
const { pushNote } = require('../noteUplink');
const mod = require('../syncService');
const syncService = mod.syncService || mod.default || mod;

const makeRealm = notes => ({
  objects: jest.fn(() => ({
    filtered: jest.fn(() => notes),
  })),
});

describe('notes/syncService（deprecated shim）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
    realmService.initialize.mockResolvedValue(undefined);
    syncService.initialized = false;
    syncService.initializationPromise = null;
    syncService.isSyncing = false;
    syncService.lastSyncTime = null;
  });

  test('syncNotes 委托 noteUplink.pushNote，且本地 id 原样透传（不被替换）', async () => {
    const note = {
      _id: '507f1f77bcf86cd799439011',
      title: '标题',
      content: '正文',
      is_favorite: true,
      metadata: {},
    };
    realmService.getRealm.mockResolvedValue(makeRealm([note]));
    pushNote.mockResolvedValue({ pushed: true, serverId: 'derived-uuid' });

    const res = await syncService.syncNotes();

    expect(pushNote).toHaveBeenCalledTimes(1);
    const [pushedNote, pushedRealm] = pushNote.mock.calls[0];
    // 本地 ObjectId 原样传给 noteUplink（由它做确定性 UUID 派生，本模块不生成 id）
    expect(pushedNote._id).toBe('507f1f77bcf86cd799439011');
    expect(pushedNote.title).toBe('标题');
    expect(pushedNote.content).toBe('正文');
    expect(pushedNote.id).toBeUndefined();
    expect(pushedRealm).toBeDefined();

    expect(res.success).toBe(true);
    expect(res.syncedCount).toBe(1);
    expect(res.failedCount).toBe(0);
  });

  test('push 失败时不伪造成功：success=false 且保留真实错误', async () => {
    const note = { _id: 'local-1', title: 't', content: 'c', metadata: {} };
    realmService.getRealm.mockResolvedValue(makeRealm([note]));
    pushNote.mockRejectedValue(new Error('boom-500'));

    const res = await syncService.syncNotes();

    expect(res.success).toBe(false);
    expect(res.syncedCount).toBe(0);
    expect(res.failedCount).toBe(1);
    expect(res.details[0].pushed).toBe(false);
    expect(res.details[0].error).toBeInstanceOf(Error);
    expect(res.details[0].error.message).toBe('boom-500');
  });

  test('部分失败：success=false，成功/失败计数如实', async () => {
    const notes = [
      { _id: 'a', title: 'A', content: '', metadata: {} },
      { _id: 'b', title: 'B', content: '', metadata: {} },
    ];
    realmService.getRealm.mockResolvedValue(makeRealm(notes));
    pushNote
      .mockResolvedValueOnce({ pushed: true, serverId: 'sid-a' })
      .mockRejectedValueOnce(new Error('net'));

    const res = await syncService.syncNotes();

    expect(res.success).toBe(false);
    expect(res.syncedCount).toBe(1);
    expect(res.failedCount).toBe(1);
  });

  test('无待同步笔记时返回诚实的空结果', async () => {
    realmService.getRealm.mockResolvedValue(makeRealm([]));

    const res = await syncService.syncNotes();

    expect(pushNote).not.toHaveBeenCalled();
    expect(res.success).toBe(true);
    expect(res.syncedCount).toBe(0);
  });

  test('离线时 syncNotes 直接抛错', async () => {
    networkService.isOnline.mockReturnValue(false);
    await expect(syncService.syncNotes()).rejects.toThrow('离线模式无法同步');
    expect(pushNote).not.toHaveBeenCalled();
  });

  test('pullNotes 显式 reject，不再返回假成功', async () => {
    await expect(syncService.pullNotes()).rejects.toThrow(/废弃/);
  });
});
