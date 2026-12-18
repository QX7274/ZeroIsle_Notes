/**
 * 附件 API（NA-DATA-02）：列表合并、删除、下载本地命中。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    delete: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    defaults: { baseURL: 'http://localhost:8001/api/v1' },
  },
}));

jest.mock('../../database/realmService', () => {
  const store = { notes: {} };
  const realm = {
    __store: store,
    objectForPrimaryKey: (schema, id) =>
      schema === 'Note' ? store.notes[id] || null : null,
    write: callback => callback(),
  };
  return {
    __esModule: true,
    default: {
      getRealm: jest.fn(async () => realm),
      createObjectId: jest.fn(() => 'local-gen-id'),
    },
  };
});

jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn(() => true) },
}));

jest.mock('../../auth/tokenService', () => ({
  __esModule: true,
  default: { getAccessToken: jest.fn(async () => ({ token: 'test-token' })) },
}));

jest.mock('../notesApi', () => ({
  __esModule: true,
  default: { markNotePendingSync: jest.fn(async () => ({ queued: true })) },
}));

jest.mock('react-native-fs', () => ({
  exists: jest.fn(async () => true),
  mkdir: jest.fn(async () => undefined),
  downloadFile: jest.fn(() => ({
    promise: Promise.resolve({ statusCode: 200 }),
  })),
  DocumentDirectoryPath: '/test/documents',
}));

const RNFS = require('react-native-fs');
const apiClient = require('../apiClient').default;
const realmService = require('../../database/realmService').default;
const { networkService } = require('../../network/networkService');
const notesApi = require('../notesApi').default;
const attachmentApi = require('../attachmentApi').default;

const SERVER_NOTE_ID = '55555555-5555-5555-8555-555555555555';
const ATTACHMENT_ID = '77777777-7777-7777-8777-777777777777';

const seedNote = async (overrides = {}) => {
  const realm = await realmService.getRealm();
  const note = {
    _id: 'local-note-1',
    title: '带附件的笔记',
    metadata: JSON.stringify({ server_id: SERVER_NOTE_ID }),
    attachments: [],
    ...overrides,
  };
  realm.__store.notes[note._id] = note;
  return { realm, note };
};

describe('attachmentApi（NA-DATA-02）', () => {
  beforeEach(() => {
    apiClient.get.mockReset();
    apiClient.delete.mockReset();
    networkService.isOnline.mockReturnValue(true);
    notesApi.markNotePendingSync.mockClear();
    RNFS.exists.mockResolvedValue(true);
  });

  it('拉取服务端列表并合并：保留本地未上传附件与 local_path', async () => {
    const { note } = await seedNote({
      attachments: [
        {
          _id: 'local-pending',
          name: '离线图.png',
          type: 'image/png',
          url: 'file:///tmp/离线图.png',
          local_path: '/tmp/离线图.png',
        },
        {
          _id: ATTACHMENT_ID,
          name: '旧名称.pdf',
          type: 'application/pdf',
          url: 'https://cdn.example.com/old.pdf',
          local_path: '/cache/old.pdf',
        },
      ],
    });
    apiClient.get.mockResolvedValue({
      count: 1,
      results: [
        {
          id: ATTACHMENT_ID,
          file_name: '报告.pdf',
          file_type: 'application/pdf',
          file_size: 128,
          file: 'https://cdn.example.com/report.pdf',
        },
      ],
    });

    const result = await attachmentApi.fetchNoteAttachments('local-note-1');

    expect(apiClient.get).toHaveBeenCalledWith('/notes/attachments/', {
      params: { note_id: SERVER_NOTE_ID, page_size: 100 },
    });
    expect(result.offline).toBe(false);
    expect(result.attachments).toHaveLength(2);
    const serverRecord = result.attachments.find(
      item => item._id === ATTACHMENT_ID,
    );
    expect(serverRecord).toMatchObject({
      name: '报告.pdf',
      url: 'https://cdn.example.com/report.pdf',
      local_path: '/cache/old.pdf',
    });
    expect(
      result.attachments.some(item => item._id === 'local-pending'),
    ).toBe(true);
    expect(note.attachments).toHaveLength(2);
  });

  it('离线时只返回本地记录，不发请求', async () => {
    await seedNote({
      attachments: [{ _id: 'a1', name: '本机.pdf', url: 'file:///tmp/a.pdf' }],
    });
    networkService.isOnline.mockReturnValue(false);

    const result = await attachmentApi.fetchNoteAttachments('local-note-1');

    expect(result.offline).toBe(true);
    expect(result.attachments).toHaveLength(1);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('删除服务端附件：调用 DELETE、移除本地记录并入队', async () => {
    const { note } = await seedNote({
      attachments: [{ _id: ATTACHMENT_ID, name: '报告.pdf', url: 'https://x' }],
    });
    apiClient.delete.mockResolvedValue({});

    await attachmentApi.deleteNoteAttachment('local-note-1', ATTACHMENT_ID);

    expect(apiClient.delete).toHaveBeenCalledWith(
      `/notes/attachments/${ATTACHMENT_ID}/`,
    );
    expect(note.attachments).toHaveLength(0);
    expect(notesApi.markNotePendingSync).toHaveBeenCalledWith('local-note-1');
  });

  it('离线删除服务端附件直接失败，不伪成功', async () => {
    const { note } = await seedNote({
      attachments: [{ _id: ATTACHMENT_ID, name: '报告.pdf', url: 'https://x' }],
    });
    networkService.isOnline.mockReturnValue(false);

    await expect(
      attachmentApi.deleteNoteAttachment('local-note-1', ATTACHMENT_ID),
    ).rejects.toThrow(/离线/);
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(note.attachments).toHaveLength(1);
  });

  it('下载优先复用存在的 local_path', async () => {
    await seedNote({
      attachments: [
        {
          _id: ATTACHMENT_ID,
          name: '报告.pdf',
          url: 'https://x',
          local_path: '/cache/report.pdf',
        },
      ],
    });

    const result = await attachmentApi.downloadNoteAttachment(
      'local-note-1',
      ATTACHMENT_ID,
    );

    expect(result.path).toBe('/cache/report.pdf');
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });
});
