/**
 * documentConversionClient：真实后端异步转换链路（202 → 轮询 → 下载）。
 * 覆盖：成功、任务 failed、缺 task_id、缺 pdf_url、缺 serverNoteId。
 */
import RNFS from 'react-native-fs';

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/docs',
  downloadFile: jest.fn(),
}));

jest.mock('../../../config', () => ({
  API_URL: 'http://localhost:8000',
}));

jest.mock('../../auth/tokenService', () => ({
  __esModule: true,
  default: {
    getAccessToken: jest.fn(async () => ({ token: 'test-token' })),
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

const client = require('../documentConversionClient').default;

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

const baseArgs = {
  uploadUri: 'file:///tmp/报告.docx',
  fileName: '报告.docx',
  mimeType: 'application/msword',
  serverNoteId: 'server-1',
  pollIntervalMs: 0,
};

describe('documentConversionClient.convertDocumentToPdf', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
    RNFS.downloadFile.mockReset();
    RNFS.downloadFile.mockReturnValue({
      promise: Promise.resolve({ statusCode: 200 }),
    });
  });

  it('202 → completed → 下载 PDF，返回 pdfPath/pdfFileName/attachmentId/task', async () => {
    global.fetch
      .mockResolvedValueOnce(
        mockJson(
          {
            success: true,
            task_id: 'task-1',
            status_url: '/api/v1/document-converter/status/task-1/',
            attachment_id: 'att-1',
          },
          202,
        ),
      )
      .mockResolvedValueOnce(
        mockJson({
          success: true,
          data: {
            status: 'completed',
            progress: 100,
            pdf_url: 'https://cdn.example.com/out.pdf',
            download_mode: 'presigned',
            filename: '报告.pdf',
          },
        }),
      );

    const onProgress = jest.fn();
    const result = await client.convertDocumentToPdf({ ...baseArgs, onProgress });

    // 上传请求：multipart 带 file + note_id
    const convertCall = global.fetch.mock.calls[0];
    expect(convertCall[0]).toContain('/document-converter/convert/');
    expect(convertCall[1].method).toBe('POST');
    expect(findPart(convertCall[1].body, 'file')).toBeTruthy();
    expect(findPart(convertCall[1].body, 'note_id')).toBe('server-1');

    // 按 status_url 轮询
    expect(global.fetch.mock.calls[1][0]).toContain('/status/task-1/');
    expect(global.fetch.mock.calls[1][1].method).toBe('GET');

    // 下载 pdf_url 到本地
    expect(RNFS.downloadFile).toHaveBeenCalledTimes(1);
    expect(RNFS.downloadFile.mock.calls[0][0].fromUrl).toBe('https://cdn.example.com/out.pdf');
    expect(RNFS.downloadFile.mock.calls[0][0].toFile).toBe('/docs/报告.pdf');

    expect(result.pdfPath).toBe('/docs/报告.pdf');
    expect(result.pdfFileName).toBe('报告.pdf');
    expect(result.attachmentId).toBe('att-1');
    expect(result.task.status).toBe('completed');
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'complete', progress: 100 }),
    );
  });

  it('任务 failed 时抛出 error_message 且不下载', async () => {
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
          data: { status: 'failed', progress: 100, error_message: '转换引擎崩溃' },
        }),
      );

    await expect(client.convertDocumentToPdf({ ...baseArgs })).rejects.toThrow(/转换引擎崩溃/);
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('202 缺 task_id 时抛契约异常且不下载', async () => {
    global.fetch.mockResolvedValueOnce(
      mockJson({ success: true, message: '已开始' }, 202),
    );

    await expect(client.convertDocumentToPdf({ ...baseArgs })).rejects.toThrow(/task_id/);
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('completed 缺 pdf_url 时抛错且不下载', async () => {
    global.fetch
      .mockResolvedValueOnce(
        mockJson(
          { success: true, task_id: 'task-2', status_url: '/api/v1/document-converter/status/task-2/' },
          202,
        ),
      )
      .mockResolvedValueOnce(
        mockJson({ success: true, data: { status: 'completed', progress: 100 } }),
      );

    await expect(client.convertDocumentToPdf({ ...baseArgs })).rejects.toThrow(/pdf_url/);
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });

  it('缺 serverNoteId 时直接抛错且不发请求', async () => {
    await expect(
      client.convertDocumentToPdf({ ...baseArgs, serverNoteId: null }),
    ).rejects.toThrow(/note_id/);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });
});
