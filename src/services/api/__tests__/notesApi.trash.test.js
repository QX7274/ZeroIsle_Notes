/**
 * 回收站客户端契约（NA-HOME-07）：
 * - getDeletedNotes 只返回当前账号的软删除笔记，按删除时间倒序；
 * - syncTrashFromServer 补建其它设备删除的本地占位，并清理服务端已消失的占位；
 * - restoreNote 在线先恢复服务端，再本地恢复 + 入离线队列；
 * - permanentlyDeleteNote 服务端 purge + 本地移除；离线时保留 permanent_delete 队列；
 * - emptyTrash 逐条彻底删除并汇总失败。
 */

const stores = {
  Note: new Map(),
  OfflineQueue: new Map(),
  SearchIndex: new Map(),
};

const makeCollection = values => {
  const collection = [...values];

  collection.filtered = (query, ...args) => {
    let result = [...collection];
    if (query.includes('is_deleted == true')) {
      result = result.filter(item => item.is_deleted === true);
    }
    if (query.includes('is_deleted == false')) {
      result = result.filter(item => item.is_deleted === false || item.is_deleted == null);
    }
    if (query.includes('user_id == $0')) {
      result = result.filter(
        item =>
          item.user_id === args[0] ||
          item.user_id == null ||
          item.user_id === '',
      );
    }
    if (query.includes('entity_id == $0')) {
      result = result.filter(item => item.entity_id === args[0]);
    }
    if (query.includes('entity_type == $1')) {
      result = result.filter(item => item.entity_type === args[1]);
    }
    return makeCollection(result);
  };

  return collection;
};

const realm = {
  write(callback) {
    callback();
  },
  create(schemaName, data) {
    const key = data._id || data.key;
    const previous = stores[schemaName].get(key);
    const record = previous ? { ...previous, ...data } : { ...data };
    stores[schemaName].set(key, record);
    return record;
  },
  delete(target) {
    if (!target || !target._id) {
      return;
    }
    for (const schemaName of Object.keys(stores)) {
      stores[schemaName].delete(target._id);
    }
  },
  objectForPrimaryKey(schemaName, id) {
    return stores[schemaName].get(String(id)) || null;
  },
  objects(schemaName) {
    return makeCollection(Array.from(stores[schemaName]?.values() || []));
  },
};

let mockIsOnline = true;

jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../../network/networkService', () => ({
  __esModule: true,
  default: { isOnline: () => mockIsOnline },
  networkService: { isOnline: () => mockIsOnline },
}));

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    getRealm: jest.fn(async () => realm),
    createObjectId: jest.fn(() => 'generated-id'),
  },
}));

jest.mock('../../app/deviceIdentityService', () => ({
  __esModule: true,
  deviceIdentityService: {
    getDeviceId: jest.fn(async () => 'device-1'),
  },
}));

jest.mock('../../offline/getNotes', () => ({
  __esModule: true,
  getNotesFromOfflineStorage: jest.fn(async () => ({ data: [] })),
  getNoteSummariesFromOfflineStorage: jest.fn(async () => []),
  resolveLocalOwnerId: jest.fn(async () => 'user-1'),
}));

jest.mock('../../networkErrorService', () => ({
  __esModule: true,
  default: {
    isNetworkError: jest.fn(() => false),
    handleApiError: jest.fn(),
  },
}));

jest.mock('react-native-fs', () => ({
  readFile: jest.fn(),
  stat: jest.fn(),
}));

jest.mock('react-native-blob-util', () => ({
  fs: { readFile: jest.fn() },
}));

jest.mock('../../../config', () => ({
  API_URL: 'http://localhost:8000',
}));

jest.mock('../../../models/SearchIndex', () => ({
  __esModule: true,
  default: {
    createOrUpdate: jest.fn(() => ({ is_deleted: false, softDelete: jest.fn() })),
  },
}));

const apiClient = require('../apiClient').default;
const notesApi = require('../notesApi').default;

