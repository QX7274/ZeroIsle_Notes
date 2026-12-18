/**
 * 原生视图截图转 PDF 分享（NA-PAGED-07 / NA-CANVAS-05）行为测试。
 *
 * 重点：
 * - 截图文件交给原生 NotePDFExport，再把返回的 PDF 路径交给系统分享；
 * - 模块缺失 / 截图失败 / 原生生成失败都要抛出；
 * - 标题生成安全 PDF 文件名。
 */
const mockCreatePdfFromImages = jest.fn();

jest.mock('react-native', () => ({
  NativeModules: {
    NotePDFExport: {
      createPdfFromImages: (...args) => mockCreatePdfFromImages(...args),
    },
  },
}));
jest.mock('react-native-view-shot', () => ({
  captureRef: jest.fn(),
}));
jest.mock('react-native-share', () => ({
  __esModule: true,
  default: { open: jest.fn() },
}));

const { captureRef } = require('react-native-view-shot');
const Share = require('react-native-share').default;

const {
  buildSharePdfFileName,
  isPdfExportAvailable,
  shareViewAsPdf,
} = require('../shareViewAsPdf');

describe('shareViewAsPdf', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Share.open.mockResolvedValue({});
    mockCreatePdfFromImages.mockResolvedValue('/tmp/note-pdf/笔记.pdf');
  });

  test('截图交给原生生成 PDF，再把 PDF 路径转 file:// 分享', async () => {
    captureRef.mockResolvedValue('/tmp/note-shot.png');
    const viewRef = { current: { id: 1 } };

    const path = await shareViewAsPdf(viewRef, {
      fileName: '我的画布.pdf',
      title: '我的画布',
    });

    expect(captureRef).toHaveBeenCalledWith(viewRef, {
      format: 'png',
      quality: 0.95,
      result: 'tmpfile',
    });
    expect(mockCreatePdfFromImages).toHaveBeenCalledWith(
      ['/tmp/note-shot.png'],
      '我的画布.pdf',
    );
    expect(Share.open).toHaveBeenCalledWith({
      url: 'file:///tmp/note-pdf/笔记.pdf',
      type: 'application/pdf',
      filename: '我的画布.pdf',
      title: '我的画布',
      failOnCancel: false,
    });
    expect(path).toBe('/tmp/note-pdf/笔记.pdf');
  });

  test('原生已返回 file:// 时不重复加前缀', async () => {
    captureRef.mockResolvedValue('/tmp/a.png');
    mockCreatePdfFromImages.mockResolvedValue('file:///tmp/a.pdf');
    await shareViewAsPdf({});
    expect(Share.open.mock.calls[0][0].url).toBe('file:///tmp/a.pdf');
  });

  test('没有视图时抛出，不截图也不调用原生', async () => {
    await expect(shareViewAsPdf(null)).rejects.toThrow('视图尚未准备好');
    expect(captureRef).not.toHaveBeenCalled();
    expect(mockCreatePdfFromImages).not.toHaveBeenCalled();
  });

  test('截图返回空路径时抛出，不生成也不分享', async () => {
    captureRef.mockResolvedValue('');
    await expect(shareViewAsPdf({})).rejects.toThrow('截图失败');
    expect(mockCreatePdfFromImages).not.toHaveBeenCalled();
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('原生生成失败时错误向上抛，不打开分享面板', async () => {
    captureRef.mockResolvedValue('/tmp/a.png');
    mockCreatePdfFromImages.mockRejectedValue(new Error('PDF_EXPORT_FAILED'));
    await expect(shareViewAsPdf({})).rejects.toThrow('PDF_EXPORT_FAILED');
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('原生返回空路径时抛出', async () => {
    captureRef.mockResolvedValue('/tmp/a.png');
    mockCreatePdfFromImages.mockResolvedValue('');
    await expect(shareViewAsPdf({})).rejects.toThrow('PDF 生成失败');
    expect(Share.open).not.toHaveBeenCalled();
  });

  test('模块可用性探测与文件名安全化', () => {
    expect(isPdfExportAvailable()).toBe(true);
    expect(buildSharePdfFileName(' 项目/周报:初稿* ')).toBe(
      '项目_周报_初稿_.pdf',
    );
    expect(buildSharePdfFileName('', '分页笔记')).toBe('分页笔记.pdf');
  });
});
