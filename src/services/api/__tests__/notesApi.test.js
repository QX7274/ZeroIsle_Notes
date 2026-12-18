const apiClient = require('../apiClient').default;
const { generateNoteDataHash } = require('../../data/noteDataHash');

const stores = {
  Note: new Map(),
  NoteBackup: new Map(),
  OfflineQueue: new Map(),
  Category: new Map(),
  SearchIndex: new Map(),
};

let objectIdCounter = 0;

const makeCollection = (schemaName, values) => {
  const collection = [...values];

  collection.filtered = (query, ...args) => {
    let result = [...collection];
    if (query.includes('note_id == $0')) {
      result = result.filter((item) => item.note_id === args[0]);
    }
    if (query.includes('entity_id == $0')) {
      result = result.filter((item) => item.entity_id === args[0]);
    }
    if (query.includes('status != "synced"')) {
      result = result.filter((item) => item.status !== 'synced');
    }
    if (query.includes('clientOpId == $0')) {
      result = result.filter((item) => item.clientOpId === args[0]);
    }
    if (query.includes('is_deleted == false') || query.includes('is_deleted = false')) {
      result = result.filter((item) => item.is_deleted === false || item.is_deleted == null);
    }
    return makeCollection(schemaName, result);
  };

  collection.sorted = (field, descending = false) => {
    const sorted = [...collection].sort((left, right) => {
      const a = left[field] instanceof Date ? left[field].getTime() : left[field];
      const b = right[field] instanceof Date ? right[field].getTime() : right[field];
      if (a === b) { return 0; }
      return a > b ? 1 : -1;
    });
    return makeCollection(schemaName, descending ? sorted.reverse() : sorted);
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
  objectForPrimaryKey(schemaName, id) {
    return stores[schemaName].get(id) || null;
  },
  objects(schemaName) {
    return makeCollection(schemaName, Array.from(stores[schemaName].values()));
  },
};

jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../../network/networkService', () => {
  const isOnline = jest.fn(() => false);
  return {
    __esModule: true,
    default: { isOnline },
    networkService: { isOnline },
  };
});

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
  getNotesFromOfflineStorage: jest.fn(async () => ({ data: [] })),
  resolveLocalOwnerId: jest.fn(async () => 'dev-account-001'),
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
  fs: {
    readFile: jest.fn(),
  },
}));

jest.mock('../../../config', () => ({
  API_URL: 'http://localhost:8000',
}));

// 搜索索引模型：断言 notesApi 保存成功后触发增量索引，而不真正写 Realm
jest.mock('../../../models/SearchIndex', () => ({
  __esModule: true,
  default: {
    createOrUpdate: jest.fn(),
  },
}));

class TestFormData {
  constructor() {
    this._parts = [];
  }

  append(key, value) {
    this._parts.push([key, value]);
  }
}

global.FormData = TestFormData;

const notesApi = require('../notesApi').default;
const SearchIndex = require('../../../models/SearchIndex').default;
const { toServerNoteId } = require('../../notes/noteUplink');

