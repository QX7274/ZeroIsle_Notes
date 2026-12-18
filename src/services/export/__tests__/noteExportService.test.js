/**
 * 笔记导出格式化：列表项通常只有摘要，正文由调用方按 id 读取后传入。
 * 这里锁定格式转换、HTML 转义与文件名清理。
 */
const {
  buildExportFileName,
  formatNoteContent,
  isMarkdownNote,
  stripMarkdown,
  toHtml,
  toMarkdown,
} = require('../noteExportService');

describe('noteExportService', () => {
  test('识别 Markdown 笔记类型', () => {
    expect(isMarkdownNote({ type: 'markdown' })).toBe(true);
    expect(isMarkdownNote({ noteType: 'md' })).toBe(true);
    expect(isMarkdownNote({ type: 'card' })).toBe(false);
    expect(isMarkdownNote(null)).toBe(false);
  });

  test('Markdown 笔记原样导出，普通笔记补标题', () => {
    expect(toMarkdown({ type: 'markdown', title: '已带标题' }, '# 正文')).toBe('# 正文');
    expect(toMarkdown({ type: 'card', title: '卡片' }, '正文')).toBe('# 卡片\n\n正文');
    expect(toMarkdown({ type: 'card', title: '' }, '正文')).toBe('正文');
  });

  test('纯文本格式去除常见 Markdown 语法', () => {
    const markdown = [
      '# 标题',
      '',
      '**重点** 与 [链接](https://example.com)',
      '',
      '> 引用',
      '',
      '- 列表项',
      '- `代码`',
    ].join('\n');

    const plain = stripMarkdown(markdown);
    expect(plain).toContain('标题');
    expect(plain).toContain('重点 与 链接');
    expect(plain).not.toContain('**');
    expect(plain).not.toContain('[链接]');
    expect(plain).not.toContain('# ');
    expect(plain).not.toContain('> ');
    expect(plain).not.toContain('- ');
  });

  test('非 Markdown 笔记导出 txt 时保留原文', () => {
    expect(formatNoteContent({ type: 'card', title: '卡片' }, '原文 **不是** 语法', 'txt')).toBe(
      '原文 **不是** 语法',
    );
  });

  test('HTML 导出转义用户内容，避免注入', () => {
    const html = toHtml(
      { title: '<script>alert(1)</script>' },
      '<img src=x onerror=alert(2)>',
    );

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
  });

  test('文件名清理路径分隔符与保留字符，并生成正确扩展名', () => {
    expect(buildExportFileName({ title: 'a/b:c*?"<>|' }, 'md')).toBe('a_b_c______.md');
    expect(buildExportFileName({ title: '   ' }, 'txt')).toBe('笔记.txt');
    expect(buildExportFileName({ title: '导出' }, 'html')).toBe('导出.html');
  });
});
