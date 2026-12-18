/**
 * NA-FILE-11：PDF 打印 / 另存为服务。
 *
 * 只验证 JS 侧编排：可用性探测、文件名清洗、参数透传、模块缺失与取消上抛。
 * 系统打印面板与文件选择器属于设备证据，不在本套件伪装。
 */
const mockPrintPdf = jest.fn();
const mockSavePdfAs = jest.fn();

const nativeModules = {
  PDFTools: {
    printPdf: (...args) => mockPrintPdf(...args),
    savePdfAs: (...args) => mockSavePdfAs(...args),
  },
};

jest.mock('react-native', () => ({
  get NativeModules() {
    return nativeModules;
  },
}));

const {
  PDF_ACTION_UNAVAILABLE,
  isPdfPrintAvailable,
  isPdfSaveAsAvailable,
  buildPdfSaveFileName,
  printPdf,
  savePdfAs,
} = require('../pdfFileActionsService');

describe('pdfFileActionsService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    nativeModules.PDFTools = {
      printPdf: (...args) => mockPrintPdf(...args),
      savePdfAs: (...args) => mockSavePdfAs(...args),
    };
  });

  test('可用性探测跟随原生方法', () => {
    expect(isPdfPrintAvailable()).toBe(true);
    expect(isPdfSaveAsAvailable()).toBe(true);
    nativeModules.PDFTools = {};
    expect(isPdfPrintAvailable()).toBe(false);
    expect(isPdfSaveAsAvailable()).toBe(false);
  });

  test('打印透传 URI 与任务名', async () => {
    mockPrintPdf.mockResolvedValue({completed: true});
    await expect(printPdf('/tmp/a.pdf', '我的笔记')).resolves.toEqual({
      completed: true,
    });
    expect(mockPrintPdf).toHaveBeenCalledWith('/tmp/a.pdf', '我的笔记');
  });

  test('另存为清洗非法字符并补 .pdf', async () => {
    mockSavePdfAs.mockResolvedValue({uri: 'content://saved/1'});
    await expect(savePdfAs('/tmp/a.pdf', '报告/终稿.pdf')).resolves.toEqual({
      uri: 'content://saved/1',
    });
    expect(mockSavePdfAs).toHaveBeenCalledWith(
      '/tmp/a.pdf',
      '报告_终稿.pdf',
    );
    expect(buildPdfSaveFileName('', 'note')).toBe('note.pdf');
    expect(buildPdfSaveFileName('a:b*c')).toBe('a_b_c.pdf');
  });

  test('模块缺失抛出可识别的不可用错误', async () => {
    nativeModules.PDFTools = {};
    await expect(printPdf('/tmp/a.pdf')).rejects.toMatchObject({
      code: PDF_ACTION_UNAVAILABLE,
    });
    await expect(savePdfAs('/tmp/a.pdf', 'a')).rejects.toMatchObject({
      code: PDF_ACTION_UNAVAILABLE,
    });
  });

  test('用户取消的原生错误原样上抛', async () => {
    const cancel = Object.assign(new Error('cancel'), {code: 'CANCELED'});
    mockSavePdfAs.mockRejectedValue(cancel);
    await expect(savePdfAs('/tmp/a.pdf', 'a')).rejects.toBe(cancel);
  });

  test('空 URI 不调用原生', async () => {
    await expect(printPdf('')).rejects.toThrow('当前没有可打印的 PDF 文件');
    await expect(savePdfAs('', 'a')).rejects.toThrow('当前没有可另存的 PDF 文件');
    expect(mockPrintPdf).not.toHaveBeenCalled();
    expect(mockSavePdfAs).not.toHaveBeenCalled();
  });
});
