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
jest.mock('../../search/noteIndexService', () => ({
  __esModule: true,
  upsertNoteIndexSafe: jest.fn(),
  removeNoteIndexSafe: jest.fn(),
}));

const apiClient = require('../../api/apiClient').default;
const { networkService } = require('../../network/networkService');
const noteIndexService = require('../../search/noteIndexService');
const { pullNotes, mapServerNote } = require('../notePull');
const { resetServerTagCache } = require('../noteTags');

const TAG_ID = '11111111-1111-5111-8111-111111111111';

const createRealm = initial => {
  const store = new Map((initial || []).map(note => [note._id, { ...note }]));
  const realm = {
    store,
    find: jest.fn(async () => Array.from(store.values())),
    create: jest.fn(async (collection, data) => {
      store.set(data._id, { ...data });
    }),
    update: jest.fn(async (collection, id, data) => {
      store.set(id, { ...(store.get(id) || { _id: id }), ...data });
    }),
    objectForPrimaryKey: jest.fn((schema, id) => store.get(id) || null),
  };
  realm.getRealm = jest.fn(async () => realm);
  return realm;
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
    noteIndexService.upsertNoteIndexSafe.mockClear();
    noteIndexService.removeNoteIndexSafe.mockClear();
    resetServerTagCache();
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

  it('mapServerNote 记录服务端 updated_at 作为 If-Match 版本', () => {
    const mapped = mapServerNote(
      {
        _id: 'srv-version',
        title: '版本笔记',
        updated_at: '2026-12-12T10:00:00.000Z',
      },
      null,
    );
    expect(JSON.parse(mapped.metadata).server_updated_at).toBe(
      '2026-12-12T10:00:00.000Z',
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

  it('mapServerNote 回填分页/画布/PDF 结构化字段与归档置顶标记', () => {
    const mapped = mapServerNote(
      {
        _id: 'srv-structured',
        title: '结构化笔记',
        type: 'paged_note',
        pages: '[{"strokes":[1]}]',
        strokeData: { strokes: [2] },
        viewport: '{"scale":1}',
        canvasStyle: 'grid',
        noteStyle: 'lined',
        pageStyle: 'grid',
        currentPage: 2,
        totalPages: 5,
        pdfCurrentPage: 3,
        pdfTotalPages: 9,
        pdfScale: 1.5,
        // NA-DATA-09：书签随笔记下发，Realm 里同样存 JSON 字符串。
        pdfBookmarks: [{ id: 'bm-1', name: '第一章', page: 2, offsetY: 50 }],
        is_archived: true,
        is_pinned: true,
        is_public: true,
      },
      null,
    );

    expect(mapped.pages).toBe('[{"strokes":[1]}]');
    // 非字符串结构化字段必须序列化，Realm 这些列是 JSON 字符串。
    expect(mapped.strokeData).toBe('{"strokes":[2]}');
    expect(mapped.viewport).toBe('{"scale":1}');
    expect(mapped.canvasStyle).toBe('grid');
    expect(mapped.noteStyle).toBe('lined');
    expect(mapped.pageStyle).toBe('grid');
    expect(mapped.currentPage).toBe(2);
    expect(mapped.totalPages).toBe(5);
    expect(mapped.pdfCurrentPage).toBe(3);
    expect(mapped.pdfTotalPages).toBe(9);
    expect(mapped.pdfScale).toBe(1.5);
    expect(mapped.pdfBookmarks).toBe(
      '[{"id":"bm-1","name":"第一章","page":2,"offsetY":50}]',
    );
    expect(mapped.is_archived).toBe(true);
    expect(mapped.is_pinned).toBe(true);
    expect(mapped.is_public).toBe(true);
  });

  it('AUD-A-010：下行把服务端标签 UUID 映射为本地标签名称', async () => {
    apiClient.get.mockImplementation(url => {
      if (url === '/notes/tags/') {
        return Promise.resolve([{ id: TAG_ID, name: '工作' }]);
      }
      return Promise.resolve(
        page([{ _id: 'srv-tag-1', title: '带标签的笔记', tags: [TAG_ID] }]),
      );
    });
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result.success).toBe(true);
    expect(apiClient.get).toHaveBeenCalledWith('/notes/tags/');
    expect(realm.create.mock.calls[0][1].tags).toEqual(['工作']);
  });

  it('AUD-A-010：标签目录拉取失败时保留本地标签名称', async () => {
    apiClient.get.mockImplementation(url => {
      if (url === '/notes/tags/') {
        return Promise.reject(new Error('tag service down'));
      }
      return Promise.resolve(
        page([
          {
            _id: 'srv-1',
            title: '远端标题',
            tags: [TAG_ID],
            updated_at: '2026-02-01T00:00:00Z',
          },
        ]),
      );
    });
    const realm = createRealm([
      {
        _id: 'local-1',
        title: '本地标题',
        is_synced: true,
        tags: ['旧标签'],
        metadata: { server_id: 'srv-1' },
      },
    ]);

    const result = await pullNotes({ realmService: realm });

    expect(result.pulled).toBe(1);
    expect(realm.update.mock.calls[0][2].tags).toEqual(['旧标签']);
  });

  it('AUD-A-010：服务端明确没有标签时清空本地标签', async () => {
    apiClient.get.mockResolvedValue(page([{ _id: 'srv-1', title: '新标题', tags: [] }]));
    const realm = createRealm([
      { _id: 'local-1', title: '旧标题', is_synced: true, tags: ['旧标签'], metadata: { server_id: 'srv-1' } },
    ]);

    await pullNotes({ realmService: realm });

    expect(realm.update.mock.calls[0][2].tags).toEqual([]);
  });

  it('映射 note_type、分类与附件元数据，type 旧字段仍兼容', () => {
    const mapped = mapServerNote(
      {
        _id: 'srv-meta-1',
        title: '画布',
        content: '',
        note_type: 'canvas',
        category: '33333333-3333-5333-8333-333333333333',
        attachments: [
          {
            _id: 'att-1',
            name: '图片.png',
            type: 'image',
            size: 12,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-02T00:00:00Z',
          },
        ],
      },
      null,
      new Date('2026-01-03T00:00:00Z'),
    );

    expect(mapped.type).toBe('canvas');
    expect(mapped.noteType).toBe('canvas');
    expect(mapped.category_id).toBe('33333333-3333-5333-8333-333333333333');
    expect(mapped.attachments).toEqual([
      expect.objectContaining({ _id: 'att-1', name: '图片.png', type: 'image', size: 12 }),
    ]);
    expect(mapped.attachments[0].created_at).toBeInstanceOf(Date);

    const legacy = mapServerNote(
      { _id: 'srv-meta-2', title: '旧笔记', content: '', type: 'card' },
      null,
      new Date(),
    );
    expect(legacy.type).toBe('card');
    expect(legacy.noteType).toBe('card');
  });

  it('maps file metadata and PDF annotations from the server note', () => {
    const mapped = mapServerNote({
      _id: 'srv-pdf-1',
      file_name: '报告.pdf',
      file_type: 'pdf',
      original_file_name: '报告.docx',
      viewer_type: 'pdf',
      original_type: 'word',
      pdfAnnotations: { totalPages: 2, pages: [] },
      pdfCurrentPage: 2,
    });

    expect(mapped).toMatchObject({
      file_name: '报告.pdf',
      file_type: 'pdf',
      original_file_name: '报告.docx',
      viewer_type: 'pdf',
      original_type: 'word',
      pdfAnnotations: '{"totalPages":2,"pages":[]}',
      pdfCurrentPage: 2,
    });
  });

  it('reindexes pulled notes and removes the index for server deletions (NA-SEARCH-16)', async () => {
    apiClient.get.mockResolvedValue(
      page([
        {
          _id: 'srv-index-1',
          title: '同步下来的笔记',
          content: '正文内容',
          updated_at: '2026-03-01T00:00:00Z',
        },
      ]),
    );
    const realm = createRealm();

    await pullNotes({ realmService: realm });

    expect(noteIndexService.upsertNoteIndexSafe).toHaveBeenCalledWith(
      realm,
      expect.objectContaining({
        _id: 'srv-index-1',
        title: '同步下来的笔记',
        content: '正文内容',
      }),
    );

    apiClient.get.mockResolvedValue(
      page([
        {
          _id: 'srv-index-1',
          title: '同步下来的笔记',
          updated_at: '2026-03-02T00:00:00Z',
          is_deleted: true,
        },
      ]),
    );

    await pullNotes({ realmService: realm });

    expect(noteIndexService.removeNoteIndexSafe).toHaveBeenCalledWith(
      realm,
      'srv-index-1',
    );
  });
});
