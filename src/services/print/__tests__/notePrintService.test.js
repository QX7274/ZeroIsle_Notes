/**
 * NA-DATA-11：文本笔记打印服务。
 *
 * 只验证 HTML 生成与原生打印调用契约；系统打印面板、PDF 另存与设备排版
 * 需要真实 Android/iOS 环境，这里不伪造。
 */
const {
  isPrintableTextNote,
  escapeHtml,
  buildPrintableHtml,
  printNote,
} = require('../notePrintService');

describe('notePrintService', () => {
  test('只有正文型笔记可打印', () => {
    expect(isPrintableTextNote({ type: 'text' })).toBe(true);
    expect(isPrintableTextNote({ noteType: 'markdown' })).toBe(true);
    expect(isPrintableTextNote({ note_type: 'card' })).toBe(true);
    expect(isPrintableTextNote({ type: '' })).toBe(true);
    expect(isPrintableTextNote({ type: 'pdf' })).toBe(false);
    expect(isPrintableTextNote({ type: 'canvas' })).toBe(false);
    expect(isPrintableTextNote(null)).toBe(false);
  });

  test('HTML 转义标题与正文，禁止原始标签执行', () => {
    expect(escapeHtml(`<script>"x"&'`)).toBe(
      '&lt;script&gt;&quot;x&quot;&amp;&#39;',
    );

    const html = buildPrintableHtml(
      { title: '<img src=x onerror=alert(1)>' },
      '正文\n<script>alert(1)</script>',
    );
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('正文\n&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('white-space: pre-wrap');
  });

  test('缺失标题/正文使用可打印的兜底文案', () => {
    const html = buildPrintableHtml({}, '');
    expect(html).toContain('未命名笔记');
    expect(html).toContain('（空白笔记）');
    expect(html).toContain('class="content empty"');
  });

  test('printNote 调起原生系统打印并返回 jobName', async () => {
    const printHtml = jest.fn(async () => '打印任务');
    const result = await printNote(
      { type: 'text', title: '/  会议纪要  /' },
      '第一行\n第二行',
      { printModule: { printHtml } },
    );

    expect(printHtml).toHaveBeenCalledTimes(1);
    const [html, jobName] = printHtml.mock.calls[0];
    expect(jobName).toBe('/  会议纪要  /');
    expect(html).toContain('第一行\n第二行');
    expect(result).toBe('打印任务');
  });

  test('非正文笔记与缺少原生模块都给出可读错误', async () => {
    await expect(
      printNote({ type: 'pdf' }, 'x', {
        printModule: { printHtml: jest.fn() },
      }),
    ).rejects.toThrow('不支持打印');

    await expect(
      printNote({ type: 'text' }, 'x', { printModule: null }),
    ).rejects.toThrow('不支持系统打印');

    await expect(
      printNote({ type: 'text' }, 'x', { printModule: { print: jest.fn() } }),
    ).rejects.toThrow('不支持系统打印');
  });
});
