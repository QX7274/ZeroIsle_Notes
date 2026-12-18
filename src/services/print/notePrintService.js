/**
 * 文本笔记打印（NA-DATA-11）。
 *
 * 通过自建原生模块 `TextPrint` 调起系统打印面板：Android 的打印面板可直接
 * 「另存为 PDF」，iOS 走 AirPrint / 系统分享；不在应用内虚构 PDF 文件。
 * 只支持正文型笔记（text/markdown/card），PDF/画布/文件等其它类型不显示入口。
 *
 * 防注入：标题与正文都先转义再拼 HTML；Android 侧打印 WebView 关闭 JavaScript，
 * iOS 侧只交给 UIMarkupTextPrintFormatter，避免笔记内容执行脚本。
 */
import { NativeModules } from 'react-native';

const TEXT_LIKE_TYPES = new Set(['', 'text', 'markdown', 'card']);

export const isPrintableTextNote = note => {
  if (!note) {
    return false;
  }
  const type = String(note.type || note.noteType || note.note_type || '')
    .trim()
    .toLowerCase();
  return TEXT_LIKE_TYPES.has(type);
};

export const escapeHtml = value =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** 生成打印用 HTML：纯文本按 pre-wrap 保留换行，不渲染原始 HTML/Markdown 标签。 */
export const buildPrintableHtml = (note, content) => {
  const title = escapeHtml(note?.title || note?.name || '未命名笔记');
  const body = escapeHtml(
    content === undefined || content === null
      ? note?.content || ''
      : content,
  );
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  body { font-family: -apple-system, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif; color: #111; margin: 24px; font-size: 14px; line-height: 1.7; }
  h1 { font-size: 22px; line-height: 1.35; margin: 0 0 16px; word-wrap: break-word; }
  .content { white-space: pre-wrap; word-wrap: break-word; overflow-wrap: anywhere; }
  .empty { color: #888; }
</style>
</head>
<body>
<h1>${title}</h1>
<div class="content${body ? '' : ' empty'}">${body || '（空白笔记）'}</div>
</body>
</html>`;
};

export const resolvePrintModule = () => NativeModules.TextPrint;

/**
 * 调起系统打印。`printModule` 仅供测试注入；生产使用原生 `TextPrint`。
 * 原生方法接收已转义的完整 HTML 与任务名，返回打印任务名（Android）或
 * 是否完成（iOS）；用户取消由系统面板处理，不作为异常抛出。
 */
export const printNote = async (note, content, options = {}) => {
  if (!isPrintableTextNote(note)) {
    throw new Error('当前笔记类型不支持打印');
  }
  const printModule = options.printModule || resolvePrintModule();
  if (!printModule || typeof printModule.printHtml !== 'function') {
    throw new Error('当前设备不支持系统打印');
  }
  const jobName =
    String(note?.title || note?.name || '').trim() || '零屿笔记';
  return printModule.printHtml(
    buildPrintableHtml(note, content),
    jobName,
  );
};

export default {
  isPrintableTextNote,
  escapeHtml,
  buildPrintableHtml,
  resolvePrintModule,
  printNote,
};
