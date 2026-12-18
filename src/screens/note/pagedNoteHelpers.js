import { generateNoteDataHash } from '../../services/data/noteDataHash';

/**
 * 构建分页笔记的 Realm 记录。
 *
 * owner 由调用方注入：传入 userId 时写入该值；未传入（或为 null/空串）时不写 user_id，
 * 交由 schema 默认值决定（runtime 为 string? → null）。
 * 不再硬编码 'current_user' 哨兵 —— 它既不等于任何真实账号，也不被读取侧的
 * 「当前用户 / 无主」谓词识别。
 *
 * @param {Object} params
 * @param {string} params.noteId 笔记 id
 * @param {string} [params.title] 标题
 * @param {string} [params.noteStyle] 纸张样式
 * @param {Array} [params.pages] 页面数据
 * @param {number} [params.currentPage] 当前页
 * @param {number} [params.totalPages] 总页数
 * @param {number} [params.scale] 缩放
 * @param {string|null} [params.userId] 当前用户 id（调用方用 resolveLocalOwnerId 注入）
 * @returns {Object} Realm Note 记录
 */
export const buildPagedNoteRecord = ({
  noteId,
  title,
  noteStyle,
  pages = [{ content: '', pageNumber: 0, strokes: [] }],
  currentPage = 1,
  totalPages = 1,
  scale = 1.0,
  userId = null,
}) => {
  const now = new Date();

  const record = {
    _id: noteId,
    id: noteId?.toString?.() || String(noteId),
    title: title || '新建笔记',
    content: '',
    type: 'paged_note',
    noteType: 'paged_note',
    file_type: 'paged_note',
    // NA-PAGED-04：落库统一用 pageStyle；noteStyle 只作为调用参数名保留。
    pageStyle: noteStyle || 'blank',
    pages: JSON.stringify(pages),
    totalPages,
    currentPage,
    scale,
    scrollPosition: JSON.stringify({ x: 0, y: 0 }),
    created_at: now,
    updated_at: now,
    is_deleted: false,
    is_synced: false,
    file_uri: `paged_note://${noteId}`,
    uri: `paged_note://${noteId}`,
  };

  // owner 由调用方注入；缺失时保持无主（不写哨兵）
  if (userId !== undefined && userId !== null && String(userId) !== '') {
    record.user_id = String(userId);
  }

  record.dataHash = generateNoteDataHash(record);
  return record;
};

/**
 * 分页笔记的页数上限。
 *
 * 原生侧没有硬上限；JS 之前把「>=100 页」当成损坏数据直接重置为 1 页，
 * 用户会以为页面丢失。改为保留可见上限，并由调用方提示。
 */
export const MAX_PAGED_NOTE_PAGES = 200;

/**
 * 把原生 onReady 上报的页数/页码归一为 UI 可用的 1 基状态。
 *
 * @param {number} reportedTotal 原生上报的总页数
 * @param {number} reportedIndex 原生上报的 0 基当前页索引
 * @returns {{total:number,index:number,uiPage:number,capped:boolean}}
 */
export const resolvePagedNotePageState = (reportedTotal, reportedIndex) => {
  const numericTotal = Number(reportedTotal);
  const validTotal = Number.isFinite(numericTotal) && numericTotal > 0
    ? Math.floor(numericTotal)
    : 1;
  const total = Math.min(validTotal, MAX_PAGED_NOTE_PAGES);
  const numericIndex = Number(reportedIndex);
  const index = Number.isFinite(numericIndex) ? Math.floor(numericIndex) : 0;
  const safeIndex = Math.min(Math.max(index, 0), total - 1);
  return {
    total,
    index: safeIndex,
    uiPage: safeIndex + 1,
    capped: validTotal > MAX_PAGED_NOTE_PAGES,
  };
};

export const buildPagedNoteStoragePayload = ({
  noteId,
  title,
  noteStyle,
  pages = [{ content: '', pageNumber: 0, strokes: [] }],
  currentPage = 1,
  totalPages = 1,
  scale = 1.0,
  updatedAt = new Date(),
}) => ({
  _id: noteId,
  type: 'paged_note',
  title: title || '新建笔记',
  pageStyle: noteStyle || 'blank',
  pages: JSON.stringify(pages),
  currentPage,
  totalPages,
  scale,
  updated_at: updatedAt,
});

/**
 * 把原生 exportNote 上报的 0 基当前页索引归一为 1 基 UI 页码。
 *
 * 导出 JSON 的 `currentPage` 与 onReady/onPageChange 一样是 0 基；Realm 的
 * `currentPage` 列和 JS state 是 1 基。旧代码把导出值直接落库，导致
 * 「第 3 页保存后重新打开落在第 2 页」（NA-PAGED-06 顺带修复）。
 *
 * @param {number} reportedIndex 原生 0 基索引（可能缺失/非法）
 * @param {number} reportedTotal 总页数（可能缺失/非法）
 * @param {number} fallbackPage 上报非法时使用的 1 基页码
 * @returns {number} 1 基页码，收敛在 [1, total]
 */
export const resolveExportedUiPage = (reportedIndex, reportedTotal, fallbackPage = 1) => {
  const totalValue = Number(reportedTotal);
  const total = Number.isFinite(totalValue) && totalValue > 0
    ? Math.floor(totalValue)
    : Math.max(Math.floor(Number(fallbackPage) || 1), 1);
  const indexValue = Number(reportedIndex);
  const fallback = Math.min(Math.max(Math.floor(Number(fallbackPage) || 1), 1), total);
  if (!Number.isFinite(indexValue)) {
    return fallback;
  }
  return Math.min(Math.max(Math.floor(indexValue) + 1, 1), total);
};

export default {
  buildPagedNoteRecord,
  buildPagedNoteStoragePayload,
  MAX_PAGED_NOTE_PAGES,
  resolvePagedNotePageState,
  resolveExportedUiPage,
};
