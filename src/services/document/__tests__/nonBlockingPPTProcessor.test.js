/**
 * NonBlockingPPTProcessor 真实转换链路测试
 *
 * 覆盖：
 *  - 成功链路：落库 → 上行拿 server id → convert 请求含 note_id → 202 轮询 → 下载 PDF → 回写 pdfPath；
 *  - 离线 / 转换失败：走 onError，绝不返回 success:true；
 *  - processPPTImport 对外契约：onComplete 收到 {success:true,data}。
 */

jest.mock('react-native', () => ({
  InteractionManager: {
    runAfterInteractions: jest.fn((cb) => {
      if (typeof cb === 'function') {
        cb();
      }
      return { cancel() {} };
    }),
  },
  Platform: { OS: 'ios' },
}));

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    DocumentDirectoryPath: 'test/documents',
    exists: jest.fn(),
    stat: jest.fn(),
    downloadFile: jest.fn(),
  },
}));

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    initialize: jest.fn(),
    getRealm: jest.fn(),
    createObjectId: jest.fn(),
    realmObjectToPlain: jest.fn((obj) => obj),
    deleteById: jest.fn(),
  },
}));

jest.mock('../../notes/noteUplink', () => ({
  __esModule: true,
  pushNoteSafe: jest.fn(),
  toServerNoteId: jest.fn(() => 'server-id-derived'),
}));

jest.mock('../../auth/tokenService', () => ({
  __esModule: true,
  default: { getAccessToken: jest.fn(async () => ({ token: 'test-token' })) },
}));

const realmService = require('../../database/realmService').default;
const noteUplink = require('../../notes/noteUplink');
const RNFS = require('react-native-fs').default;
const { NonBlockingPPTProcessor } = require('../nonBlockingPPTProcessor');

// 简单 FormData，便于断言 multipart 字段
class FakeFormData {
  constructor() {
    this._parts = [];
  }
  append(key, value) {
    this._parts.push([key, value]);
  }
  get(key) {
    const hit = this._parts.find((part) => part[0] === key);
    return hit ? hit[1] : undefined;
  }
}

const documentInfo = {
  name: '演示.pptx',
  uri: 'file:///tmp/演示.pptx',
  localPath: '/tmp/演示.pptx',
  type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  size: 40960,
  documentType: 'powerpoint',
};

function mockSuccessFetch(statusUrl = '/api/v1/document-converter/status/task-1/') {
  global.fetch = jest.fn((url, options) => {
    if (options && options.method === 'POST') {
      return Promise.resolve({
        ok: true,
        status: 202,
        json: async () => ({ success: true, task_id: 'task-1', status_url: statusUrl }),
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: { status: 'completed', pdf_url: '/media/演示.pdf', download_mode: 'presigned' },
      }),
    });
  });
}

function findPostCall() {
  return global.fetch.mock.calls.find((call) => call[1] && call[1].method === 'POST');
}

