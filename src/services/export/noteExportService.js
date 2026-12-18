/**
 * 笔记导出格式化（纯函数）。
 *
 * 导出的正文由 `resolveItemContent` 按 id 从本地库读取（列表项通常只有摘要），
 * 这里只负责把正文转成目标格式并生成安全文件名，不触碰文件系统，便于 Jest 覆盖。
 */

const MARKDOWN_NOTE_TYPES = new Set(['markdown', 'md']);

export const isMarkdownNote = note =>
  MARKDOWN_NOTE_TYPES.has(
    String(note?.type || note?.noteType || '').toLowerCase(),
  );

const normalizeTitle = note => String(note?.title || '').trim();

/** 去掉 Markdown 语法，得到适合 .txt 阅读的纯文本。 */
export const stripMarkdown = (content = '') => {
  const source = String(content || '');
  return source
    .replace(/```[\s\S]*?```/g, match =>
      match.replace(/^```[^\n]*\n?/, '').replace(/```$/, ''),
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/** Markdown 笔记原样导出；其它类型补一行标题，保证 .md 打开有上下文。 */
export const toMarkdown = (note, content = '') => {
  const body = String(content || '');
  if (isMarkdownNote(note)) {
    return body;
  }
  const title = normalizeTitle(note);
  return title ? `# ${title}\n\n${body}`.trim() : body;
};

export const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** 简单 HTML 导出：标题 + 转义后的正文，避免把用户内容当 HTML 执行。 */
export const toHtml = (note, content = '') => {
  const title = normalizeTitle(note) || '笔记';
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head><meta charset="utf-8" />',
    `<title>${escapeHtml(title)}</title>`,
    '</head>',
    '<body>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<pre>${escapeHtml(content)}</pre>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
};

export const formatNoteContent = (note, content = '', format = 'txt') => {
  switch (format) {
    case 'md':
    case 'markdown':
      return toMarkdown(note, content);
    case 'html':
      return toHtml(note, content);
    case 'txt':
    case 'text':
    default:
      return isMarkdownNote(note)
        ? stripMarkdown(content)
        : String(content || '');
  }
};

/** 文件名去除路径分隔符/系统保留字符，避免导出到 Download 时失败。 */
export const buildExportFileName = (note, format = 'txt') => {
  const base = normalizeTitle(note)
    .replace(/[\\/:*?"<>|\n\r\t]/g, '_')
    .replace(/^\.+$/, '')
    .slice(0, 80)
    .trim();
  const extension =
    format === 'md' || format === 'markdown'
      ? 'md'
      : format === 'html'
        ? 'html'
        : 'txt';
  return `${base || '笔记'}.${extension}`;
};

export default {
  isMarkdownNote,
  stripMarkdown,
  toMarkdown,
  toHtml,
  escapeHtml,
  formatNoteContent,
  buildExportFileName,
};
