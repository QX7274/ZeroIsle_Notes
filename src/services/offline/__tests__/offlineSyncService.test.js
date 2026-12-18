const mockApiClient = {
  post: jest.fn(),
  get: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
};

const mockRealm = {
  write(callback) {
    callback();
  },
  objects: jest.fn(),
  objectForPrimaryKey: jest.fn(() => null),
  create: jest.fn((schemaName, data) => data),
};

const mockRealmService = {
  initialized: true,
  getRealm: jest.fn(async () => mockRealm),
};

const mockNetworkService = {
  isOnline: jest.fn(() => true),
};

const mockConfigService = {
  initialize: jest.fn(async () => undefined),
  getConfig: jest.fn(async () => ({ sync: { autoSync: false } })),
};

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: mockApiClient,
}));

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
}));

jest.mock('../../database/mongoDBAdapter', () => ({
  mongoDBService: {
    initialize: jest.fn(async () => undefined),
  },
}));

jest.mock('../../network/networkService', () => ({
  networkService: mockNetworkService,
}));

jest.mock('../../app/configService', () => ({
  configService: mockConfigService,
}));

const makeCollection = (items) => {
  const collection = [...items];
  collection.filtered = (query) => {
    if (query.includes('clientOpId') || query.includes('entity_type == $0')) {
      return makeCollection([]);
    }
    return makeCollection(collection);
  };
  collection.sorted = () => collection;
  return collection;
};

const { OfflineSyncService } = require('../offlineSyncService');
const { toServerNoteId } = require('../../notes/noteServerId');
const { resetServerTagCache } = require('../../notes/noteTags');
const { resetServerCategoryCache } = require('../../notes/noteCategory');

const TAG_ID = '33333333-3333-5333-8333-333333333333';