const noteRecord = (overrides = {}) => ({
  _id: 'note-1',
  id: 'note-1',
  title: '待恢复笔记',
  content: '正文',
  type: 'text',
  tags: [],
  attachments: [],
  user_id: 'user-1',
  is_deleted: true,
  is_synced: true,
  syncStatus: 'synced',
  deleted_at: new Date('2026-12-09T08:00:00Z'),
  updated_at: new Date('2026-12-09T08:00:00Z'),
  created_at: new Date('2026-12-08T08:00:00Z'),
  metadata: JSON.stringify({ server_id: '11111111-1111-5111-8111-111111111111' }),
  ...overrides,
});

describe('notesApi 回收站', () => {
  beforeEach(() => {
    Object.values(stores).forEach(store => store.clear());
    mockIsOnline = true;
    jest.clearAllMocks();
    apiClient.put.mockResolvedValue({ data: {} });
    apiClient.post.mockResolvedValue({ data: {} });
    apiClient.delete.mockResolvedValue({ status: 204 });
  });

  it('getDeletedNotes 只返回当前账号的软删除笔记，并按删除时间倒序', async () => {
    stores.Note.set('note-1', noteRecord({ _id: 'note-1', id: 'note-1' }));
    stores.Note.set(
      'note-2',
      noteRecord({
        _id: 'note-2',
        id: 'note-2',
        deleted_at: new Date('2026-12-09T09:00:00Z'),
      }),
    );
    stores.Note.set(
      'note-3',
      noteRecord({ _id: 'note-3', id: 'note-3', is_deleted: false }),
    );
    stores.Note.set(
      'note-4',
      noteRecord({ _id: 'note-4', id: 'note-4', user_id: 'other-user' }),
    );

    const result = await notesApi.getDeletedNotes();

    expect(result.success).toBe(true);
    expect(result.data.map(item => item._id)).toEqual(['note-2', 'note-1']);
  });

  it('syncTrashFromServer 补建其它设备删除的笔记占位', async () => {
    apiClient.get.mockResolvedValue({
      count: 1,
      next: null,
      results: [
        {
          id: '22222222-2222-5222-8222-222222222222',
          title: '另一台设备删除的笔记',
          content: '内容',
          type: 'markdown',
          tags: ['工作'],
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-09T10:00:00Z',
          deleted_at: '2026-12-09T10:00:00Z',
          is_deleted: true,
        },
      ],
    });

    const result = await notesApi.syncTrashFromServer();

    expect(result.success).toBe(true);
    expect(result.created).toBe(1);
    const stub = stores.Note.get('22222222-2222-5222-8222-222222222222');
    expect(stub).toMatchObject({
      title: '另一台设备删除的笔记',
      is_deleted: true,
      is_synced: true,
      user_id: 'user-1',
    });
    expect(JSON.parse(stub.metadata).server_id).toBe(
      '22222222-2222-5222-8222-222222222222',
    );
  });

  it('syncTrashFromServer 清理服务端已彻底删除的本地占位', async () => {
    stores.Note.set('note-1', noteRecord());
    apiClient.get.mockResolvedValue({ count: 0, next: null, results: [] });

    const result = await notesApi.syncTrashFromServer();

    expect(result.success).toBe(true);
    expect(result.removed).toBe(1);
    expect(stores.Note.has('note-1')).toBe(false);
  });

  it('syncTrashFromServer 不清理仍有待同步操作的本地回收站笔记', async () => {
    stores.Note.set('note-1', noteRecord({ is_synced: false }));
    stores.OfflineQueue.set('queue-1', {
      _id: 'queue-1',
      entity_id: 'note-1',
      entity_type: 'Note',
      operation: 'delete',
      status: 'pending',
    });
    apiClient.get.mockResolvedValue({ count: 0, next: null, results: [] });

    const result = await notesApi.syncTrashFromServer();

    expect(result.removed).toBe(0);
    expect(stores.Note.has('note-1')).toBe(true);
  });

  it('restoreNote 在线先恢复服务端，再本地恢复并入队上行', async () => {
    stores.Note.set('note-1', noteRecord());

    const result = await notesApi.restoreNote('note-1');

    expect(result.success).toBe(true);
    expect(result.serverRestored).toBe(true);
    expect(apiClient.post).toHaveBeenCalledWith(
      '/notes/notes/11111111-1111-5111-8111-111111111111/restore/',
    );
    const restored = stores.Note.get('note-1');
    expect(restored.is_deleted).toBe(false);
    expect(restored.deleted_at).toBeNull();
    // 在线恢复成功后 pushNote 会把 is_synced 置回 true；NA-SYNC-12 要求
    // 即时上行成功后清掉同一 clientOpId 的待重放项，避免重复上行。
    expect(restored.is_synced).toBe(true);
    expect(
      Array.from(stores.OfflineQueue.values()).some(
        item => item.entity_id === 'note-1' && item.operation === 'update',
      ),
    ).toBe(false);
    expect(apiClient.put).toHaveBeenCalledWith(
      '/notes/notes/11111111-1111-5111-8111-111111111111/',
      expect.objectContaining({ title: '待恢复笔记' }),
    );
  });

  it('restoreNote 服务端 404 时仍在本地恢复并交给上行创建', async () => {
    stores.Note.set('note-1', noteRecord());
    apiClient.post.mockRejectedValue({ response: { status: 404 } });

    const result = await notesApi.restoreNote('note-1');

    expect(result.success).toBe(true);
    expect(result.serverRestored).toBe(false);
    expect(stores.Note.get('note-1').is_deleted).toBe(false);
  });

  it('permanentlyDeleteNote 在线彻底删除服务端并移除本地记录', async () => {
    stores.Note.set('note-1', noteRecord());

    const result = await notesApi.permanentlyDeleteNote('note-1');

    expect(result.success).toBe(true);
    expect(result.serverDeleted).toBe(true);
    expect(apiClient.delete).toHaveBeenCalledWith(
      '/notes/notes/11111111-1111-5111-8111-111111111111/permanent/',
    );
    expect(stores.Note.has('note-1')).toBe(false);
    expect(stores.OfflineQueue.size).toBe(0);
  });

  it('permanentlyDeleteNote 离线时保留 permanent_delete 队列等待重放', async () => {
    mockIsOnline = false;
    stores.Note.set('note-1', noteRecord());
    stores.OfflineQueue.set('old-queue', {
      _id: 'old-queue',
      entity_id: 'note-1',
      entity_type: 'Note',
      operation: 'update',
      status: 'pending',
    });

    const result = await notesApi.permanentlyDeleteNote('note-1');

    expect(result.success).toBe(true);
    expect(result.queued).toBe(true);
    expect(stores.Note.has('note-1')).toBe(false);
    const queueItems = Array.from(stores.OfflineQueue.values());
    expect(queueItems).toHaveLength(1);
    expect(queueItems[0].operation).toBe('permanent_delete');
    expect(queueItems[0].entity_id).toBe('note-1');
  });

  it('permanentlyDeleteNote 拒绝删除未进入回收站的笔记', async () => {
    stores.Note.set(
      'note-1',
      noteRecord({ is_deleted: false, deleted_at: null }),
    );

    await expect(notesApi.permanentlyDeleteNote('note-1')).rejects.toThrow(
      '只能彻底删除回收站中的笔记',
    );
    expect(stores.Note.has('note-1')).toBe(true);
  });

  it('emptyTrash 逐条彻底删除并汇总结果', async () => {
    stores.Note.set('note-1', noteRecord());
    stores.Note.set(
      'note-2',
      noteRecord({ _id: 'note-2', id: 'note-2', metadata: JSON.stringify({}) }),
    );

    const result = await notesApi.emptyTrash();

    expect(result.success).toBe(true);
    expect(result.total).toBe(2);
    expect(result.deleted).toBe(2);
    expect(result.failed).toBe(0);
    expect(stores.Note.size).toBe(0);
  });
});
