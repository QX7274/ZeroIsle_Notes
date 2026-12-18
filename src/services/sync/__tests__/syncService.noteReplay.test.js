/**
 * 回归 AUD-F-001（服务层）：`/sync/notes/` 返回 success:true 但带 failed 明细时，
 * 失败项必须留在 OfflineQueue，不能被标记 synced。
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

const SERVER_ID_1 = '11111111-1111-5111-8111-111111111111';
const LOCAL_ID_2 = '507f1f77bcf86cd799439099';
const TAG_ID = '33333333-3333-5333-8333-333333333333';

const makeOperations = () => ({
  'op-1': {
    _id: 'op-1',
    entity_type: 'Note',
    entity_id: 'local-1',
    operation: 'update',
    status: 'pending',
    data: JSON.stringify({ title: 'A', content: 'a' }),
  },
  'op-2': {
    _id: 'op-2',
    entity_type: 'Note',
    entity_id: LOCAL_ID_2,
    operation: 'update',
    status: 'pending',
    data: JSON.stringify({ title: 'B', content: 'b' }),
  },
});

describe('syncService.processOfflineQueue（笔记失败不误标）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTagCache();
    resetServerCategoryCache();
    syncService.offlineQueue = [];
    syncService.isSyncing = false;
  });

  test('failed 明细对应的队列项保留为 failed，成功项才 synced', async () => {
    const operations = makeOperations();
    realmService.findById.mockImplementation(async (schema, id) => {
      if (schema === 'Note') {
        if (id === 'local-1') {
          return { _id: 'local-1', metadata: JSON.stringify({ server_id: SERVER_ID_1 }) };
        }
        return null;
      }
      return operations[id] || null;
    });
    realmService.update.mockResolvedValue(true);

    apiClient.post.mockResolvedValue({
      success: true,
      data: {
        created: 0,
        updated: 1,
        failed: 1,
        conflicts: 0,
        details: [
          { id: SERVER_ID_1, status: 'processed', conflict: false },
          { id: toServerNoteId(LOCAL_ID_2), status: 'failed', error: '服务端拒绝' },
        ],
      },
    });

    syncService.offlineQueue = ['op-1', 'op-2'];
    const result = await syncService.processOfflineQueue();

    // 请求里发的是服务端可接受的 UUID
    const payload = apiClient.post.mock.calls[0][1];
    expect(payload.notes.map(note => note._id)).toEqual([
      SERVER_ID_1,
      toServerNoteId(LOCAL_ID_2),
    ]);

    // 成功项：synced；失败项：failed + retry_count
    expect(realmService.update).toHaveBeenCalledWith(
      'OfflineQueue',
      'op-1',
      expect.objectContaining({ status: 'synced' }),
    );
    expect(realmService.update).toHaveBeenCalledWith(
      'OfflineQueue',
      'op-2',
      expect.objectContaining({ status: 'failed', error: '服务端拒绝' }),
    );
    expect(realmService.update).not.toHaveBeenCalledWith(
      'OfflineQueue',
      'op-2',
      expect.objectContaining({ status: 'synced' }),
    );

    expect(result.processed).toBe(1);
    expect(result.failed).toBe(1);
    // 失败项仍在内存队列中等待下次重放
    expect(syncService.offlineQueue).toEqual(['op-2']);
  });

  test('只有 failed 计数、没有明细时不允许任何项被标记 synced', async () => {
    const operations = makeOperations();
    realmService.findById.mockImplementation(async (schema, id) =>
      schema === 'Note' ? null : operations[id] || null,
    );
    realmService.update.mockResolvedValue(true);

    apiClient.post.mockResolvedValue({
      success: true,
      data: { failed: 2, conflicts: 0, details: [] },
    });

    syncService.offlineQueue = ['op-1', 'op-2'];
    const result = await syncService.processOfflineQueue();

    expect(result.processed).toBe(0);
    expect(result.failed).toBe(2);
    expect(syncService.offlineQueue).toEqual(['op-1', 'op-2']);
    expect(realmService.update).not.toHaveBeenCalledWith(
      'OfflineQueue',
      expect.any(String),
      expect.objectContaining({ status: 'synced' }),
    );
  });

  test('服务端 conflict_ignored 标记为 conflict，不再自动重试', async () => {
    const operations = makeOperations();
    realmService.findById.mockImplementation(async (schema, id) => {
      if (schema === 'Note') {
        return id === 'local-1'
          ? { _id: 'local-1', metadata: JSON.stringify({ server_id: SERVER_ID_1 }) }
          : null;
      }
      return operations[id] || null;
    });
    realmService.update.mockResolvedValue(true);
    apiClient.post.mockResolvedValue({
      success: true,
      data: {
        failed: 0,
        conflicts: 1,
        details: [
          { id: SERVER_ID_1, status: 'conflict_ignored', conflict: true, reason: 'server_wins' },
          { id: toServerNoteId(LOCAL_ID_2), status: 'processed', conflict: false },
        ],
      },
    });

    syncService.offlineQueue = ['op-1', 'op-2'];
    const result = await syncService.processOfflineQueue();

    expect(realmService.update).toHaveBeenCalledWith(
      'OfflineQueue',
      'op-1',
      expect.objectContaining({ status: 'conflict' }),
    );
    expect(result.processed).toBe(1);
    expect(syncService.offlineQueue).toEqual([]);
  });

  test('AUD-A-010：笔记队列重放前把标签名称解析为服务端 UUID', async () => {
    const operations = {
      'op-tag': {
        _id: 'op-tag',
        entity_type: 'Note',
        entity_id: 'local-1',
        operation: 'update',
        status: 'pending',
        data: JSON.stringify({ title: 'A', content: 'a', tags: ['工作'] }),
      },
    };
    realmService.findById.mockImplementation(async (schema, id) =>
      schema === 'Note'
        ? { _id: 'local-1', metadata: JSON.stringify({ server_id: SERVER_ID_1 }) }
        : operations[id] || null,
    );
    realmService.update.mockResolvedValue(true);
    apiClient.get.mockResolvedValue([{ id: TAG_ID, name: '工作' }]);
    apiClient.post.mockResolvedValue({
      success: true,
      data: {
        failed: 0,
        conflicts: 0,
        details: [{ id: SERVER_ID_1, status: 'processed', conflict: false }],
      },
    });

    syncService.offlineQueue = ['op-tag'];
    const result = await syncService.processOfflineQueue();

    expect(apiClient.get).toHaveBeenCalledWith('/notes/tags/');
    expect(apiClient.post.mock.calls[0][1].notes[0].tags).toEqual([TAG_ID]);
    expect(result.processed).toBe(1);
    expect(syncService.offlineQueue).toEqual([]);
  });

  test('AUD-A-010：标签解析失败时队列项保留，不发送笔记同步请求', async () => {
    const operations = {
      'op-tag-fail': {
        _id: 'op-tag-fail',
        entity_type: 'Note',
        entity_id: 'local-1',
        operation: 'update',
        status: 'pending',
        data: JSON.stringify({ title: 'A', content: 'a', tags: ['工作'] }),
      },
    };
    realmService.findById.mockImplementation(async (schema, id) =>
      schema === 'Note'
        ? { _id: 'local-1', metadata: JSON.stringify({ server_id: SERVER_ID_1 }) }
        : operations[id] || null,
    );
    realmService.update.mockResolvedValue(true);
    apiClient.get.mockRejectedValue(new Error('tag service down'));

    syncService.offlineQueue = ['op-tag-fail'];
    const result = await syncService.processOfflineQueue();

    expect(apiClient.post).not.toHaveBeenCalled();
    expect(result.failed).toBe(1);
    expect(result.processed).toBe(0);
    expect(syncService.offlineQueue).toEqual(['op-tag-fail']);
  });

  test('NA-ORG-08：队列里的本地分类 ObjectId 映射为服务端 UUID 的 category', async () => {
    const LOCAL_CATEGORY_ID = '507f1f77bcf86cd799439011';
    const CATEGORY_ID = '22222222-2222-5222-8222-222222222222';
    const operations = {
      'op-cat': {
        _id: 'op-cat',
        entity_type: 'Note',
        entity_id: 'local-1',
        operation: 'update',
        status: 'pending',
        data: JSON.stringify({
          title: 'A',
          content: 'a',
          category_id: LOCAL_CATEGORY_ID,
        }),
      },
    };
    realmService.findById.mockImplementation(async (schema, id) =>
      schema === 'Note'
        ? { _id: 'local-1', metadata: JSON.stringify({ server_id: SERVER_ID_1 }) }
        : operations[id] || null,
    );
    realmService.getRealm.mockResolvedValue({
      objectForPrimaryKey: jest.fn((schema, id) =>
        schema === 'Category' && id === LOCAL_CATEGORY_ID
          ? { name: '工作', color: '#2196F3', parent_id: null }
          : null,
      ),
    });
    realmService.update.mockResolvedValue(true);
    apiClient.get.mockResolvedValue([{ id: CATEGORY_ID, name: '工作' }]);
    apiClient.post.mockResolvedValue({
      success: true,
      data: {
        failed: 0,
        conflicts: 0,
        details: [{ id: SERVER_ID_1, status: 'processed', conflict: false }],
      },
    });

    syncService.offlineQueue = ['op-cat'];
    const result = await syncService.processOfflineQueue();

    const sent = apiClient.post.mock.calls[0][1].notes[0];
    expect(sent.category).toBe(CATEGORY_ID);
    expect(sent.category_id).toBeUndefined();
    expect(result.processed).toBe(1);
    expect(syncService.offlineQueue).toEqual([]);
  });
});
