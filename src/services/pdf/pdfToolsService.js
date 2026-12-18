/**
 * PDF 目录与页面缩略图（NA-FILE-04）。
 *
 * 原生 `PDFTools` 只读文件，不依赖某个已挂载的 PDF 视图：
 * - Android 的 PdfRenderer 不支持 outline，`getOutline` 返回 `supported:false`，
 *   这里原样保留，由 UI 显示「当前平台不支持」而不是伪装成空目录；
 * - 缩略图按页批量取回 JPEG base64，转换成可直接给 `<Image>` 的 data URI；
 * - 模块缺失（旧包/测试环境）时返回空结果，不抛错阻断 PDF 阅读。
 *
 * 注入参数 `options.module` 只用于测试，生产始终走 `NativeModules.PDFTools`。
 */
import { NativeModules } from 'react-native';

export const resolvePdfToolsModule = () => NativeModules.PDFTools;

const getModule = (moduleOverride) =>
  moduleOverride === undefined
    ? resolvePdfToolsModule()
    : moduleOverride;

export const isPdfToolsAvailable = (moduleOverride = undefined) => {
  const module = getModule(moduleOverride);
  return Boolean(
    module &&
      typeof module.getOutline === 'function' &&
      typeof module.getThumbnails === 'function',
  );
};

const requireUri = uri => {
  const value = String(uri || '').trim();
  if (!value) {
    throw new Error('缺少 PDF 文件地址');
  }
  return value;
};

/**
 * 读取 PDF 目录。返回值固定为 `{supported, items, reason}`：
 * - supported=false：平台/模块不支持，items 为空；
 * - supported=true 且 items=[]：该 PDF 本身没有目录。
 */
export const loadPdfOutline = async (uri, options = {}) => {
  const module = getModule(options.module);
  if (!module || typeof module.getOutline !== 'function') {
    return {
      supported: false,
      items: [],
      reason: '当前平台不支持读取 PDF 目录',
    };
  }
  const raw = await module.getOutline(requireUri(uri));
  const supported = raw?.supported !== false;
  return {
    supported,
    items: supported && Array.isArray(raw?.items) ? raw.items : [],
    reason: supported ? '' : '当前平台不支持读取 PDF 目录',
  };
};

/** 把原生目录树拍平成可渲染列表，保留 depth 并生成稳定的 key。 */
export const flattenPdfOutline = (items, depth = 0, prefix = '') => {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }
  const result = [];
  items.forEach(item => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const key = `${prefix}${result.length}`;
    const page = Number(item.page) > 0 ? Number(item.page) : 0;
    const title = String(item.title || '').trim();
    const hasChildren =
      Array.isArray(item.children) && item.children.length > 0;
    if (!title && !page && !hasChildren) {
      return;
    }
    result.push({
      key,
      title: title || '未命名章节',
      page,
      depth,
    });
    if (hasChildren) {
      result.push(
        ...flattenPdfOutline(item.children, depth + 1, `${key}-`),
      );
    }
  });
  return result;
};

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(Math.max(Math.round(number), min), max);
};

/**
 * 批量读取页面缩略图。`startPage` 为 1 基，单次最多 50 页（原生约束），
 * 默认宽度 160px；返回 `{page, dataUri, width, height}`。
 */
export const loadPdfThumbnails = async (uri, options = {}) => {
  const module = getModule(options.module);
  if (!module || typeof module.getThumbnails !== 'function') {
    return [];
  }
  const startPage = clamp(options.startPage, 1, 100000, 1);
  const count = clamp(options.count, 1, 50, 12);
  const width = clamp(options.width, 80, 480, 160);
  const raw = await module.getThumbnails(
    requireUri(uri),
    startPage,
    count,
    width,
  );
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter(item => item && item.data)
    .map(item => ({
      page: Number(item.page) > 0 ? Number(item.page) : startPage,
      dataUri: `data:${item.mime || 'image/jpeg'};base64,${item.data}`,
      width: Number(item.width) || width,
      height: Number(item.height) || 0,
    }));
};

export default {
  resolvePdfToolsModule,
  isPdfToolsAvailable,
  loadPdfOutline,
  flattenPdfOutline,
  loadPdfThumbnails,
};
