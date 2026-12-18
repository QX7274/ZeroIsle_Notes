/**
 * PDF 文件级操作（NA-FILE-11）：打印与「另存为」。
 *
 * 系统分享面板能转发/另存，但不是专用入口，也不能打印。这里把两端原生的
 * `PDFTools.printPdf` / `PDFTools.savePdfAs` 收敛成一个可测试的服务：
 * - 打印：交给系统打印框架，用户可选打印机或「另存为 PDF」；
 * - 另存为：打开系统「创建文档」选择器，把当前 PDF 复制到用户选择的位置。
 *
 * 模块缺失时抛出 code=PDF_ACTION_UNAVAILABLE，调用方应给出可见提示，
 * 不能把不可用伪装成成功。
 */

import { NativeModules } from 'react-native';

export const PDF_ACTION_UNAVAILABLE = 'PDF_ACTION_UNAVAILABLE';

const resolveModule = () => NativeModules?.PDFTools;

const requireMethod = (method) => {
  const module = resolveModule();
  if (!module || typeof module[method] !== 'function') {
    const error = new Error('当前安装不支持该 PDF 操作，请更新应用后重试');
    error.code = PDF_ACTION_UNAVAILABLE;
    throw error;
  }
  return module;
};

export const isPdfPrintAvailable = () =>
  typeof resolveModule()?.printPdf === 'function';

export const isPdfSaveAsAvailable = () =>
  typeof resolveModule()?.savePdfAs === 'function';

/** 生成另存为对话框里的默认文件名，去掉路径非法字符并补 .pdf */
export const buildPdfSaveFileName = (title, fallback = 'note') => {
  const raw = String(title || '').trim() || fallback;
  const sanitized = raw.replace(/[\\/:*?"<>|]/g, '_').replace(/\.pdf$/i, '');
  const base = sanitized.trim() || fallback;
  return `${base}.pdf`;
};

/**
 * 打印当前 PDF。
 * @param {string} uri 本地文件路径或 content:// URI
 * @param {string} [jobName] 打印任务名（默认「ZeroIsle 笔记」）
 * @returns {Promise<{completed: boolean}>}
 */
export async function printPdf(uri, jobName) {
  if (!uri) {
    throw new Error('当前没有可打印的 PDF 文件');
  }
  const module = requireMethod('printPdf');
  const result = await module.printPdf(
    String(uri),
    String(jobName || 'ZeroIsle 笔记'),
  );
  return result && typeof result === 'object' ? result : { completed: true };
}

/**
 * 另存为：打开系统文件选择器，把 PDF 复制到用户选择的位置。
 * 用户取消时原生 reject code=CANCELED，调用方应静默忽略。
 * @param {string} uri 本地文件路径或 content:// URI
 * @param {string} fileName 默认文件名
 * @returns {Promise<{uri?: string, canceled?: boolean}>}
 */
export async function savePdfAs(uri, fileName) {
  if (!uri) {
    throw new Error('当前没有可另存的 PDF 文件');
  }
  const module = requireMethod('savePdfAs');
  const result = await module.savePdfAs(
    String(uri),
    buildPdfSaveFileName(fileName),
  );
  return result && typeof result === 'object' ? result : {};
}

export default {
  PDF_ACTION_UNAVAILABLE,
  isPdfPrintAvailable,
  isPdfSaveAsAvailable,
  buildPdfSaveFileName,
  printPdf,
  savePdfAs,
};
