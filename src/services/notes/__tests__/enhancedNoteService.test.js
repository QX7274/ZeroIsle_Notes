const mockStores = {
  Note: new Map(),
  NoteBackup: new Map(),
  OfflineQueue: new Map(),
};

const mockCollection = values => {
  const collection = [...values];
  collection.filtered = (query, ...args) => {
    let result = [...collection];
    if (query.includes('clientOpId == $0')) {
      result = result.filter(item => item.clientOpId === args[0]);
    }
    if (query.includes('deviceId == $1')) {
      result = result.filter(item => item.deviceId === args[1]);
    }
    if (query.includes('status != "synced"')) {
      result = result.filter(item => item.status !== 'synced');
    }
    return mockCollection(result);
  };
  return collection;
};

const mockRealm = {
  write(callback) {
    callback();
  },
  create(schemaName, data) {
    const record = { ...data };
    mockStores[schemaName].set(record._id, record);
    return record;
  },
  objectForPrimaryKey(schemaName, id) {
    return mockStores[schemaName].get(id) || null;
  },
  objects(schemaName) {
    return mockCollection(Array.from(mockStores[schemaName].values()));
  },
};

const mockRealmService = {
  getRealm: jest.fn(async () => mockRealm),
  createObjectId: jest.fn(() => 'generated-id'),
  getCurrentUser: jest.fn(() => null),
};

const mockApiClient = {
  post: jest.fn(),
};

const mockNetworkService = {
  isOnline: jest.fn(() => false),
};

jest.mock('react-native', () => ({ Alert: {} }));
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
}));
jest.mock('../../database/mongoDBAdapter', () => ({
  mongoDBService: { initialize: jest.fn(async () => undefined) },
}));
jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: mockApiClient,
}));
jest.mock('../../network/networkService', () => ({
  networkService: mockNetworkService,
}));
jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../../models', () => ({
  OfflineQueue: {},
  SearchIndex: { createOrUpdate: jest.fn() },
}));
jest.mock('../../files/fileService', () => ({ fileService: {} }));
jest.mock('../../storage/offlineDataService', () => ({
  __esModule: true,
  default: { initialize: jest.fn(async () => undefined) },
}));
jest.mock('../../app/deviceIdentityService', () => ({
  deviceIdentityService: { getDeviceId: jest.fn(async () => 'device-test') },
}));

const { EnhancedNoteService } = require('../enhancedNoteService');
const { generateNoteDataHash } = require('../../data/noteDataHash');
const { toServerNoteId } = require('../noteServerId');

