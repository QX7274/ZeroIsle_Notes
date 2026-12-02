import RNFS from 'react-native-fs';
import networkErrorService from '../../networkErrorService';

// --- mocks ---------------------------------------------------------------
jest.mock('../documentConversionClient', () => ({
  __esModule: true,
  default: { convertDocumentToPdf: jest.fn() },
}));

jest.mock('../../notes/noteUplink', () => {
  const actual = jest.requireActual('../../notes/noteUplink');
  return {
    __esModule: true,
    ...actual,
    pushNoteSafe: jest.fn(),
  };
});

var mockRealm;
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn(async () => mockRealm) },
}));

import documentConversionService from '../documentConversionService';
import documentConversionClient from '../documentConversionClient';
import { pushNoteSafe } from '../../notes/noteUplink';

// Helpers ----------------------------------------------------------------
const emptyRealm = () => ({
  objects: jest.fn(() => ({ filtered: () => [] })),
  objectForPrimaryKey: jest.fn(() => null),
});

describe('DocumentConversionService.convertToPDFTraditional (委派)', () => {
  let uploadSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    RNFS.exists.mockResolvedValue(true);
    RNFS.stat.mockResolvedValue({ size: 1024 });
    uploadSpy = jest.spyOn(documentConversionService, 'convertViaUpload');
  });

  afterEach(() => {
    uploadSpy.mockRestore();
  });

  test('委派上传链路并返回 pdfPath（不再返回 pdfBase64）', async () => {
    const progress = jest.fn();
    uploadSpy.mockResolvedValue({
      pdfPath: '/docs/report.pdf',
      pdfFileName: 'report.pdf',
      attachmentId: 'att-1',
      task: { status: 'completed' },
    });

    const result = await documentConversionService.convertToPDFTraditional(
      '/tmp/report.docx',
      { onProgress: progress },
    );

    expect(uploadSpy).toHaveBeenCalledWith(
      '/tmp/report.docx',
      'report.docx',
      'docx',
      progress,
      null,
      null,
    );
    expect(result).toMatchObject({
      success: true,
      pdfPath: '/docs/report.pdf',
      pdfFileName: 'report.pdf',
      attachmentId: 'att-1',
      originalFile: '/tmp/report.docx',
    });
    expect(result.pdfBase64).toBeUndefined();
    expect(progress).toHaveBeenNthCalledWith(1, {
      stage: 'preparing',
      progress: 10,
      message: '正在准备文件...',
    });
  });

  test('文件不存在时抛错并上报错误服务', async () => {
    RNFS.exists.mockResolvedValue(false);
    const errorHandler = jest
      .spyOn(networkErrorService, 'handleDocumentConversionError')
      .mockImplementation(() => {});

    await expect(
      documentConversionService.convertToPDFTraditional('/tmp/missing.docx'),
    ).rejects.toThrow('文件不存在: /tmp/missing.docx');

    expect(errorHandler).toHaveBeenCalledWith(
      expect.objectContaining({ message: '文件不存在: /tmp/missing.docx' }),
      expect.objectContaining({ context: '文档转换' }),
    );
    errorHandler.mockRestore();
  });
});

describe('DocumentConversionService noteId 解析与真实链路', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    RNFS.exists.mockResolvedValue(true);
    RNFS.stat.mockResolvedValue({ size: 1024 });
    mockRealm = emptyRealm();
  });

  test('显式 noteId → 上行得到 serverId → 调用 client（serverNoteId）', async () => {
    mockRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-1' });
    pushNoteSafe.mockResolvedValue({ pushed: true, serverId: 'server-1' });
    documentConversionClient.convertDocumentToPdf.mockResolvedValue({
      pdfPath: '/docs/report.pdf',
      pdfFileName: 'report.pdf',
      attachmentId: 'att-1',
      task: { status: 'completed' },
    });

    const result = await documentConversionService.convertToPDFNonBlocking(
      '/tmp/report.docx',
      { noteId: 'local-1' },
    );

    expect(result).toMatchObject({
      success: true,
      pdfPath: '/docs/report.pdf',
      pdfFileName: 'report.pdf',
      attachmentId: 'att-1',
      originalFile: '/tmp/report.docx',
    });
    expect(pushNoteSafe).toHaveBeenCalledTimes(1);
    expect(documentConversionClient.convertDocumentToPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: 'report.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        serverNoteId: 'server-1',
      }),
    );
  });

  test('无 noteId 且 Realm 反查不到 → 抛缺 noteId，且不发起转换请求', async () => {
    await expect(
      documentConversionService.convertToPDFNonBlocking('/tmp/report.docx'),
    ).rejects.toThrow(/noteId/);

    expect(documentConversionClient.convertDocumentToPdf).not.toHaveBeenCalled();
  });

  test('离线时明确提示需要联网，且不发起转换请求', async () => {
    mockRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-1' });
    pushNoteSafe.mockResolvedValue({ pushed: false, reason: 'offline' });

    await expect(
      documentConversionService.convertToPDFNonBlocking('/tmp/report.docx', {
        noteId: 'local-1',
      }),
    ).rejects.toThrow(/联网/);

    expect(documentConversionClient.convertDocumentToPdf).not.toHaveBeenCalled();
  });

  test('上游转换失败的错误会被原样抛出', async () => {
    mockRealm.objectForPrimaryKey.mockReturnValue({ _id: 'local-1' });
    pushNoteSafe.mockResolvedValue({ pushed: true, serverId: 'server-1' });
    documentConversionClient.convertDocumentToPdf.mockRejectedValue(
      new Error('转换引擎崩溃'),
    );

    await expect(
      documentConversionService.convertToPDFNonBlocking('/tmp/report.docx', {
        noteId: 'local-1',
      }),
    ).rejects.toThrow('转换引擎崩溃');
  });
});
