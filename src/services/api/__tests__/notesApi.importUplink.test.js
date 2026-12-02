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
  const realm = {
    objects: () => ({ filtered: () => [] }),
    write: (callback) => callback(),
    create: (schemaName, data) => data,
    objectForPrimaryKey: () => null,
  };
  return {
    __esModule: true,
    default: {
      getRealm: jest.fn(async () => realm),
      createObjectId: jest.fn(() => LOCAL_DOC_ID),
    },
  };
});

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
  beforeEach(() => {
    global.fetch = jest.fn();
    RNFS.downloadFile.mockClear();
    noteUplink.pushNoteSafe.mockReset();
    // 上行成功，服务端 id 用真实 toServerNoteId 派生
    noteUplink.pushNoteSafe.mockImplementation(async (note) => ({
      pushed: true,
      serverId: noteUplink.toServerNoteId(note._id),
    }));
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

    // 先上行：拿到了服务端 server_id
    expect(noteUplink.pushNoteSafe).toHaveBeenCalledTimes(1);
    expect(noteUplink.pushNoteSafe.mock.calls[0][0]._id).toBe(LOCAL_DOC_ID);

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
});
