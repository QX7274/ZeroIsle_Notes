/**
 * 原生视图截图转 PDF 并分享（NA-PAGED-07 / NA-CANVAS-05）。
 *
 * 项目里没有能生成 PDF 的 JS 依赖：react-native-view-shot 只能截 PNG，
 * TextPrint 走系统打印面板、不落文件。这里先把视图截成 PNG，再交给自建
 * 原生模块 NotePDFExport 按 A4 生成 PDF（Android PdfDocument / iOS
 * UIGraphicsPDFRenderer），最后由系统分享面板另存或发送。
 *
 * 任何一步失败都必须抛出，调用方据此显示可见错误——不能把「没生成文件」
 * 当成一次成功的导出。
 */

import { NativeModules } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import Share from 'react-native-share';

const ILLEGAL_FILE_CHARS = /[\\/:*?"<>|]/g;

/** 把标题转成安全的 PDF 文件名；空标题回退 fallback。 */
export const buildSharePdfFileName = (title, fallback = 'note') => {
  const safe = String(title || '')
    .trim()
    .replace(ILLEGAL_FILE_CHARS, '_');
  return `${safe || fallback}.pdf`;
};

/** 原生模块可能不存在（例如尚未重新编译安装），调用方需要先探测。 */
export const isPdfExportAvailable = () => {
  const module = NativeModules?.NotePDFExport;
  return Boolean(module && typeof module.createPdfFromImages === 'function');
};

/**
 * @param {object|number} viewRef 原生视图 ref（或 node handle）
 * @param {{fileName?: string, title?: string}} options
 * @returns {Promise<string>} 生成的 PDF 临时文件路径
 */
export async function shareViewAsPdf(viewRef, options = {}) {
  if (!viewRef) {
    throw new Error('视图尚未准备好，无法导出 PDF');
  }
  const module = NativeModules?.NotePDFExport;
  if (!module || typeof module.createPdfFromImages !== 'function') {
    throw new Error('当前安装不支持 PDF 导出，请更新应用后重试');
  }
  const { fileName = 'note.pdf', title = '导出笔记' } = options;
  const screenshotPath = await captureRef(viewRef, {
    format: 'png',
    quality: 0.95,
    result: 'tmpfile',
  });
  if (!screenshotPath) {
    throw new Error('截图失败，未生成 PDF');
  }
  const pdfPath = await module.createPdfFromImages(
    [String(screenshotPath)],
    fileName,
  );
  if (!pdfPath) {
    throw new Error('PDF 生成失败，请稍后重试');
  }
  const url = String(pdfPath).startsWith('file://')
    ? String(pdfPath)
    : `file://${pdfPath}`;
  await Share.open({
    url,
    type: 'application/pdf',
    filename: fileName,
    title,
    failOnCancel: false,
  });
  return pdfPath;
}