describe('OfflineSyncService Realm queue replay', () => {
  let service;
  let queueItem;

  beforeEach(() => {
    service = new OfflineSyncService();
    queueItem = {
      _id: 'queue-note-1',
      entity_id: 'note-1',
      entity_type: 'Note',
      operation: 'update',
      data: JSON.stringify({ _id: 'note-1', title: '本地标题', content: '本地内容' }),
      status: 'pending',
      retry_count: 0,
      created_at: new Date('2026-07-19T00:00:00.000Z'),
      updated_at: new Date('2026-07-19T00:00:00.000Z'),
      clientOpId: 'note-op-1',
      deviceId: 'device-1',
    };
    mockRealm.objects.mockImplementation(() => makeCollection([queueItem]));
    mockApiClient.post.mockReset();
    mockApiClient.get.mockReset();
    mockApiClient.put.mockReset();
    mockApiClient.patch.mockReset();
    mockApiClient.delete.mockReset();
    mockRealm.objectForPrimaryKey.mockReset();
    mockRealm.objectForPrimaryKey.mockReturnValue(null);
    resetServerTagCache();
    resetServerCategoryCache();
  });

  test('posts pending note mutations to the authenticated sync endpoint and acknowledges success', async () => {
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });

    const result = await service.processOfflineQueue();

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/sync/notes/',
      expect.objectContaining({
        notes: [expect.objectContaining({
          // 本地 ObjectId 必须映射为确定性 UUID，否则后端记 failed 而客户端假成功。
          _id: toServerNoteId('note-1'),
          id: toServerNoteId('note-1'),
          _operation: 'update',
          clientOpId: 'note-op-1',
          deviceId: 'device-1',
        })],
      }),
    );
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({ processed: 1, failed: 0, success: true });
  });

  test('detects pending Realm OfflineQueue items for automatic sync', async () => {
    await expect(service.hasPendingOfflineQueue()).resolves.toBe(true);
  });

  test('NA-ORG-08：队列里的本地分类 ObjectId 映射为服务端 UUID 的 category', async () => {
    const CATEGORY_ID = '22222222-2222-5222-8222-222222222222';
    queueItem.data = JSON.stringify({
      _id: 'note-1',
      title: '本地标题',
      content: '本地内容',
      category_id: '507f1f77bcf86cd799439011',
    });
    mockRealm.objectForPrimaryKey.mockImplementation((schema, id) =>
      schema === 'Category' && id === '507f1f77bcf86cd799439011'
        ? {name: '工作', color: '#2196F3', parent_id: null}
        : null,
    );
    mockApiClient.get.mockResolvedValue([{id: CATEGORY_ID, name: '工作'}]);
    mockApiClient.post.mockResolvedValue({success: true, data: {updated: 1}});

    const result = await service.processOfflineQueue();

    const sent = mockApiClient.post.mock.calls[0][1].notes[0];
    expect(sent.category).toBe(CATEGORY_ID);
    expect(sent.category_id).toBeUndefined();
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({processed: 1, failed: 0, success: true});
  });

  test('retryFailedItems resets exhausted failed items before syncing', async () => {
    const failedOffline = {
      _id: 'offline-failed-1',
      entity_id: 'note-2',
      entity_type: 'Note',
      operation: 'update',
      data: '{}',
      status: 'failed',
      retry_count: 3,
      updated_at: new Date(0),
    };
    const failedSyncInfo = {
      _id: 'syncinfo-failed-1',
      entity_id: 'tag-1',
      entity_type: 'Tag',
      operation: 'create',
      data: '{}',
      status: 'failed',
      retry_count: 3,
      updated_at: new Date(0),
    };
    mockRealm.objects.mockImplementation(schema =>
      makeCollection(
        schema === 'OfflineQueue'
          ? [failedOffline]
          : schema === 'SyncInfo'
            ? [failedSyncInfo]
            : []
      )
    );
    service.syncWithServer = jest.fn(async () => ({ success: true }));

    const result = await service.retryFailedItems();

    expect(failedOffline.status).toBe('pending');
    expect(failedOffline.retry_count).toBe(0);
    expect(failedOffline.error).toBe(null);
    expect(failedSyncInfo.status).toBe('pending');
    expect(failedSyncInfo.retry_count).toBe(0);
    expect(service.syncWithServer).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true });
  });

  test('retains a pending note mutation and increments retry metadata when the server fails', async () => {
    mockApiClient.post.mockRejectedValue(new Error('server unavailable'));
    service._backoffByRetryCount = jest.fn(async () => undefined);

    const result = await service.processOfflineQueue();

    expect(queueItem.status).toBe('pending');
    expect(queueItem.retry_count).toBe(1);
    expect(queueItem.error).toBe('server unavailable');
    expect(result).toMatchObject({ processed: 0, failed: 1, success: false });
  });

  test('partial=true 仍视为失败，队列项保持 pending，不标记已同步', async () => {
    mockApiClient.post.mockResolvedValue({
      success: false,
      partial: true,
      data: { failed: 1 },
      errors: [{ message: '1 条笔记同步失败' }],
    });

    const result = await service.processOfflineQueue();

    expect(queueItem.status).toBe('pending');
    expect(queueItem.retry_count).toBe(1);
    expect(result).toMatchObject({ processed: 0, failed: 1, success: false });
  });

  test('AUD-A-010：重放笔记前把标签名称解析为服务端 UUID', async () => {
    queueItem.data = JSON.stringify({
      _id: 'note-1',
      title: '本地标题',
      content: '本地内容',
      tags: ['工作'],
    });
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });
    mockApiClient.get.mockResolvedValue([{ id: TAG_ID, name: '工作' }]);

    const result = await service.processOfflineQueue();

    expect(mockApiClient.get).toHaveBeenCalledWith('/notes/tags/');
    expect(mockApiClient.post.mock.calls[0][1].notes[0].tags).toEqual([TAG_ID]);
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({ processed: 1, failed: 0 });
  });

  test('AUD-A-010：标签解析失败时保留队列项且不发送同步请求', async () => {
    queueItem.data = JSON.stringify({
      _id: 'note-1',
      title: '本地标题',
      content: '本地内容',
      tags: ['工作'],
    });
    mockApiClient.get.mockRejectedValue(new Error('tag service down'));
    service._backoffByRetryCount = jest.fn(async () => undefined);

    const result = await service.processOfflineQueue();

    expect(mockApiClient.post).not.toHaveBeenCalled();
    expect(queueItem.status).toBe('pending');
    expect(result).toMatchObject({ processed: 0, failed: 1 });
  });

  test('重放时携带 payload 的编辑时间，供服务端 latest 冲突判定', async () => {
    queueItem.data = JSON.stringify({
      _id: 'note-1',
      title: '本地标题',
      content: '本地内容',
      updated_at: '2026-07-18T12:00:00.000Z',
    });
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });

    await service.processOfflineQueue();

    // 必须是入队时的编辑时间，而不是重放时的 SYNCING 时间。
    expect(mockApiClient.post.mock.calls[0][1].notes[0].client_updated_at).toBe(
      '2026-07-18T12:00:00.000Z',
    );
  });

  test('历史队列的非法 updated_at 不阻断重放', async () => {
    queueItem.data = JSON.stringify({
      _id: 'note-1',
      title: '本地标题',
      content: '本地内容',
      updated_at: 'not-a-date',
    });
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });

    const result = await service.processOfflineQueue();

    expect(mockApiClient.post).toHaveBeenCalled();
    expect(mockApiClient.post.mock.calls[0][1].notes[0].client_updated_at).toBeUndefined();
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({ processed: 1, failed: 0 });
  });

  test('离线删除重放走 /sync/notes/ 的 delete 操作并清空队列', async () => {
    queueItem.operation = 'delete';
    queueItem.data = JSON.stringify({ _id: 'note-1' });
    mockApiClient.post.mockResolvedValue({ success: true, data: { deleted: 1 } });

    const result = await service.processOfflineQueue();

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/sync/notes/',
      expect.objectContaining({
        notes: [expect.objectContaining({
          _id: toServerNoteId('note-1'),
          id: toServerNoteId('note-1'),
          _operation: 'delete',
        })],
      }),
    );
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({ processed: 1, failed: 0, success: true });
  });

  test('服务端下行的 UUID 笔记重放时复用原 id，不再二次哈希', async () => {
    const serverId = '55555555-5555-5555-8555-555555555555';
    queueItem.entity_id = serverId;
    queueItem.data = JSON.stringify({
      _id: serverId,
      title: '下行笔记',
      content: '内容',
      metadata: JSON.stringify({ server_id: serverId }),
    });
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });

    const result = await service.processOfflineQueue();

    const sent = mockApiClient.post.mock.calls[0][1].notes[0];
    expect(sent._id).toBe(serverId);
    expect(sent.id).toBe(serverId);
    // 旧实现会对 UUID 再做一次 SHA1，服务端会收到另一条重复笔记。
    expect(sent._id).not.toBe(toServerNoteId(serverId));
    expect(result).toMatchObject({ processed: 1, failed: 0, success: true });
  });

  test('重放附件上传：写回 URL、替换本地 URI 并把队列标记完成', async () => {
    class TestFormData {
      constructor() {
        this._parts = [];
      }
      append(key, value) {
        this._parts.push([key, value]);
      }
    }
    global.FormData = TestFormData;

    const noteId = 'note-att-1';
    const localUri = 'file:///tmp/离线插图.png';
    const serverId = '44444444-4444-5444-8444-444444444444';
    const note = {
      _id: noteId,
      title: '离线笔记',
      content: `正文 ![](${localUri})`,
      attachments: [],
      metadata: JSON.stringify({ server_id: serverId }),
      is_synced: false,
    };
    mockRealm.objectForPrimaryKey.mockReturnValue(note);
    mockApiClient.put.mockResolvedValue({ data: {} });
    mockApiClient.post.mockResolvedValue({
      id: 'attachment-9',
      file_name: '离线插图.png',
      file_type: 'image/png',
      file_size: 32,
      file: 'https://cdn.example.com/attachment-9',
    });

    queueItem.entity_id = noteId;
    queueItem.entity_type = 'attachment';
    queueItem.operation = 'upload';
    queueItem.data = JSON.stringify({
      noteId,
      fileUri: localUri,
      fileName: '离线插图.png',
      mimeType: 'image/png',
      replaceUri: localUri,
    });

    const result = await service.processOfflineQueue();

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/notes/attachments/',
      expect.any(TestFormData),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Content-Type': 'multipart/form-data' }),
      }),
    );
    const formData = mockApiClient.post.mock.calls[0][1];
    const notePart = formData._parts.find(part => part[0] === 'note');
    expect(notePart[1]).toBe(serverId);
    expect(note.attachments[0]).toMatchObject({
      name: '离线插图.png',
      type: 'image/png',
      url: 'https://cdn.example.com/attachment-9',
      local_path: localUri,
    });
    expect(note.content).toContain('https://cdn.example.com/attachment-9');
    expect(queueItem.status).toBe('synced');
    expect(result).toMatchObject({ processed: 1, failed: 0 });
    // 附件重放后只补笔记队列快照，不立即 PUT：
    // PUT 会刷新服务端 updated_at，使快照重放被判为冲突而丢掉结构化字段。
    expect(mockApiClient.put).not.toHaveBeenCalled();
  });

  describe('NA-SYNC-14 注释离线重放', () => {
    const serverAnnotationId = 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';
    const makeQueueItem = overrides => ({
      _id: 'queue-annotation-1',
      entity_id: '',
      entity_type: 'annotation',
      operation: 'create',
      data: '{}',
      status: 'pending',
      retry_count: 0,
      created_at: new Date('2026-07-19T00:00:00.000Z'),
      updated_at: new Date('2026-07-19T00:00:00.000Z'),
      ...overrides,
    });

    test('create 把本地笔记 id 映射为 UUID，并转换 snake_case 字段', async () => {
      const item = makeQueueItem({
        entity_id: 'local-ann-1',
        data: JSON.stringify({
          id: 'local-ann-1',
          note_id: 'note-1',
          page: 2,
          type: 'highlight',
          content: '重点',
          position: { x: 1, y: 2 },
          pathData: { points: [1, 2] },
          color: '#ffcc00',
          strokeWidth: 2,
        }),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([item]));
      mockApiClient.post.mockResolvedValue({
        id: serverAnnotationId,
        note: toServerNoteId('note-1'),
        page: 2,
        type: 'highlight',
        content: '重点',
      });

      const result = await service.processOfflineQueue();

      expect(mockApiClient.post).toHaveBeenCalledWith('/notes/annotations/', {
        note: toServerNoteId('note-1'),
        page: 2,
        type: 'highlight',
        content: '重点',
        position: { x: 1, y: 2 },
        path_data: { points: [1, 2] },
        color: '#ffcc00',
        stroke_width: 2,
      });
      expect(item.status).toBe('synced');
      expect(result).toMatchObject({ processed: 1, failed: 0, success: true });
    });

    test('update 对服务端 UUID 注释走 PATCH，只提交改过的字段', async () => {
      const serverId = 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb';
      const item = makeQueueItem({
        entity_id: serverId,
        operation: 'update',
        data: JSON.stringify({ id: serverId, content: '改过的注释' }),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([item]));
      mockApiClient.patch.mockResolvedValue({ id: serverId });

      const result = await service.processOfflineQueue();

      expect(mockApiClient.patch).toHaveBeenCalledWith(
        `/notes/annotations/${serverId}/`,
        { content: '改过的注释' },
      );
      expect(item.status).toBe('synced');
      expect(result).toMatchObject({ processed: 1, failed: 0 });
    });

    test('本地 create 之后的 update 合并为一次创建，不 PATCH 本地 id', async () => {
      const localId = 'local-ann-3';
      const createItem = makeQueueItem({
        entity_id: localId,
        data: JSON.stringify({
          id: localId,
          note_id: 'note-1',
          page: 1,
          type: 'text',
          content: '旧内容',
        }),
      });
      const updateItem = makeQueueItem({
        _id: 'queue-annotation-2',
        entity_id: localId,
        operation: 'update',
        created_at: new Date('2026-07-19T01:00:00.000Z'),
        data: JSON.stringify({ id: localId, content: '新内容' }),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([createItem, updateItem]));
      mockApiClient.post.mockResolvedValue({
        id: serverAnnotationId,
        note: toServerNoteId('note-1'),
        page: 1,
        type: 'text',
        content: '新内容',
      });

      const result = await service.processOfflineQueue();

      expect(mockApiClient.patch).not.toHaveBeenCalled();
      expect(mockApiClient.post).toHaveBeenCalledTimes(1);
      expect(mockApiClient.post.mock.calls[0][1].content).toBe('新内容');
      expect(updateItem.status).toBe('synced');
      expect(createItem.status).toBe('synced');
      expect(result).toMatchObject({ processed: 2, failed: 0 });
    });

    test('删除从未上行的本地注释不请求服务端，也不伪装成服务端删除', async () => {
      const item = makeQueueItem({
        entity_id: 'local-ann-4',
        operation: 'delete',
        data: JSON.stringify({ id: 'local-ann-4' }),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([item]));

      const result = await service.processOfflineQueue();

      expect(mockApiClient.delete).not.toHaveBeenCalled();
      expect(item.status).toBe('synced');
      expect(result).toMatchObject({ processed: 1, failed: 0 });
    });

    test('batch_create 逐条转换字段并调用批量接口', async () => {
      const item = makeQueueItem({
        entity_id: 'note-1',
        operation: 'batch_create',
        data: JSON.stringify([
          { id: 'local-a', note_id: 'note-1', page: 1, type: 'text', content: 'a' },
          { id: 'local-b', note_id: 'note-1', page: 1, type: 'shape', content: 'b' },
        ]),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([item]));
      mockApiClient.post.mockResolvedValue({
        created: [
          { id: 'cccccccc-cccc-5ccc-8ccc-cccccccccccc' },
          { id: 'dddddddd-dddd-5ddd-8ddd-dddddddddddd' },
        ],
      });

      const result = await service.processOfflineQueue();

      expect(mockApiClient.post).toHaveBeenCalledWith('/notes/annotations/batch/', {
        annotations: [
          {
            note: toServerNoteId('note-1'),
            page: 1,
            type: 'text',
            content: 'a',
          },
          {
            note: toServerNoteId('note-1'),
            page: 1,
            type: 'shape',
            content: 'b',
          },
        ],
      });
      expect(item.status).toBe('synced');
      expect(result).toMatchObject({ processed: 1, failed: 0 });
    });

    test('缺少必填字段时保留队列并失败，不标记已同步', async () => {
      const item = makeQueueItem({
        entity_id: 'local-ann-5',
        data: JSON.stringify({ id: 'local-ann-5', note_id: 'note-1', page: 1 }),
      });
      mockRealm.objects.mockImplementation(() => makeCollection([item]));
      service._backoffByRetryCount = jest.fn(async () => undefined);

      const result = await service.processOfflineQueue();

      expect(mockApiClient.post).not.toHaveBeenCalled();
      expect(item.status).toBe('pending');
      expect(item.retry_count).toBe(1);
      expect(result).toMatchObject({ processed: 0, failed: 1, success: false });
    });
  });
});
