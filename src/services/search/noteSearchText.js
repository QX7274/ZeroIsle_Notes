/**
 * 笔记可搜索文本聚合（NA-SEARCH-12）。
 *
 * 背景：笔记正文之外还有三类「已经落在本地数据结构里」的文本没有进入搜索索引：
 * - 分页笔记 `pages` JSON 中的文本元素（含用户手动识别后插入的 OCR 文本）；
 * - PDF 批注 `pdfAnnotations` JSON 中的评论/高亮文本；
 * - 附件元数据里的文件名。
 *
 * 本模块把它们与 `note.content` 汇总成一段索引文本，供
 * `noteIndexService`（增量索引）、`searchIndexRebuildService`（全量重建）
 * 与 `noteUplink`（上行服务端 `search_text`）共用，保证三处口径一致。
 *
 * 明确不在本模块范围：
 * - PDF 文件正文：打开 PDF 查看器时由 `pdfTextExtractionService` 提取并写入
 *   `note.pdfText`，本模块只读取已落库的值；从未打开或提取失败的存量笔记仍不可搜；
 * - 附件文件内容：只索引文件名，不读取文件本体。
 */

/** 单条笔记进入索引前的文本长度上限（与 noteIndexService 保持一致） */
export const MAX_NOTE_SEARCH_TEXT_LENGTH = 4000;

/** 嵌套结构遍历的节点/深度上限，避免异常大 JSON 阻塞保存 */
const MAX_WALK_NODES = 4000;
const MAX_WALK_DEPTH = 6;

/**
 * 会被当成「可搜索文本」的字段名。
 * 覆盖分页文本元素、OCR 结果与 PDF 批注的常见字段名。
 */
const TEXT_KEYS = new Set([
  'text',
  'content',
  'recognizedText',
  'recognized_text',
  'comment',
  'noteText',
  'label',
]);

/**
 * JSON 字符串尽量解析为对象；已经是对象（含 Realm List）时原样返回。
 * @param {*} value
 * @returns {*}
 */
const parseJsonValue = (value) => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch (_) {
    return null;
  }
};

/**
 * 把数组 / Realm List / JSON 数组字符串统一成可遍历数组。
 * @param {*} value
 * @returns {Array}
 */
const toList = (value) => {
  const parsed = parseJsonValue(value);
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (parsed && typeof parsed === 'object' && typeof parsed.length === 'number') {
    try {
      return Array.from(parsed);
    } catch (_) {
      return [];
    }
  }
  return [];
};

/**
 * 在有界预算内遍历嵌套结构，收集文本字段。
 * @param {*} root
 * @param {Array<string>} parts
 */
const collectText = (root, parts) => {
  let visited = 0;

  const walk = (node, depth) => {
    if (node === null || node === undefined || visited >= MAX_WALK_NODES || depth > MAX_WALK_DEPTH) {
      return;
    }
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
      return;
    }

    // Realm List 与普通数组都按列表展开
    if (typeof node === 'object' && typeof node.length === 'number') {
      let list;
      try {
        list = Array.from(node);
      } catch (_) {
        return;
      }
      for (let i = 0; i < list.length && visited < MAX_WALK_NODES; i += 1) {
        visited += 1;
        walk(list[i], depth + 1);
      }
      return;
    }

    if (typeof node !== 'object') {
      return;
    }

    visited += 1;
    Object.keys(node).forEach((key) => {
      const value = node[key];
      if (typeof value === 'string') {
        if (TEXT_KEYS.has(key) && value.trim()) {
          parts.push(value.trim());
        }
        return;
      }
      if (value && typeof value === 'object') {
        walk(value, depth + 1);
      }
    });
  };

  walk(root, 0);
};

/**
 * 提取分页笔记 `pages` 中的文本元素。
 * 接受数组、JSON 字符串、Realm List 或 `{pages: [...]}` 包装。
 * @param {*} pagesInput
 * @returns {string}
 */
export const extractPagedNoteText = (pagesInput) => {
  const parsed = parseJsonValue(pagesInput);
  if (!parsed) {
    return '';
  }
  const pages = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.pages
    ? parsed.pages
    : parsed;
  const parts = [];
  collectText(pages, parts);
  return parts.join('\n');
};

/**
 * 提取 PDF 批注中的文本（评论、高亮备注等）。
 * 接受数组、JSON 字符串、Realm List 或 `{annotations: [...]}` 包装。
 * @param {*} annotationsInput
 * @returns {string}
 */
export const extractPdfAnnotationsText = (annotationsInput) => {
  const parsed = parseJsonValue(annotationsInput);
  if (!parsed) {
    return '';
  }
  const annotations = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.annotations
    ? parsed.annotations
    : parsed;
  const parts = [];
  collectText(annotations, parts);
  return parts.join('\n');
};

/**
 * 提取无限画布 strokeData 中的文本元素（含手动 OCR 插入的文本）。
 * 接受数组、JSON 字符串或对象。
 * @param {*} strokeDataInput
 * @returns {string}
 */
export const extractCanvasText = (strokeDataInput) => {
  const parsed = parseJsonValue(strokeDataInput);
  if (!parsed) {
    return '';
  }
  const parts = [];
  collectText(parsed, parts);
  return parts.join('\n');
};

/**
 * 提取附件名称（只索引元数据，不读取文件内容）。
 * @param {*} attachmentsInput
 * @returns {string}
 */
export const extractAttachmentText = (attachmentsInput) => {
  const list = toList(attachmentsInput);
  const names = [];
  list.forEach((attachment) => {
    if (!attachment || typeof attachment !== 'object') {
      return;
    }
    const name = attachment.name || attachment.file_name || attachment.original_name;
    if (name && String(name).trim()) {
      names.push(String(name).trim());
    }
  });
  return names.join('\n');
};

/**
 * 汇总一条笔记的索引文本（正文 + 分页文本 + PDF 批注 + 附件名）。
 *
 * @param {Object} note 笔记（Realm 对象或普通对象）
 * @param {{maxLength?: number}} [options]
 * @returns {string} 截断后的索引文本；无任何文本时返回空串
 */
export const buildNoteSearchText = (note, options = {}) => {
  const maxLength = Number.isFinite(Number(options.maxLength))
    ? Math.max(0, Math.floor(Number(options.maxLength)))
    : MAX_NOTE_SEARCH_TEXT_LENGTH;

  if (!note || typeof note !== 'object') {
    return '';
  }

  const chunks = [];
  const push = (value) => {
    if (typeof value !== 'string') {
      return;
    }
    const text = value.trim();
    if (text) {
      chunks.push(text);
    }
  };

  push(note.content);
  push(note.pdfText);
  push(extractPagedNoteText(note.pages));
  push(extractCanvasText(note.strokeData));
  push(extractPdfAnnotationsText(note.pdfAnnotations));
  push(extractAttachmentText(note.attachments));

  const combined = chunks.join('\n');
  return combined.length > maxLength ? combined.slice(0, maxLength) : combined;
};

export default {
  MAX_NOTE_SEARCH_TEXT_LENGTH,
  extractPagedNoteText,
  extractCanvasText,
  extractPdfAnnotationsText,
  extractAttachmentText,
  buildNoteSearchText,
};
