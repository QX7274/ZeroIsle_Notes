import { NativeModules } from 'react-native';

/**
 * 从 PDF 文件提取逐页纯文本（NA-FILE-03 / NA-SEARCH-12）。
 *
 * 优先级：
 * 1. `PDFTools.extractText`：两端均已实现。iOS 读 PDFKit 文本层；Android
 *    用 PdfRenderer + ML Kit OCR（无内置文本层 API，扫描件也能识别，但不是
 *    逐字精确结果）。
 * 2. `NativePDFModule.extractText`：历史接口，保留给旧安装/独立测试桩。
 *
 * 返回 [{page, text}]（page 为 1 基）。模块缺失时抛出可识别错误，不返回空数组。
 */
const resolveExtractor = () => {
  const tools = NativeModules?.PDFTools;
  if (tools && typeof tools.extractText === 'function') {
    return (...args) => tools.extractText(...args);
  }
  const legacy = NativeModules?.NativePDFModule;
  if (legacy && typeof legacy.extractText === 'function') {
    return (...args) => legacy.extractText(...args);
  }
  const error = new Error('当前安装不支持提取 PDF 文本，请更新应用后重试');
  error.code = 'PDF_TEXT_UNAVAILABLE';
  throw error;
};

const normalizePages = (pagesText) => {
  if (!Array.isArray(pagesText)) {
    return [];
  }
  return pagesText
    .filter(item => item && typeof item === 'object')
    .map((item, index) => ({
      page: Number.isFinite(Number(item.page)) ? Number(item.page) : index + 1,
      text: typeof item.text === 'string' ? item.text : '',
    }));
};

/**
 * 把逐页结果拼成写入 `note.pdfText` 的索引文本。
 * 空数组返回空串；超过上限直接截断（与 buildNoteSearchText 同口径）。
 */
export const buildPdfIndexText = (pages, maxLength = 4000) => {
  const text = (Array.isArray(pages) ? pages : [])
    .map(page => (page && typeof page.text === 'string' ? page.text : ''))
    .join('\n')
    .trim();
  if (!text) {
    return '';
  }
  const limit = Number.isFinite(Number(maxLength))
    ? Math.max(0, Math.floor(Number(maxLength)))
    : 4000;
  return text.length > limit ? text.slice(0, limit) : text;
};

/**
 * 从PDF文件中提取纯文本内容
 * @param {string} uri - PDF文件的URI
 * @returns {Promise<Array<{page: number, text: string}>>} - 一个包含每页文本的对象数组
 */
const extractText = async (uri) => {
  try {
    if (!uri) {throw new Error('URI is required.');}
    const filePath = uri.replace('file://', '');
    const extract = resolveExtractor();
    const pagesText = await extract(filePath);
    return normalizePages(pagesText);
  } catch (error) {
    console.error('Failed to extract text from PDF:', error);
    throw error;
  }
};

export default {
  buildPdfIndexText,
  extractText,
};