describe('EnhancedNoteService data integrity', () => {
  beforeEach(() => {
    Object.values(mockStores).forEach(store => store.clear());
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('hashes the canonical note persisted by createNote', async () => {
    const service = new EnhancedNoteService();

    const created = await service.createNote({
      _id: 'note-canonical-hash',
      title: 'Canonical hash',
      content: '',
    });

    expect(created.dataHash).toBe(generateNoteDataHash(created));
    expect(service.validateDataIntegrity(created)).toBe(true);
    service.destroy();
  });

  it('syncs the editor note through the authenticated HTTP sync contract', async () => {
    const service = new EnhancedNoteService();
    const created = await service.createNote({
      _id: 'note-http-sync',
      title: 'HTTP同步标题',
      content: 'HTTP同步内容',
    });
    mockNetworkService.isOnline.mockReturnValue(true);
    mockApiClient.post.mockResolvedValue({ success: true, data: { updated: 1 } });

    await service.syncNoteToServer(created._id);

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/sync/notes/',
      expect.objectContaining({
        notes: [expect.objectContaining({
          // 服务端主键必须是确定性 UUID，不能把本地 ObjectId 原样发过去。
          _id: toServerNoteId('note-http-sync'),
          id: toServerNoteId('note-http-sync'),
          // 冲突检测必须带本地编辑时间，且不能被「同步状态写入」刷成上传时刻。
          client_updated_at: new Date(created.updated_at).toISOString(),
          clientOpId: expect.any(String),
          deviceId: 'device-test',
        })],
      }),
    );
    expect([...mockStores.OfflineQueue.values()]).toEqual(
      expect.arrayContaining([expect.objectContaining({
        entity_id: 'note-http-sync',
        status: 'synced',
        clientOpId: expect.any(String),
      })]),
    );
    service.destroy();
  });

  it('离线同步 payload 携带结构化内容、书签与文件元数据', () => {
    const service = new EnhancedNoteService();
    const payload = service._toPlainRemoteNote(
      {
        _id: 'note-structured-sync',
        title: '结构化同步',
        content: '正文',
        pages: [{ page: 1, elements: [{ text: '分页文本' }] }],
        strokeData: { elements: [{ text: '画布文本' }] },
        viewport: { scale: 1.25, offsetX: 10, offsetY: 20 },
        canvasStyle: '{"background":"grid"}',
        noteStyle: '{"font":"serif"}',
        pageStyle: '{"margin":24}',
        pdfAnnotations: [{ id: 'a1', comment: '批注文本' }],
        pdfBookmarks: [{ id: 'bm-1', name: '第一章', page: 2 }],
        pdfCurrentPage: 3,
        pdfTotalPages: 12,
        pdfScale: 1.5,
        currentPage: 2,
        totalPages: 5,
        file_name: '手册.pdf',
        file_type: 'pdf',
        original_file_name: 'manual.pdf',
        viewer_type: 'pdf',
        original_type: 'pdf',
      },
      new Date('2026-12-12T00:00:00.000Z'),
    );

    expect(payload).toMatchObject({
      pages: '[{"page":1,"elements":[{"text":"分页文本"}]}]',
      strokeData: '{"elements":[{"text":"画布文本"}]}',
      viewport: '{"scale":1.25,"offsetX":10,"offsetY":20}',
      canvasStyle: '{"background":"grid"}',
      noteStyle: '{"font":"serif"}',
      pageStyle: '{"margin":24}',
      pdfAnnotations: '[{"id":"a1","comment":"批注文本"}]',
      pdfBookmarks: '[{"id":"bm-1","name":"第一章","page":2}]',
      pdfCurrentPage: 3,
      pdfTotalPages: 12,
      pdfScale: 1.5,
      currentPage: 2,
      totalPages: 5,
      file_name: '手册.pdf',
      file_type: 'pdf',
      original_file_name: 'manual.pdf',
      viewer_type: 'pdf',
      original_type: 'pdf',
    });
    // NA-SEARCH-12：这条路径此前不带 search_text，跨设备搜索会漏掉批注/分页文本。
    expect(payload.search_text).toContain('分页文本');
    expect(payload.search_text).toContain('画布文本');
    expect(payload.search_text).toContain('批注文本');
    service.destroy();
  });

  it('后端 success=false 时保留待同步状态，不写 is_synced=true', async () => {
    const service = new EnhancedNoteService();
    const created = await service.createNote({
      _id: 'note-http-partial',
      title: '部分失败',
      content: '不应被标记为已同步',
    });
    mockNetworkService.isOnline.mockReturnValue(true);
    mockApiClient.post.mockResolvedValue({
      success: false,
      partial: true,
      errors: [{ message: '1 条笔记同步失败' }],
    });

    await expect(service.syncNoteToServer(created._id)).rejects.toThrow();

    const stored = mockStores.Note.get(created._id);
    expect(stored.is_synced).toBe(false);
    expect(stored.syncStatus).toBe('failed');
    service.destroy();
  });

  it('更新分支不会抹掉已打标的预览元数据（设备复验缺陷回归）', async () => {
    const service = new EnhancedNoteService();

    // 1. 创建：写入侧打标，metadata 已含 previewText
    const created = await service.createNote({
      _id: 'note-preview-guard',
      title: 'diagproof',
      content: '创建正文',
      type: 'paged_note',
    });
    expect(JSON.parse(created.metadata).previewText).toBe('创建正文');

    // 模拟历史写入者留下的自定义键（必须一起保住）
    created.metadata = JSON.stringify({ ...JSON.parse(created.metadata), customKey: 'keep-me' });

    // 2. 走 saveToRealm 的更新分支：updateData.metadata 是默认的 '{}'
    //    （修复前 Object.assign 会把上面的 previewText/customKey 整块覆盖）
    await service.saveToRealm({
      _id: 'note-preview-guard',
      title: 'diagproof',
      content: '更新后的正文',
      metadata: '{}',
      currentPage: 3,
      updated_at: new Date(),
    });

    const stored = mockStores.Note.get('note-preview-guard');
    const metadata = JSON.parse(stored.metadata);
    expect(metadata.previewText).toBe('更新后的正文');
    expect(metadata.hasContent).toBe(true);
    expect(metadata.contentLength).toBe('更新后的正文'.length);
    expect(metadata.customKey).toBe('keep-me');
    // 其它字段照常更新
    expect(stored.currentPage).toBe(3);
    expect(stored.title).toBe('diagproof');

    service.destroy();
  });
});
