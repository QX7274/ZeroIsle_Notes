/**
 * NA-FILE-04：PDF 目录/缩略图服务契约。
 *
 * 原生模块用注入桩验证参数收敛与数据整形；真实 PDFKit/PdfRenderer 渲染
 * 需要设备，不在这里伪造。
 */
const {
  isPdfToolsAvailable,
  loadPdfOutline,
  flattenPdfOutline,
  loadPdfThumbnails,
} = require('../pdfToolsService');

describe('pdfToolsService', () => {
  test('模块缺失时返回不支持而不是抛错', async () => {
    expect(isPdfToolsAvailable(null)).toBe(false);
    await expect(
      loadPdfOutline('file:///tmp/a.pdf', { module: null }),
    ).resolves.toEqual({
      supported: false,
      items: [],
      reason: '当前平台不支持读取 PDF 目录',
    });
    await expect(
      loadPdfThumbnails('file:///tmp/a.pdf', { module: null }),
    ).resolves.toEqual([]);
  });

  test('读取目录并保留 supported=false 的平台限制', async () => {
    const getOutline = jest
      .fn()
      .mockResolvedValueOnce({ supported: true, items: [{ title: '第一章', page: 1 }] })
      .mockResolvedValueOnce({ supported: false, items: [] });
    const module = { getOutline, getThumbnails: jest.fn() };

    const supported = await loadPdfOutline('file:///tmp/a.pdf', { module });
    expect(getOutline).toHaveBeenCalledWith('file:///tmp/a.pdf');
    expect(supported.supported).toBe(true);
    expect(supported.items).toHaveLength(1);
    expect(supported.reason).toBe('');

    const unsupported = await loadPdfOutline('file:///tmp/a.pdf', { module });
    expect(unsupported.supported).toBe(false);
    expect(unsupported.items).toEqual([]);
    expect(unsupported.reason).toBe('当前平台不支持读取 PDF 目录');
  });

  test('目录树拍平保留层级并生成不冲突的 key', () => {
    const flat = flattenPdfOutline([
      {
        title: '第一章',
        page: 1,
        children: [{ title: '1.1', page: 2 }],
      },
      {
        title: '第二章',
        page: 5,
        children: [{ title: '2.1', page: 6 }],
      },
    ]);

    expect(flat.map(item => [item.depth, item.page, item.title])).toEqual([
      [0, 1, '第一章'],
      [1, 2, '1.1'],
      [0, 5, '第二章'],
      [1, 6, '2.1'],
    ]);
    expect(new Set(flat.map(item => item.key)).size).toBe(flat.length);
    expect(flattenPdfOutline(null)).toEqual([]);
  });

  test('目录项缺失标题/页码时给出可渲染兜底', () => {
    expect(flattenPdfOutline([null, {}, { title: '  ', page: 'x' }])).toEqual(
      [],
    );
    expect(flattenPdfOutline([{ page: 3 }])).toEqual([
      { key: '0', title: '未命名章节', page: 3, depth: 0 },
    ]);
  });

  test('缩略图参数收敛并转成 data URI', async () => {
    const getThumbnails = jest.fn().mockResolvedValue([
      {
        page: 3,
        data: 'QUJD',
        mime: 'image/jpeg',
        width: 160,
        height: 220,
      },
      { page: 4, data: '', mime: 'image/jpeg' },
    ]);
    const module = { getOutline: jest.fn(), getThumbnails };

    const items = await loadPdfThumbnails('file:///tmp/a.pdf', {
      module,
      startPage: 3,
      count: 999,
      width: 999,
    });

    expect(getThumbnails).toHaveBeenCalledWith(
      'file:///tmp/a.pdf',
      3,
      50,
      480,
    );
    expect(items).toEqual([
      {
        page: 3,
        dataUri: 'data:image/jpeg;base64,QUJD',
        width: 160,
        height: 220,
      },
    ]);
  });

  test('缩略图默认批次与非数组返回值安全', async () => {
    const getThumbnails = jest.fn().mockResolvedValue(null);
    const module = { getOutline: jest.fn(), getThumbnails };
    await expect(
      loadPdfThumbnails('file:///tmp/a.pdf', { module }),
    ).resolves.toEqual([]);
    expect(getThumbnails).toHaveBeenCalledWith(
      'file:///tmp/a.pdf',
      1,
      12,
      160,
    );
  });

  test('空文件地址抛出可读错误', async () => {
    const module = { getOutline: jest.fn(), getThumbnails: jest.fn() };
    await expect(loadPdfOutline('', { module })).rejects.toThrow(
      '缺少 PDF 文件地址',
    );
    await expect(
      loadPdfThumbnails('   ', { module }),
    ).rejects.toThrow('缺少 PDF 文件地址');
  });
});
