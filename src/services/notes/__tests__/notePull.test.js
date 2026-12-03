/**
 * 笔记下行同步测试：身份对齐、冲突跳过、分页、失败可见
 */

jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  __esModule: true,
  networkService: { isOnline: jest.fn(() => true) },
}));
jest.mock('../../../utils/logService', () => ({
  __esModule: true,
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const apiClient = require('../../api/apiClient').default;
const { networkService } = require('../../network/networkService');
const { pullNotes, mapServerNote } = require('../notePull');

const createRealm = initial => {
  const store = new Map((initial || []).map(note => [note._id, { ...note }]));
  return {
    store,
    find: jest.fn(async () => Array.from(store.values())),
    create: jest.fn(async (collection, data) => {
      store.set(data._id, { ...data });
    }),
    update: jest.fn(async (collection, id, data) => {
      store.set(id, { ...(store.get(id) || { _id: id }), ...data });
    }),
  };
};

const page = (items, nextCursor = null) => ({
  success: true,
  data: { items, next_cursor: nextCursor },
  errors: [],
});

describe('notePull', () => {
  beforeEach(() => {
    networkService.isOnline.mockReturnValue(true);
    apiClient.get.mockReset();
  });

  it('creates a new local note with server UUID as _id and server_id metadata', async () => {
    apiClient.get.mockResolvedValue(
      page([
        {
          _id: '11111111-1111-5111-8111-111111111111',
          title: '远端笔记',
          content: '内容',
          is_favorite: true,
          user: '22222222-2222-5222-8222-222222222222',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-02T00:00:00Z',
        },
      ]),
    );
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result).toMatchObject({ success: true, pulled: 1, failed: 0, pages: 1 });
    const created = realm.create.mock.calls[0][1];
    expect(created._id).toBe('11111111-1111-5111-8111-111111111111');
    expect(JSON.parse(created.metadata).server_id).toBe(created._id);
    expect(created.is_synced).toBe(true);
    expect(created.is_favorite).toBe(true);
    expect(created.user_id).toBe('22222222-2222-5222-8222-222222222222');
    expect(created.updated_at).toBeInstanceOf(Date);
  });

  it('updates the local note matched by metadata.server_id (no duplicate)', async () => {
    apiClient.get.mockResolvedValue(
      page([{ _id: 'srv-1', title: '新标题', content: 'c', updated_at: '2026-02-01T00:00:00Z' }]),
    );
    const realm = createRealm([
      { _id: 'local-1', title: '旧标题', is_synced: true, metadata: { server_id: 'srv-1' } },
    ]);

    const result = await pullNotes({ realmService: realm });

    expect(result.pulled).toBe(1);
    expect(realm.create).not.toHaveBeenCalled();
    expect(realm.update).toHaveBeenCalledWith(
      'Note',
      'local-1',
      expect.objectContaining({ title: '新标题' }),
    );
  });

  it('skips notes with pending local operations', async () => {
    apiClient.get.mockResolvedValue(page([{ _id: 'srv-1', title: 'x' }]));
    const realm = createRealm([
      { _id: 'local-1', title: 'local', is_synced: true, metadata: { server_id: 'srv-1' } },
    ]);

    const result = await pullNotes({
      realmService: realm,
      isPending: serverId => serverId === 'srv-1',
    });

    expect(result.skipped).toBe(1);
    expect(result.pulled).toBe(0);
    expect(realm.update).not.toHaveBeenCalled();
  });

  it('skips locally modified notes that were never pushed', async () => {
    apiClient.get.mockResolvedValue(page([{ _id: 'srv-1', title: 'remote' }]));
    const realm = createRealm([
      { _id: 'local-1', title: 'draft', is_synced: false, metadata: { server_id: 'srv-1' } },
    ]);

    const result = await pullNotes({ realmService: realm });

    expect(result.skipped).toBe(1);
    expect(realm.update).not.toHaveBeenCalled();
  });

  it('follows next_cursor across pages', async () => {
    apiClient.get
      .mockResolvedValueOnce(page([{ _id: 'a' }, { _id: 'b' }], 'cursor-1'))
      .mockResolvedValueOnce(page([{ _id: 'c' }]));
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm, limit: 2 });

    expect(result.pulled).toBe(3);
    expect(result.pages).toBe(2);
    expect(apiClient.get.mock.calls[0][1].params).toEqual({ limit: 2 });
    expect(apiClient.get.mock.calls[1][1].params).toEqual({ limit: 2, cursor: 'cursor-1' });
    expect(result.nextCursor).toBeNull();
  });

  it('counts entries without _id as failed instead of writing them', async () => {
    apiClient.get.mockResolvedValue(page([{ title: 'no id' }]));
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result.failed).toBe(1);
    expect(result.success).toBe(false);
    expect(realm.create).not.toHaveBeenCalled();
  });

  it('returns offline without calling the API', async () => {
    networkService.isOnline.mockReturnValue(false);
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result).toMatchObject({ success: false, error: 'offline', pulled: 0 });
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('marks a locally existing note as deleted when the server says so', async () => {
    apiClient.get.mockResolvedValue(
      page([{ _id: 'srv-1', is_deleted: true, updated_at: '2026-03-01T00:00:00Z' }]),
    );
    const realm = createRealm([
      { _id: 'local-1', is_synced: true, metadata: { server_id: 'srv-1' } },
    ]);

    const result = await pullNotes({ realmService: realm });

    expect(result.skipped).toBe(1);
    expect(realm.update).toHaveBeenCalledWith(
      'Note',
      'local-1',
      expect.objectContaining({ is_deleted: true, is_synced: true }),
    );
  });

  it('mapServerNote keeps local fields when server omits them', () => {
    const mapped = mapServerNote(
      { _id: 'srv-1', title: 't' },
      { _id: 'local', content: '本地内容', type: 'canvas', created_at: new Date('2025-01-01') },
    );
    expect(mapped.content).toBe('本地内容');
    expect(mapped.type).toBe('canvas');
    expect(JSON.parse(mapped.metadata).server_id).toBe('srv-1');
  });
});