describe('NonBlockingPPTProcessor', () => {
  let processor;
  let fakeRealm;

  beforeEach(() => {
    jest.clearAllMocks();

    fakeRealm = {
      write: jest.fn((fn) => fn()),
      create: jest.fn((name, payload) => ({ ...payload })),
      objectForPrimaryKey: jest.fn(() => null),
      delete: jest.fn(),
    };

    realmService.initialize.mockResolvedValue(undefined);
    realmService.getRealm.mockResolvedValue(fakeRealm);
    realmService.createObjectId.mockReturnValue('local-id-1');
    realmService.realmObjectToPlain.mockImplementation((obj) => obj);
    realmService.deleteById.mockResolvedValue(undefined);

    noteUplink.pushNoteSafe.mockResolvedValue({ pushed: true, serverId: 'server-id-1' });
    noteUplink.toServerNoteId.mockReturnValue('server-id-derived');

    RNFS.exists.mockResolvedValue(true);
    RNFS.stat.mockResolvedValue({ size: 40960 });
    RNFS.downloadFile.mockReturnValue({ promise: Promise.resolve({ statusCode: 200 }) });

    global.FormData = FakeFormData;

    processor = new NonBlockingPPTProcessor();
    processor.pollIntervalMs = 0;
    processor.pollMaxAttempts = 3;
  });

  it('成功链路：上传携带 note_id、202 轮询、下载 PDF 并回写 pdfPath', async () => {
    mockSuccessFetch();
    const stages = [];

    const result = await processor.runImport(documentInfo, (p) => stages.push(p.stage));

    // 上行拿 server id
    expect(noteUplink.pushNoteSafe).toHaveBeenCalledTimes(1);
    const pushedNote = noteUplink.pushNoteSafe.mock.calls[0][0];
    expect(pushedNote._id).toBe('local-id-1');

    // convert 请求必须带 note_id（指向服务端已存在笔记）
    const postCall = findPostCall();
    expect(postCall).toBeTruthy();
    const body = postCall[1].body;
    expect(body.get('note_id')).toBe('server-id-1');
    expect(body.get('file')).toEqual(
      expect.objectContaining({ uri: '/tmp/演示.pptx', name: '演示.pptx' }),
    );
    expect(postCall[1].headers).toEqual({ Authorization: 'Bearer test-token' });

    // 轮询：GET status_url 解析为绝对地址
    const getCall = global.fetch.mock.calls.find((call) => !call[1] || call[1].method !== 'POST');
    expect(getCall[0]).toBe(
      'http://127.0.0.1:8001/api/v1/document-converter/status/task-1/',
    );

    // 下载
    expect(RNFS.downloadFile).toHaveBeenCalledTimes(1);
    expect(RNFS.downloadFile.mock.calls[0][0]).toEqual(
      expect.objectContaining({ toFile: 'test/documents/演示.pdf' }),
    );

    // 回写结果
    expect(result.success).toBe(true);
    expect(result.isOffline).toBe(false);
    expect(result.data.type).toBe('pdf');
    expect(result.data.file_type).toBe('pdf');
    expect(result.data.pdfPath).toBe('test/documents/演示.pdf');
    expect(result.data.file_uri).toBe('test/documents/演示.pdf');
    const meta = JSON.parse(result.data.metadata);
    expect(meta.conversionStatus).toBe('completed');
    expect(meta.serverNoteId).toBe('server-id-1');

    // 真实阶段驱动进度
    expect(stages).toEqual(
      expect.arrayContaining(['preparing', 'validating', 'uploading', 'converting', 'downloading']),
    );
  });

  it('离线：pushNoteSafe 返回未上行 → onError，不返回 success，且回滚本地笔记', async () => {
    noteUplink.pushNoteSafe.mockResolvedValue({ pushed: false, reason: 'offline' });
    fakeRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-id-1' });
    global.fetch = jest.fn();

    await expect(processor.runImport(documentInfo, () => {})).rejects.toThrow('服务暂时不可用');

    expect(global.fetch).not.toHaveBeenCalled();
    expect(fakeRealm.delete).toHaveBeenCalledTimes(1);
  });

  it('转换阶段网络失败 → onError（服务暂时不可用），不返回 success', async () => {
    fakeRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-id-1' });
    global.fetch = jest.fn(() => Promise.reject(new Error('Network request failed')));

    await expect(processor.runImport(documentInfo, () => {})).rejects.toThrow('服务暂时不可用');
    expect(fakeRealm.delete).toHaveBeenCalledTimes(1);
  });

  it('后端返回 500 → 抛出可理解的转换失败错误，不返回 success', async () => {
    fakeRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-id-1' });
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: false,
        status: 500,
        text: async () => 'converter crashed',
      }),
    );

    await expect(processor.runImport(documentInfo, () => {})).rejects.toThrow(
      /PPT转换失败（后端返回 500）/,
    );
    expect(fakeRealm.delete).toHaveBeenCalledTimes(1);
  });

  it('processPPTImport 对外契约：成功时 onComplete 收到 {success:true,data}', async () => {
    mockSuccessFetch();

    const result = await new Promise((resolve, reject) => {
      processor.processPPTImport(
        documentInfo,
        () => {},
        (r) => resolve(r),
        (e) => reject(e),
      );
    });

    expect(result.success).toBe(true);
    expect(result.data.pdfPath).toBe('test/documents/演示.pdf');
  });

  it('processPPTImport 对外契约：失败时 onError 被调用且无 success', async () => {
    noteUplink.pushNoteSafe.mockResolvedValue({ pushed: false, reason: 'offline' });
    global.fetch = jest.fn();

    const error = await new Promise((resolve) => {
      processor.processPPTImport(
        documentInfo,
        () => {},
        () => {
          throw new Error('不应成功的 onComplete 被调用');
        },
        (e) => resolve(e),
      );
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('服务暂时不可用');
  });
});
