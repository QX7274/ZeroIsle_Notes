/**
 * Word/PPT 导入：转换契约（异步 202 + 轮询 + 下载）与 note_id（服务端已存在笔记）上行链路。
 *
 * 后端 convert 契约（backend/document_converter/views.py:94-177）：
 *   - 必须带 note_id，且该 id 指向服务端已存在的 Note（Note.objects.get(id=note_id, user=request.user)）
 *   - 成功返回 202 + { task_id, status_url, attachment_id, message }，没有 pdf_base64
 * 状态查询（views.py:215-240）：GET status/<task_id>/ → { success, data: task }
 *   completed: { status:'completed', pdf_url, download_mode, filename, ... }
 */
const LOCAL_DOC_ID = 'local-doc-1';

jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
    put: jest.fn(),
    get: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../../database/realmService', () => {
  const store = { notes: {}, queue: [] };
  const realm = {
    __store: store,
    objects: () => ({ filtered: () => [] }),
    write: (callback) => callback(),
    create: (schemaName, data) => {
      if (schemaName === 'Note') {
        store.notes[data._id] = data;
      } else if (schemaName === 'OfflineQueue') {
        store.queue.push(data);
      }
      return data;
    },
    objectForPrimaryKey: (schemaName, id) =>
      schemaName === 'Note' ? store.notes[id] || null : null,
  };
  return {
    __esModule: true,
    default: {
      getRealm: jest.fn(async () => realm),
      createObjectId: jest.fn(() => LOCAL_DOC_ID),
    },
  };
});

jest.mock('../../network/networkService', () => ({
  networkService: {
    isOnline: jest.fn(() => true),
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
  DocumentDirectoryPath: '/test/documents',
  downloadFile: jest.fn(() => ({ promise: Promise.resolve({ statusCode: 200 }) })),
}));

jest.mock('react-native-blob-util', () => ({
  fs: {
    readFile: jest.fn(),
  },
}));

jest.mock('../../../config', () => ({
  API_URL: 'http://localhost:8000',
}));

jest.mock('../../../models/SearchIndex', () => ({
  __esModule: true,
  default: {
    createOrUpdate: jest.fn(),
  },
}));

jest.mock('../../auth/tokenService', () => ({
  __esModule: true,
  default: {
    getAccessToken: jest.fn(async () => ({ token: 'test-token' })),
  },
}));

// 仅替换上行函数，保留真实的 toServerNoteId（确定性 UUID），以便断言 note_id 与之一致
jest.mock('../../notes/noteUplink', () => {
  const actual = jest.requireActual('../../notes/noteUplink');
  return {
    __esModule: true,
    ...actual,
    pushNoteSafe: jest.fn(),
  };
});

class TestFormData {
  constructor() {
    this._parts = [];
  }

  append(key, value) {
    this._parts.push([key, value]);
  }
}

global.FormData = TestFormData;

const RNFS = require('react-native-fs');
const noteUplink = require('../../notes/noteUplink');
const notesApi = require('../notesApi').default;
const apiClient = require('../apiClient').default;
const realmService = require('../../database/realmService').default;
const { networkService } = require('../../network/networkService');

const wordForm = () => ({
  _parts: [
    ['type', 'word'],
    ['file', { uri: 'file:///tmp/文档.docx', name: '文档.docx' }],
  ],
});

const findPart = (formData, key) => {
  const part = (formData && formData._parts ? formData._parts : []).find(
    (entry) => entry[0] === key,
  );
  return part ? part[1] : undefined;
};

const mockJson = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(payload),
  json: async () => payload,
});

