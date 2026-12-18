/**
 * NA-SEARCH-12：PDF 正文提取服务的平台优先级与结果归一化。
 *
 * 原生文本提取/OCR 本身属于设备证据；这里只验证 JS 编排不会在模块缺失时
 * 静默返回空数组，也不会把历史 NativePDFModule 接口丢掉。
 */
const mockPdfToolsExtract = jest.fn();
const mockLegacyExtract = jest.fn();

const nativeModules = {};

jest.mock('react-native', () => ({
  get NativeModules() {
    return nativeModules;
  },
}));

const pdfTextExtractionService = require('../pdfTextExtractionService').default;
const {buildPdfIndexText} = require('../pdfTextExtractionService');

describe('pdfTextExtractionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    nativeModules.PDFTools = {extractText: (...args) => mockPdfToolsExtract(...args)};
    nativeModules.NativePDFModule = {
      extractText: (...args) => mockLegacyExtract(...args),
    };
  });

  test('优先使用 PDFTools 并去掉 file:// 前缀', async () => {
    mockPdfToolsExtract.mockResolvedValue([
      {page: 1, text: '第一页'},
      {page: 2, text: '第二页'},
    ]);

    await expect(
      pdfTextExtractionService.extractText('file:///tmp/a.pdf'),
    ).resolves.toEqual([
      {page: 1, text: '第一页'},
      {page: 2, text: '第二页'},
    ]);
    expect(mockPdfToolsExtract).toHaveBeenCalledWith('/tmp/a.pdf');
    expect(mockLegacyExtract).not.toHaveBeenCalled();
  });

  test('PDFTools 缺失时回退历史 NativePDFModule', async () => {
    nativeModules.PDFTools = undefined;
    mockLegacyExtract.mockResolvedValue([{page: 1, text: 'legacy'}]);

    await expect(pdfTextExtractionService.extractText('/tmp/a.pdf')).resolves.toEqual([
      {page: 1, text: 'legacy'},
    ]);
    expect(mockLegacyExtract).toHaveBeenCalledWith('/tmp/a.pdf');
  });

  test('归一化缺字段与非法页数组', async () => {
    mockPdfToolsExtract.mockResolvedValue([
      {text: 'no page'},
      null,
      {page: 3, text: 42},
    ]);

    await expect(pdfTextExtractionService.extractText('/tmp/a.pdf')).resolves.toEqual([
      {page: 1, text: 'no page'},
      {page: 3, text: ''},
    ]);

    mockPdfToolsExtract.mockResolvedValue(null);
    await expect(pdfTextExtractionService.extractText('/tmp/a.pdf')).resolves.toEqual([]);
  });

  test('两端模块都缺失时抛出可识别错误，不返回空数组', async () => {
    nativeModules.PDFTools = {};
    nativeModules.NativePDFModule = {};
    await expect(pdfTextExtractionService.extractText('/tmp/a.pdf')).rejects.toMatchObject({
      code: 'PDF_TEXT_UNAVAILABLE',
    });
  });

  test('空 URI 直接拒绝', async () => {
    await expect(pdfTextExtractionService.extractText('')).rejects.toThrow(
      'URI is required.',
    );
    expect(mockPdfToolsExtract).not.toHaveBeenCalled();
  });

  test('逐页文本拼成索引文本并按上限截断', () => {
    expect(buildPdfIndexText([])).toBe('');
    expect(
      buildPdfIndexText([
        {page: 1, text: '第一页'},
        {page: 2, text: '  第二页  '},
        {page: 3, text: null},
      ]),
    ).toBe('第一页\n  第二页');
    expect(buildPdfIndexText([{page: 1, text: 'abcdef'}], 3)).toBe('abc');
    expect(buildPdfIndexText([{page: 1, text: 'abc'}], 0)).toBe('');
  });
});
