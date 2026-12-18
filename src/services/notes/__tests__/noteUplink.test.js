jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { put: jest.fn(), post: jest.fn(), delete: jest.fn(), get: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn() },
}));
jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn(), createObjectId: jest.fn() },
}));

const api = require('../../api/apiClient').default;
const realmService = require('../../database/realmService').default;
const { networkService } = require('../../network/networkService');
const uplink = require('../noteUplink');
const { resetServerTagCache } = require('../noteTags');
const { resetServerCategoryCache } = require('../noteCategory');

const TAG_ID = '11111111-1111-5111-8111-111111111111';

describe('noteUplink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetServerTagCache();
    resetServerCategoryCache();
    networkService.isOnline.mockReturnValue(true);
  });

  test('toServerNoteId 确定性且为合法 UUID', () => {
    const a = uplink.toServerNoteId('507f1f77bcf86cd799439011');
    const b = uplink.toServerNoteId('507f1f77bcf86cd799439011');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test('离线时不上行', async () => {
    networkService.isOnline.mockReturnValue(false);
    const res = await uplink.pushNote({ _id: 'abc', title: 't', content: 'c' });
    expect(res).toEqual({ pushed: false, reason: 'offline' });
    expect(api.put).not.toHaveBeenCalled();
  });

  test('PUT 404 时回退 POST 创建，并回写 server_id', async () => {
    const notFound = Object.assign(new Error('404'), { response: { status: 404 } });
    api.put.mockRejectedValue(notFound);
    api.post.mockResolvedValue({ data: { id: 'x' } });

    const written = [];
    const target = { metadata: '{}', is_synced: false };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
    };

    const note = { _id: 'local-1', title: 'T', content: 'C', is_favorite: true };
    const res = await uplink.pushNote(note, realm);

    expect(res.pushed).toBe(true);
    const serverId = uplink.toServerNoteId('local-1');
    expect(api.put).toHaveBeenCalledWith(`/notes/notes/${serverId}/`, expect.objectContaining({ id: serverId, realm_id: 'local-1' }));
    expect(api.post).toHaveBeenCalledWith('/notes/notes/', expect.objectContaining({ id: serverId }));
    expect(JSON.parse(target.metadata).server_id).toBe(serverId);
    expect(target.is_synced).toBe(true);
    expect(written).toBeDefined();
  });

  test('已回写的字符串 metadata.server_id 会被优先使用', async () => {
    api.put.mockResolvedValue({ data: {} });
    const serverId = '11111111-1111-5111-8111-111111111111';
    const note = {
      _id: 'local-2',
      title: 'T',
      content: 'C',
      metadata: JSON.stringify({ server_id: serverId }),
    };
    const res = await uplink.pushNote(note, null);
    expect(res.serverId).toBe(serverId);
    expect(api.put).toHaveBeenCalledWith(`/notes/notes/${serverId}/`, expect.objectContaining({ id: serverId }));
  });

  test('存在服务端版本时发送 If-Match，并在成功后回写新版本时间', async () => {
    api.put.mockResolvedValue({ data: { updated_at: '2026-12-12T10:00:01.000Z' } });
    const target = {
      metadata: JSON.stringify({
        server_id: '11111111-1111-5111-8111-111111111111',
        server_updated_at: '2026-12-12T10:00:00.000Z',
      }),
      is_synced: false,
    };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
    };

    await uplink.pushNote({
      _id: 'local-if-match',
      title: 'T',
      content: 'C',
      metadata: target.metadata,
    }, realm);

    expect(api.put).toHaveBeenCalledWith(
      '/notes/notes/11111111-1111-5111-8111-111111111111/',
      expect.any(Object),
      { headers: { 'If-Match': '"2026-12-12T10:00:00.000Z"' } },
    );
    expect(JSON.parse(target.metadata).server_updated_at).toBe(
      '2026-12-12T10:00:01.000Z',
    );
  });

  test('服务端 409 时先保留服务端副本，再以本地版本继续上行', async () => {
    const conflict = Object.assign(new Error('409'), {
      response: {
        status: 409,
        data: {
          code: 2002,
          detail: '笔记已在其他设备更新',
          server_updated_at: '2026-12-12T10:05:00.000Z',
          server_note: {
            title: '另一台设备的标题',
            content: '另一台设备的内容',
            type: 'text',
            tags: ['工作'],
            is_favorite: true,
            updated_at: '2026-12-12T10:05:00.000Z',
          },
        },
      },
    });
    api.put
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ data: { updated_at: '2026-12-12T10:06:00.000Z' } });
    realmService.createObjectId.mockReturnValue('501f1f77bcf86cd799439099');

    const created = [];
    const target = {
      metadata: JSON.stringify({
        server_id: '11111111-1111-5111-8111-111111111111',
        server_updated_at: '2026-12-12T10:00:00.000Z',
      }),
      is_synced: false,
    };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
      create: jest.fn((schema, data) => {
        created.push({ schema, data });
        return data;
      }),
    };

    const res = await uplink.pushNote({
      _id: 'local-conflict',
      title: '本地标题',
      content: '本地内容',
      metadata: target.metadata,
    }, realm);

    expect(res.pushed).toBe(true);
    expect(res.conflicted).toBe(true);
    expect(res.conflictCopyId).toBe('501f1f77bcf86cd799439099');
    expect(created).toHaveLength(1);
    expect(created[0].schema).toBe('Note');
    expect(created[0].data.title).toBe('另一台设备的标题（服务端冲突副本）');
    expect(created[0].data.content).toBe('另一台设备的内容');
    expect(created[0].data.is_synced).toBe(true);
    // 第二次 PUT 不再带 If-Match：本地版本已获准覆盖，服务端内容已留在副本。
    expect(api.put).toHaveBeenCalledTimes(2);
    expect(api.put.mock.calls[1]).toHaveLength(2);
    expect(JSON.parse(target.metadata).server_updated_at).toBe(
      '2026-12-12T10:06:00.000Z',
    );
  });

  test('冲突时无法写本地副本则不覆盖服务端', async () => {
    const conflict = Object.assign(new Error('409'), {
      response: {
        status: 409,
        data: {
          server_note: { title: '服务端', content: '服务端内容' },
        },
      },
    });
    api.put.mockRejectedValue(conflict);
    const note = {
      _id: 'local-conflict-2',
      title: '本地',
      content: '本地内容',
      metadata: JSON.stringify({
        server_id: '11111111-1111-5111-8111-111111111111',
        server_updated_at: '2026-12-12T10:00:00.000Z',
      }),
    };

    await expect(uplink.pushNote(note, null)).rejects.toThrow('409');
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  test('服务端 500 不会回退 POST（避免重复创建）', async () => {
    const err = Object.assign(new Error('500'), { response: { status: 500 } });
    api.put.mockRejectedValue(err);
    await expect(uplink.pushNote({ _id: 'z', title: 't', content: 'c' })).rejects.toThrow('500');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('pushNoteSafe 吞掉异常（交给离线队列）', async () => {
    api.put.mockRejectedValue(Object.assign(new Error('boom'), { response: { status: 500 } }));
    const res = await uplink.pushNoteSafe({ _id: 'q', title: 't', content: 'c' });
    expect(res.pushed).toBe(false);
  });

  test('AUD-A-010：本地标签名称解析为服务端标签 UUID 后上行', async () => {
    api.put.mockResolvedValue({ data: {} });
    api.get.mockResolvedValue([{ id: TAG_ID, name: '工作' }]);

    const res = await uplink.pushNote({
      _id: 'local-tag-1',
      title: 't',
      content: 'c',
      tags: ['工作'],
    });

    expect(res.pushed).toBe(true);
    expect(api.get).toHaveBeenCalledWith('/notes/tags/');
    expect(api.put.mock.calls[0][1].tags).toEqual([TAG_ID]);
  });

  test('AUD-A-010：标签解析失败时中止上行，保留离线重试', async () => {
    api.get.mockRejectedValue(new Error('tag service down'));

    await expect(
      uplink.pushNote({ _id: 'local-tag-2', title: 't', content: 'c', tags: ['工作'] }),
    ).rejects.toThrow('tag service down');

    expect(api.put).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('AUD-A-010：空标签数组显式上行 tags: []（清空服务端标签）', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({ _id: 'local-tag-3', title: 't', content: 'c', tags: [] });

    expect(api.put.mock.calls[0][1].tags).toEqual([]);
    expect(api.get).not.toHaveBeenCalled();
  });

  test('AUD-A-010：笔记对象没有 tags 字段时不携带 tags（避免清空服务端）', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({ _id: 'local-tag-4', title: 't', content: 'c' });

    expect(api.put.mock.calls[0][1]).not.toHaveProperty('tags');
  });

  test('上行 payload 携带类型、归档/置顶、分类与附件元数据', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({
      _id: 'local-meta-1',
      title: '分页笔记',
      content: '',
      type: 'paged_note',
      is_archived: true,
      is_pinned: true,
      category_id: '33333333-3333-5333-8333-333333333333',
      attachments: [
        {
          _id: 'att-1',
          name: '附件.pdf',
          type: 'pdf',
          size: 12,
          created_at: new Date('2026-01-01T00:00:00Z'),
        },
      ],
    });

    const payload = api.put.mock.calls[0][1];
    expect(payload).toMatchObject({
      type: 'paged_note',
      note_type: 'paged_note',
      is_archived: true,
      is_pinned: true,
      category_id: '33333333-3333-5333-8333-333333333333',
    });
    expect(payload.attachments).toEqual([
      expect.objectContaining({ _id: 'att-1', name: '附件.pdf', type: 'pdf', size: 12 }),
    ]);
  });

  test('NA-SEARCH-12：上行 payload 携带分页文本/PDF 批注/附件名的聚合 search_text', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({
      _id: 'local-search-1',
      title: '搜索',
      content: '正文关键词',
      type: 'paged_note',
      pages: JSON.stringify([{ elements: [{ type: 'text', text: '手写识别文本' }] }]),
      pdfAnnotations: JSON.stringify([{ type: 'highlight', comment: '批注关键词' }]),
      attachments: [{ name: '附件名.pdf', type: 'pdf' }],
    });

    const payload = api.put.mock.calls[0][1];
    expect(payload.search_text).toContain('正文关键词');
    expect(payload.search_text).toContain('手写识别文本');
    expect(payload.search_text).toContain('批注关键词');
    expect(payload.search_text).toContain('附件名.pdf');
  });

  test('NA-ORG-07：无分类时显式发送 category_id: null（取消分类可上行）', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({ _id: 'local-cat-1', title: 't', content: 'c' });

    const payload = api.put.mock.calls[0][1];
    expect(payload).toHaveProperty('category_id');
    expect(payload.category_id).toBeNull();
  });

  test('NA-ORG-07：本地非 UUID 分类（历史 ObjectId）不冒充服务端分类', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({
      _id: 'local-cat-2',
      title: 't',
      content: 'c',
      category_id: '507f1f77bcf86cd799439011',
    });

    expect(api.put.mock.calls[0][1].category_id).toBeNull();
  });

  test('PDF 批注与文件展示字段随上行 payload 携带', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({
      _id: 'local-pdf-1',
      title: 'PDF',
      content: '',
      type: 'pdf',
      file_name: '报告.pdf',
      file_type: 'pdf',
      pdfAnnotations: '{"totalPages":2,"pages":[]}',
      pdfBookmarks: [{ id: 'bm-1', name: '第一章', page: 2, offsetY: 50 }],
      noteStyle: { font: 'serif' },
      pageStyle: { margin: 24 },
      pdfCurrentPage: 2,
      pdfScale: 1.5,
    });

    expect(api.put.mock.calls[0][1]).toMatchObject({
      file_name: '报告.pdf',
      file_type: 'pdf',
      pdfAnnotations: '{"totalPages":2,"pages":[]}',
      // NA-DATA-09：对象形态的书签要序列化后再上行。
      pdfBookmarks: '[{"id":"bm-1","name":"第一章","page":2,"offsetY":50}]',
      noteStyle: '{"font":"serif"}',
      pageStyle: '{"margin":24}',
      pdfCurrentPage: 2,
      pdfScale: 1.5,
    });
  });

  test('NA-EXT-06：公开状态随上行 payload 携带', async () => {
    api.put.mockResolvedValue({ data: {} });

    await uplink.pushNote({
      _id: 'local-public-1',
      title: '公开笔记',
      content: 'c',
      is_public: true,
    });

    expect(api.put.mock.calls[0][1].is_public).toBe(true);
  });

  test('NA-SYNC-12：即时上行成功后删除同一 clientOpId 的 pending 队列项', async () => {
    api.put.mockResolvedValue({ data: {} });
    const removed = { _id: 'q-1', clientOpId: 'op-1', status: 'pending' };
    const filtered = jest.fn(() => [removed]);
    const realm = {
      objectForPrimaryKey: jest.fn(() => null),
      objects: jest.fn(() => ({ filtered })),
      write: jest.fn(fn => fn()),
      delete: jest.fn(),
    };

    const res = await uplink.pushNote(
      { _id: 'local-q-1', title: 't', content: 'c', clientOpId: 'op-1' },
      realm,
    );

    expect(res.pushed).toBe(true);
    expect(realm.objects).toHaveBeenCalledWith('OfflineQueue');
    expect(filtered).toHaveBeenCalledWith(
      expect.stringContaining('status == "pending"'),
      'local-q-1',
      'op-1',
    );
    expect(realm.delete).toHaveBeenCalledWith(removed);
  });

  test('NA-SYNC-12：没有 clientOpId 时不触碰离线队列（避免误删其他设备操作）', async () => {
    api.put.mockResolvedValue({ data: {} });
    const realm = {
      objects: jest.fn(),
      write: jest.fn(fn => fn()),
    };

    await uplink.pushNote({ _id: 'local-q-2', title: 't', content: 'c' }, realm);

    expect(realm.objects).not.toHaveBeenCalled();
  });

  test('NA-ORG-08：本地 ObjectId 分类按名称映射为服务端 UUID 后上行', async () => {
    api.put.mockResolvedValue({ data: {} });
    api.get.mockResolvedValue([{id: '22222222-2222-5222-8222-222222222222', name: '工作'}]);
    realmService.getRealm.mockResolvedValue({
      objectForPrimaryKey: jest.fn((schema, id) =>
        schema === 'Category' && id === '507f1f77bcf86cd799439011'
          ? {name: '工作', color: '#2196F3', parent_id: null}
          : null,
      ),
    });

    await uplink.pushNote({
      _id: 'local-cat-1',
      title: 't',
      content: 'c',
      category_id: '507f1f77bcf86cd799439011',
    });

    expect(api.get).toHaveBeenCalledWith('/notes/categories/');
    expect(api.put.mock.calls[0][1].category_id).toBe(
      '22222222-2222-5222-8222-222222222222',
    );
  });

  test('NA-ORG-08：分类映射失败时中止上行，等待离线队列重试', async () => {
    api.get.mockRejectedValue(new Error('category service down'));
    realmService.getRealm.mockResolvedValue({
      objectForPrimaryKey: jest.fn(() => ({
        name: '工作',
        color: '#2196F3',
        parent_id: null,
      })),
    });

    await expect(
      uplink.pushNote({
        _id: 'local-cat-2',
        title: 't',
        content: 'c',
        category_id: '507f1f77bcf86cd799439011',
      }),
    ).rejects.toThrow('category service down');

    expect(api.put).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });
});