describe('notesApi.importNote word/ppt 转换上行契约', () => {
  beforeEach(async () => {
    global.fetch = jest.fn();
    RNFS.downloadFile.mockClear();
    noteUplink.pushNoteSafe.mockReset();
    apiClient.post.mockReset();
    networkService.isOnline.mockReturnValue(true);
    const realm = await realmService.getRealm();
    realm.__store.notes = {};
    realm.__store.queue = [];
    // 上行成功，服务端 id 用真实 toServerNoteId 派生
    noteUplink.pushNoteSafe.mockImplementation(async (note) => ({
      pushed: true,
      serverId: noteUplink.toServerNoteId(note._id),
    }));
    apiClient.post.mockResolvedValue({
      id: 'attachment-1',
      file_name: '文档.docx',
      file_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      file_size: 128,
      file: 'https://cdn.example.com/attachment-1',
    });
  });

  it('转换请求体携带 note_id，且等于 toServerNoteId(本地id)', async () => {
    global.fetch
      // 1) convert → 202 异步任务
      .mockResolvedValueOnce(
        mockJson(
          {
            success: true,
            task_id: 'task-abc',
            status_url: '/api/v1/document-converter/status/task-abc/',
            message: '文件上传成功，转换任务已开始',
          },
          202,
        ),
      )
      // 2) status → completed
      .mockResolvedValueOnce(
        mockJson({
          success: true,
          data: {
            status: 'completed',
            progress: 100,
            pdf_url: 'https://cdn.example.com/out.pdf',
            download_mode: 'presigned',
            filename: '文档.pdf',
          },
        }),
      );

    const expectedServerId = noteUplink.toServerNoteId(LOCAL_DOC_ID);
    const result = await notesApi.importNote(wordForm());

    // 先上行：拿到了服务端 server_id（保存后还会再上行一次，把 PDF 元数据写入服务端）
    expect(noteUplink.pushNoteSafe).toHaveBeenCalled();
    expect(noteUplink.pushNoteSafe.mock.calls[0][0]._id).toBe(LOCAL_DOC_ID);

    // 原始文件本体也上传为附件，note 指向同一服务端 UUID
    const attachCall = apiClient.post.mock.calls.find(
      call => call[0] === '/notes/attachments/',
    );
    expect(attachCall).toBeTruthy();
    expect(findPart(attachCall[1], 'file')).toMatchObject({ name: '文档.docx' });
    expect(findPart(attachCall[1], 'note')).toBe(expectedServerId);

    // convert 请求体：note_id 存在，且等于确定性服务端 id
    const convertCall = global.fetch.mock.calls[0];
    expect(convertCall[0]).toContain('/document-converter/convert/');
    const body = convertCall[1].body;
    expect(findPart(body, 'file')).toBeTruthy();
    expect(findPart(body, 'note_id')).toBe(expectedServerId);

    // 202 后按真实字段轮询 status_url（而不是读取不存在的 pdf_base64）
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[1][0]).toContain('/status/task-abc/');
    expect(global.fetch.mock.calls[1][1].method).toBe('GET');

    // 完成后下载 pdf_url 到本地
    expect(RNFS.downloadFile).toHaveBeenCalledTimes(1);
    expect(RNFS.downloadFile.mock.calls[0][0].fromUrl).toBe('https://cdn.example.com/out.pdf');

    expect(result.success).toBe(true);
    expect(result.data.note_id).toBe(LOCAL_DOC_ID);
  });

  it('转换任务 failed 时抛出可见错误（不伪造成功）', async () => {
    global.fetch
      .mockResolvedValueOnce(
        mockJson(
          {
            success: true,
            task_id: 'task-fail',
            status_url: '/api/v1/document-converter/status/task-fail/',
          },
          202,
        ),
      )
      .mockResolvedValueOnce(
        mockJson({
          success: true,
          data: {
            status: 'failed',
            progress: 100,
            error_message: '转换引擎崩溃',
          },
        }),
      );

    await expect(notesApi.importNote(wordForm())).rejects.toThrow(/转换引擎崩溃/);
    // 失败时不应假装下载成功
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('202 缺少 task_id 时抛出契约异常，而不是读取 pdf_base64', async () => {
    global.fetch.mockResolvedValueOnce(
      mockJson({ success: true, message: '已开始' }, 202),
    );

    await expect(notesApi.importNote(wordForm())).rejects.toThrow(/task_id/);
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('convert 返回非 2xx 时把后端错误文本暴露出来', async () => {
    global.fetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: async () => '{"error_code":"MISSING_NOTE_ID"}',
      json: async () => ({}),
    });

    await expect(notesApi.importNote(wordForm())).rejects.toThrow(/400/);
  });

  it('PDF 导入也会上行元数据并上传文件本体（NA-FILE-09）', async () => {
    const result = await notesApi.importNote({
      _parts: [
        ['type', 'pdf'],
        ['file', { uri: 'file:///tmp/报告.pdf', name: '报告.pdf' }],
      ],
    });

    expect(result.success).toBe(true);
    expect(result.data.syncPending).toBe(false);

    const realm = await realmService.getRealm();
    const noteId = result.data.note_id;
    expect(realm.__store.queue.some(item => item.entity_type === 'Note')).toBe(true);

    const attachCall = apiClient.post.mock.calls.find(
      call => call[0] === '/notes/attachments/',
    );
    expect(attachCall).toBeTruthy();
    expect(findPart(attachCall[1], 'file')).toMatchObject({ name: '报告.pdf' });
    expect(findPart(attachCall[1], 'note')).toBe(noteUplink.toServerNoteId(noteId));
  });

  it('离线导入 PDF：文件本体进入 OfflineQueue，不伪装已上传（NA-FILE-09）', async () => {
    networkService.isOnline.mockReturnValue(false);

    const result = await notesApi.importNote({
      _parts: [
        ['type', 'pdf'],
        ['file', { uri: 'file:///tmp/离线.pdf', name: '离线.pdf' }],
      ],
    });

    expect(result.success).toBe(true);
    expect(result.data.attachmentQueued).toBe(true);

    const realm = await realmService.getRealm();
    const attachmentQueue = realm.__store.queue.filter(
      item => item.entity_type === 'attachment',
    );
    expect(attachmentQueue).toHaveLength(1);
    expect(JSON.parse(attachmentQueue[0].data)).toMatchObject({
      noteId: result.data.note_id,
      fileUri: 'file:///tmp/离线.pdf',
    });
    expect(
      apiClient.post.mock.calls.filter(call => call[0] === '/notes/attachments/'),
    ).toHaveLength(0);
  });
});