describe('notesApi P0 contracts', () => {
  beforeEach(() => {
    Object.values(stores).forEach((store) => store.clear());
    apiClient.post.mockReset();
    apiClient.get.mockReset();
    apiClient.put.mockReset();
    apiClient.put.mockResolvedValue({});
    require('../../network/networkService').networkService.isOnline.mockReturnValue(false);
    SearchIndex.createOrUpdate.mockReset();
    objectIdCounter = 0;
    require('../../database/realmService').default.createObjectId.mockImplementation(() => `generated-${++objectIdCounter}`);
  });

  it('getById 对字符串 metadata 先解析再写回（AUD-A-004）', async () => {
    realm.create('Note', {
      _id: 'pdf-note-1',
      title: 'PDF 笔记',
      content: '',
      type: 'pdf',
      file_type: 'pdf',
      file_uri: 'file:///tmp/a.pdf',
      metadata: JSON.stringify({ requiresConversion: true }),
    });

    const result = await notesApi.getById('pdf-note-1');

    expect(result.success).toBe(true);
    // 写回仍必须是字符串（Realm schema 是 string），且原有键保留
    expect(typeof result.data.metadata).toBe('string');
    expect(JSON.parse(result.data.metadata)).toEqual({
      requiresConversion: true,
      pdfPath: 'file:///tmp/a.pdf',
    });
  });

  it('getById 在线时用较新的服务端详情覆盖本地（NA-SYNC-18）', async () => {
    const noteId = '11111111-1111-4111-8111-111111111111';
    realm.create('Note', {
      _id: noteId,
      title: '旧标题',
      content: '旧正文',
      metadata: '{}',
      is_synced: true,
      syncStatus: 'synced',
      updated_at: new Date('2026-12-01T00:00:00.000Z'),
    });
    require('../../network/networkService').networkService.isOnline.mockReturnValue(true);
    apiClient.get.mockResolvedValue({
      id: noteId,
      title: '新标题',
      content: '其他设备修改后的正文',
      tags: [],
      attachments: [],
      updated_at: '2026-12-10T00:00:00.000Z',
    });

    const result = await notesApi.getById(noteId);

    expect(apiClient.get).toHaveBeenCalledWith(
      `/notes/notes/${noteId}/`,
    );
    expect(result.data.title).toBe('新标题');
    expect(result.data.content).toBe('其他设备修改后的正文');
    expect(realm.objectForPrimaryKey('Note', noteId).title).toBe('新标题');
  });

  it('getById 对本地未上行修改不发请求、不覆盖（NA-SYNC-18）', async () => {
    const noteId = '22222222-2222-4222-8222-222222222222';
    realm.create('Note', {
      _id: noteId,
      title: '本地待上行',
      content: '本地正文',
      metadata: '{}',
      is_synced: false,
      syncStatus: 'pending',
      updated_at: new Date('2026-12-01T00:00:00.000Z'),
    });
    require('../../network/networkService').networkService.isOnline.mockReturnValue(true);

    const result = await notesApi.getById(noteId);

    expect(apiClient.get).not.toHaveBeenCalled();
    expect(result.data.title).toBe('本地待上行');
  });

  it('getById 在服务端不更新时保留本地内容（NA-SYNC-18）', async () => {
    const noteId = '33333333-3333-4333-8333-333333333333';
    realm.create('Note', {
      _id: noteId,
      title: '本地较新',
      content: '本地正文',
      metadata: '{}',
      is_synced: true,
      syncStatus: 'synced',
      updated_at: new Date('2026-12-10T00:00:00.000Z'),
    });
    require('../../network/networkService').networkService.isOnline.mockReturnValue(true);
    apiClient.get.mockResolvedValue({
      id: noteId,
      title: '服务端旧标题',
      content: '服务端旧正文',
      tags: [],
      updated_at: '2026-12-01T00:00:00.000Z',
    });

    const result = await notesApi.getById(noteId);

    expect(apiClient.get).toHaveBeenCalledTimes(1);
    expect(result.data.title).toBe('本地较新');
  });

  it('maps editor image fields to the backend attachment contract', async () => {
    apiClient.post.mockResolvedValue({ file: '/media/note-image.png' });
    apiClient.put.mockResolvedValue({});
    require('../../network/networkService').networkService.isOnline.mockReturnValue(true);
    const localNoteId = 'note-1';
    const serverNoteId = toServerNoteId(localNoteId);
    realm.create('Note', {
      _id: localNoteId,
      title: '图片笔记',
      content: '',
      metadata: {},
      is_synced: false,
    });

    const editorForm = {
      _parts: [
        ['image', { uri: 'file:///tmp/note-image.png', type: 'image/png', name: 'note-image.png' }],
        ['note_id', localNoteId],
      ],
    };

    const result = await notesApi.uploadImage(editorForm, localNoteId);

    expect(apiClient.put).toHaveBeenCalledWith(
      `/notes/notes/${serverNoteId}/`,
      expect.objectContaining({ id: serverNoteId, realm_id: localNoteId }),
    );
    expect(apiClient.post).toHaveBeenCalledWith(
      '/notes/attachments/',
      expect.objectContaining({
        _parts: [
          ['file', expect.objectContaining({ uri: 'file:///tmp/note-image.png' })],
          ['note', serverNoteId],
        ],
      }),
      expect.objectContaining({
        headers: { 'Content-Type': 'multipart/form-data' },
      }),
    );
    expect(result).toEqual({
      success: true,
      url: '/media/note-image.png',
      attachment: { file: '/media/note-image.png' },
    });
  });

  it('rejects the upload instead of faking success when offline', async () => {
    require('../../network/networkService').networkService.isOnline.mockReturnValue(false);
    const editorForm = {
      _parts: [
        ['image', { uri: 'content://note-image.png', type: 'image/png', name: 'note-image.png' }],
        ['note_id', 'note-1'],
      ],
    };

    await expect(notesApi.uploadImage(editorForm, 'note-1')).rejects.toThrow(/需要联网/);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('autosaves note content and exposes newest-first local history', async () => {
    const created = await notesApi.createNote({ _id: 'note-1', title: '标题', content: '初始内容' });

    await notesApi.autoSaveNote(created.data.id, { content: '第一次保存' });
    await notesApi.autoSaveNote(created.data.id, { content: '第二次保存' });

    const history = await notesApi.getNoteHistory('note-1');
    expect(history).toHaveLength(2);
    expect(history[0].content).toBe('第二次保存');
    expect(history[0].version_number).toBe(2);
    await expect(notesApi.getNoteVersion('note-1', history[1].version_id)).resolves.toMatchObject({
      content: '第一次保存',
      version_number: 1,
    });
  });

  it('stores the shared data hash when creating a note', async () => {
    const created = await notesApi.createNote({
      _id: 'hash-note',
      title: '完整性标题',
      content: '完整性内容',
      type: 'text',
    });

    expect(created.data.dataHash).toBe(generateNoteDataHash(created.data));
  });

  it('queues a normal note creation with stable device and operation identifiers', async () => {
    const created = await notesApi.createNote({
      _id: 'queued-note-1',
      title: '待同步笔记',
      content: '本地内容',
    });

    expect(stores.OfflineQueue.size).toBe(1);
    expect([...stores.OfflineQueue.values()][0]).toMatchObject({
      entity_id: 'queued-note-1',
      entity_type: 'Note',
      operation: 'create',
      status: 'pending',
      deviceId: 'device-1',
      clientOpId: created.data.clientOpId,
    });
  });

  it('queues a normal note update as a durable operation', async () => {
    const created = await notesApi.createNote({ _id: 'queued-note-2', title: '旧标题', content: '旧内容' });
    stores.OfflineQueue.clear();

    const updated = await notesApi.updateNote(created.data.id, { title: '新标题', content: '新内容' });

    expect(stores.OfflineQueue.size).toBe(1);
    expect([...stores.OfflineQueue.values()][0]).toMatchObject({
      entity_id: 'queued-note-2',
      entity_type: 'Note',
      operation: 'update',
      status: 'pending',
      deviceId: 'device-1',
      clientOpId: updated.data.clientOpId,
    });
  });

  it('本地更新/自动保存后回到待同步，避免下行同步覆盖新内容', async () => {
    await notesApi.createNote({ _id: 'dirty-note-1', title: '标题', content: '原文' });

    // 模拟一次成功上行后的状态
    stores.Note.set('dirty-note-1', { ...stores.Note.get('dirty-note-1'), is_synced: true, syncStatus: 'synced' });
    await notesApi.updateNote('dirty-note-1', { content: '本地新内容' });
    expect(stores.Note.get('dirty-note-1').is_synced).toBe(false);
    expect(stores.Note.get('dirty-note-1').syncStatus).toBe('pending');

    stores.Note.set('dirty-note-1', { ...stores.Note.get('dirty-note-1'), is_synced: true, syncStatus: 'synced' });
    await notesApi.autoSaveNote('dirty-note-1', { content: '自动保存内容' });
    expect(stores.Note.get('dirty-note-1').is_synced).toBe(false);
    expect(stores.Note.get('dirty-note-1').syncStatus).toBe('pending');
  });

  it('queues a normal note deletion as a durable operation', async () => {
    await notesApi.createNote({ _id: 'queued-note-3', title: '待删除', content: '内容' });
    stores.OfflineQueue.clear();

    await notesApi.deleteNote('queued-note-3');

    expect(stores.OfflineQueue.size).toBe(1);
    expect([...stores.OfflineQueue.values()][0]).toMatchObject({
      entity_id: 'queued-note-3',
      entity_type: 'Note',
      operation: 'delete',
      status: 'pending',
      deviceId: 'device-1',
    });
  });

  it('restores a version while preserving the current content as a backup', async () => {
    await notesApi.createNote({ _id: 'note-restore', title: '标题', content: '原始内容' });
    await notesApi.autoSaveNote('note-restore', { content: '新内容' });
    const history = await notesApi.getNoteHistory('note-restore');
    stores.OfflineQueue.clear();

    const restored = await notesApi.restoreNoteVersion('note-restore', history[0].version_id);

    expect(restored).toMatchObject({ id: 'note-restore', content: '新内容' });
    expect((await notesApi.getNoteHistory('note-restore')).length).toBe(2);
    // NA-VER-07：恢复必须入队上行，否则服务端旧内容会在下一次 pull 覆盖恢复结果。
    expect(
      Array.from(stores.OfflineQueue.values()).some(
        item =>
          item.entity_id === 'note-restore' &&
          item.entity_type === 'Note' &&
          item.operation === 'update',
      ),
    ).toBe(true);
    expect(stores.Note.get('note-restore').is_synced).toBe(false);
  });

  it('persists an offline note and deduplicates a repeated client operation', async () => {
    const offlineNote = { id: 'offline-1', title: '离线笔记', content: '待同步', clientOpId: 'op-1' };

    const first = await notesApi.saveOfflineNote(offlineNote);
    const second = await notesApi.saveOfflineNote(offlineNote);

    expect(first).toMatchObject({ success: true, isOffline: true, note: { id: 'offline-1', isOffline: true } });
    expect(second.note.content).toBe('待同步');
    expect(stores.OfflineQueue.size).toBe(1);
  });

  it('returns stable local categories without deleted records', async () => {
    stores.Category.set('cat-2', { _id: 'cat-2', id: 'cat-2', name: '工作', is_deleted: false });
    stores.Category.set('cat-1', { _id: 'cat-1', id: 'cat-1', name: '学习', is_deleted: false });
    stores.Category.set('cat-3', { _id: 'cat-3', id: 'cat-3', name: '隐藏', is_deleted: true });

    await expect(notesApi.getNoteCategories()).resolves.toEqual({
      success: true,
      data: [
        { _id: 'cat-2', id: 'cat-2', name: '工作', is_deleted: false },
        { _id: 'cat-1', id: 'cat-1', name: '学习', is_deleted: false },
      ],
      isOffline: true,
    });
  });

  it('createNote 在 user_id 缺失时回填解析到的本地 owner，并与离线队列一致', async () => {
    const created = await notesApi.createNote({
      _id: 'owner-note-1',
      title: '无主修复',
      content: '正文',
    });

    expect(stores.Note.get('owner-note-1').user_id).toBe('dev-account-001');
    expect(created.data.user_id).toBe('dev-account-001');
    expect([...stores.OfflineQueue.values()][0].user_id).toBe('dev-account-001');
  });

  it('updateNote 为无主历史笔记回填 owner', async () => {
    stores.Note.set('legacy-note', {
      _id: 'legacy-note',
      id: 'legacy-note',
      title: '历史标题',
      content: '历史正文',
      user_id: '',
      is_deleted: false,
    });

    await notesApi.updateNote('legacy-note', { title: '新标题' });

    expect(stores.Note.get('legacy-note').user_id).toBe('dev-account-001');
  });

  it('saveOfflineNote 在 user_id 缺失时回填 owner，Note 与 OfflineQueue 保持一致', async () => {
    const saved = await notesApi.saveOfflineNote({
      id: 'offline-owner-1',
      title: '离线无主',
      content: '待同步',
      clientOpId: 'op-owner-1',
    });

    expect(stores.Note.get('offline-owner-1').user_id).toBe('dev-account-001');
    const queueItem = [...stores.OfflineQueue.values()][0];
    expect(queueItem.entity_id).toBe('offline-owner-1');
    expect(queueItem.user_id).toBe('dev-account-001');
    expect(saved.note.user_id).toBe('dev-account-001');
  });

  it('owner 解析失败时不阻断保存，且不写入错误 owner', async () => {
    require('../../offline/getNotes').resolveLocalOwnerId.mockResolvedValueOnce(null);

    const created = await notesApi.createNote({
      _id: 'owner-note-2',
      title: '解析失败',
      content: '正文',
    });

    expect(created.success).toBe(true);
    expect(stores.Note.get('owner-note-2').user_id).toBeUndefined();
  });

  it('createNote 落库 metadata 含 previewText 预览字段，并写入搜索增量索引', async () => {
    await notesApi.createNote({
      _id: 'preview-note-1',
      title: '预览标题',
      content: '# 标题\n**正文**内容',
      pages: '[{"id":1}]',
      strokeData: '',
    });

    const metadata = JSON.parse(stores.Note.get('preview-note-1').metadata);
    expect(metadata.previewText).toBe('标题 正文内容');
    expect(metadata.contentLength).toBeGreaterThan(0);
    expect(metadata.hasContent).toBe(true);
    expect(metadata.hasPages).toBe(true);
    expect(metadata.hasStrokeData).toBe(false);

    expect(SearchIndex.createOrUpdate).toHaveBeenCalledWith(
      realm,
      expect.objectContaining({ entity_id: 'preview-note-1', entity_type: 'note' }),
    );
  });

  it('saveOfflineNote 落库 metadata 含 previewText，并写入搜索增量索引', async () => {
    await notesApi.saveOfflineNote({
      id: 'preview-offline-1',
      title: '离线预览',
      content: '> 引用内容',
      clientOpId: 'op-preview-1',
    });

    const metadata = JSON.parse(stores.Note.get('preview-offline-1').metadata);
    expect(metadata.previewText).toBe('引用内容');
    expect(metadata.hasContent).toBe(true);

    expect(SearchIndex.createOrUpdate).toHaveBeenCalledWith(
      realm,
      expect.objectContaining({ entity_id: 'preview-offline-1', entity_type: 'note' }),
    );
  });

  it('updateNote 增量刷新 previewText，并保留调用方已有的 metadata 键', async () => {
    await notesApi.createNote({ _id: 'preview-note-2', title: '标题', content: '旧内容' });

    await notesApi.updateNote('preview-note-2', {
      content: '**新内容**',
      metadata: JSON.stringify({ customKey: 'keep-me' }),
    });

    const metadata = JSON.parse(stores.Note.get('preview-note-2').metadata);
    expect(metadata.customKey).toBe('keep-me');
    expect(metadata.previewText).toBe('新内容');
    expect(SearchIndex.createOrUpdate).toHaveBeenCalledWith(
      realm,
      expect.objectContaining({ entity_id: 'preview-note-2', entity_type: 'note' }),
    );
  });

  it('updateNote 未传 tags 时保留原有标签，不静默清空', async () => {
    await notesApi.createNote({
      _id: 'tag-preserve-1',
      title: '标签保留',
      content: '旧内容',
      tags: ['工作', '重要'],
    });

    const updated = await notesApi.updateNote('tag-preserve-1', {
      title: '新标题',
      content: '新内容',
    });

    expect(updated.data.tags).toEqual(['工作', '重要']);
    expect(stores.Note.get('tag-preserve-1').tags).toEqual(['工作', '重要']);
  });

  it('updateNote 保留加密标记/版本/信封字段（NA-EXT-06）', async () => {
    await notesApi.createNote({
      _id: 'enc-fields-1',
      title: '加密字段',
      content: '内容',
    });

    await notesApi.updateNote('enc-fields-1', {
      is_encrypted: false,
      encryptionVersion: 1,
      encryptedPayload: '{"v":1}',
    });

    expect(stores.Note.get('enc-fields-1')).toEqual(
      expect.objectContaining({
        is_encrypted: false,
        encryptionVersion: 1,
        encryptedPayload: '{"v":1}',
      }),
    );
  });

  it('updateNote 显式传空数组时才清空标签', async () => {
    await notesApi.createNote({
      _id: 'tag-clear-1',
      title: '清空标签',
      content: '内容',
      tags: ['工作'],
    });

    const updated = await notesApi.updateNote('tag-clear-1', { tags: [] });

    expect(updated.data.tags).toEqual([]);
    expect(stores.Note.get('tag-clear-1').tags).toEqual([]);
  });

  it('createNote/updateNote 保留 is_favorite 收藏状态', async () => {
    const created = await notesApi.createNote({
      _id: 'favorite-note-1',
      title: '收藏笔记',
      content: '内容',
      is_favorite: true,
    });

    expect(created.data.is_favorite).toBe(true);
    expect(stores.Note.get('favorite-note-1').is_favorite).toBe(true);

    await notesApi.updateNote('favorite-note-1', { is_favorite: false });

    expect(stores.Note.get('favorite-note-1').is_favorite).toBe(false);
  });

  it('deleteNote 成功后同步移除搜索索引', async () => {
    await notesApi.createNote({ _id: 'preview-note-3', title: '待删除', content: '内容' });
    const softDelete = jest.fn();
    stores.SearchIndex.set('idx-3', {
      _id: 'idx-3',
      entity_id: 'preview-note-3',
      entity_type: 'note',
      softDelete,
    });

    await notesApi.deleteNote('preview-note-3');

    expect(softDelete).toHaveBeenCalledWith(realm);
    expect(stores.Note.get('preview-note-3').is_deleted).toBe(true);
  });

  it('索引写入失败不阻断保存', async () => {
    SearchIndex.createOrUpdate.mockImplementation(() => {
      throw new Error('索引写入失败');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const created = await notesApi.createNote({
      _id: 'preview-note-4',
      title: '索引失败',
      content: '正文',
    });

    expect(created.success).toBe(true);
    expect(stores.Note.get('preview-note-4')).toBeDefined();
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
  });

  it('importNote 落库前打标：导入笔记的 metadata 含 previewText 预览字段', async () => {
    const formData = {
      _parts: [
        ['type', 'pdf'],
        ['file', { uri: 'file:///tmp/imported.pdf', name: 'imported.pdf' }],
      ],
    };

    const result = await notesApi.importNote(formData);

    expect(result.success).toBe(true);
    const stored = stores.Note.get(result.data.note_id);
    const metadata = JSON.parse(stored.metadata);
    // 预览元数据（写入侧打标）
    expect(metadata.previewText).toBe('导入的pdf文件: imported.pdf');
    expect(metadata.hasContent).toBe(true);
    expect(metadata.contentLength).toBe('导入的pdf文件: imported.pdf'.length);
    expect(metadata.hasPages).toBe(false);
    expect(metadata.hasStrokeData).toBe(false);
    // 导入自身的 metadata 键必须保留（增量合并，不整体覆盖）
    expect(metadata).toHaveProperty('pdfPath');
    expect(metadata).toHaveProperty('lastOpenedPage', 1);
    expect(metadata).toHaveProperty('pageCount');
  });

  it('markNotePendingSync 把直接写 Realm 的笔记标脏并入队（NA-FILE-08）', async () => {
    realm.create('Note', {
      _id: 'note-pdf-pending',
      title: 'PDF',
      content: '',
      type: 'pdf',
      metadata: JSON.stringify({ server_id: '55555555-5555-5555-8555-555555555555' }),
      is_synced: true,
    });

    const result = await notesApi.markNotePendingSync('note-pdf-pending');

    expect(result.queued).toBe(true);
    // 结构化字段只能经 /sync/notes/ 重放落库；在线 PUT 会被 serializer 丢弃，
    // 且会刷新服务端 updated_at，反向压制队列重放。
    expect(result.pushed).toBe(false);
    const note = stores.Note.get('note-pdf-pending');
    expect(note.is_synced).toBe(false);
    expect(note.syncStatus).toBe('pending');
    expect(
      Array.from(stores.OfflineQueue.values()).some(
        item => item.entity_type === 'Note' && item.operation === 'update',
      ),
    ).toBe(true);
  });

  it('markNotePendingSync 支持固定 queueKey 覆盖画布快照（NA-CANVAS-07）', async () => {
    realm.create('Note', {
      _id: 'note-canvas-pending',
      title: '画布',
      content: '',
      type: 'canvas',
      strokeData: JSON.stringify([{ id: 's1' }]),
      is_synced: true,
    });

    await notesApi.markNotePendingSync('note-canvas-pending', { queueKey: 'canvas_export' });
    await notesApi.markNotePendingSync('note-canvas-pending', { queueKey: 'canvas_export' });

    const entries = Array.from(stores.OfflineQueue.values()).filter(
      item => item.entity_id === 'note-canvas-pending',
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]._id).toBe('offline_note_note-canvas-pending_canvas_export');
    expect(JSON.parse(entries[0].data).strokeData).toBe(JSON.stringify([{ id: 's1' }]));
  });

  it('queueAttachmentUpload 只入队，不尝试联网上传（NA-DATA-01）', async () => {
    realm.create('Note', {
      _id: 'note-image-queue',
      title: '图文笔记',
      content: '',
      is_synced: true,
    });

    const result = await notesApi.queueAttachmentUpload('note-image-queue', {
      uri: 'file:///tmp/离线图.png',
      name: '离线图.png',
      type: 'image/png',
      replaceUri: 'file:///tmp/离线图.png',
    });

    expect(result.queued).toBe(true);
    const entry = Array.from(stores.OfflineQueue.values()).find(
      item => item.entity_type === 'attachment',
    );
    expect(entry).toBeTruthy();
    expect(JSON.parse(entry.data)).toMatchObject({
      noteId: 'note-image-queue',
      fileUri: 'file:///tmp/离线图.png',
      mimeType: 'image/png',
    });
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
