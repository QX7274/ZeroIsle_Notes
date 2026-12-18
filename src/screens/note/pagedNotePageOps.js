/**
 * 分页笔记页面管理（NA-PAGED-06）纯函数。
 *
 * 原生只提供 addPage 命令，没有删除/重排/复制；但 `exportNote` 会把完整页面 JSON
 * 交给 JS，`importAnnotations`/`importNote` 又能按 JSON 重建全部页面。因此页面结构
 * 操作完全在 JS 侧完成：导出快照 → 修改 pages 数组 → 持久化 → 重新导入原生。
 *
 * 这里只做数据变换，不触碰 Realm/native，便于逐条测试边界（首尾页、只剩一页、上限）。
 */

import { MAX_PAGED_NOTE_PAGES } from './pagedNoteHelpers';

export const PAGE_MANAGER_OPERATIONS = Object.freeze({
  ADD: 'add',
  DUPLICATE: 'duplicate',
  DELETE: 'delete',
  MOVE_UP: 'move_up',
  MOVE_DOWN: 'move_down',
});

/** 把 exportNote/Realm 里的 pages（数组或 JSON 字符串或完整导出对象）归一为数组 */
export const normalizePagedPages = (pagesInput) => {
  let pages = pagesInput;
  if (typeof pages === 'string') {
    try {
      pages = JSON.parse(pages);
    } catch (error) {
      pages = null;
    }
  }
  if (pages && !Array.isArray(pages) && Array.isArray(pages.pages)) {
    pages = pages.pages;
  }
  if (!Array.isArray(pages)) {
    return [];
  }
  return pages
    .filter(page => page && typeof page === 'object')
    .map((page, index) => ({
      ...page,
      pageNumber: index + 1,
      strokes: Array.isArray(page.strokes) ? page.strokes : [],
    }));
};

const renumberPages = (pages) => pages.map((page, index) => ({
  ...page,
  pageNumber: index + 1,
}));

const clampPage = (currentPage, totalPages) => {
  const total = Math.max(totalPages, 1);
  const numeric = Number(currentPage);
  const page = Number.isFinite(numeric) ? Math.floor(numeric) : 1;
  return Math.min(Math.max(page, 1), total);
};

const unchanged = (pages, currentPage, error) => ({
  changed: false,
  pages,
  currentPage,
  error: error || null,
});

export const createEmptyPagedPage = (pageNumber = 1) => ({
  pageNumber,
  strokeCount: 0,
  strokes: [],
});

/** 单页摘要：优先显示第一个非空文本元素（含手写识别后插入的文本） */
export const summarizePagedPage = (page) => {
  const strokes = Array.isArray(page && page.strokes) ? page.strokes : [];
  const firstText = strokes.find(
    stroke => stroke && stroke.type === 'text' && String(stroke.text || '').trim(),
  );
  if (firstText) {
    const text = String(firstText.text).trim().replace(/\s+/g, ' ');
    return text.length > 18 ? `${text.slice(0, 18)}…` : text;
  }
  const nonTextStrokes = strokes.filter(stroke => !stroke || stroke.type !== 'text');
  const imageCount = nonTextStrokes.filter(stroke => stroke && stroke.type === 'image').length;
  if (imageCount > 0) {
    return `${nonTextStrokes.length} 个元素`;
  }
  return nonTextStrokes.length > 0 ? `${nonTextStrokes.length} 条笔迹` : '空白页';
};

/**
 * 对页面数组执行一次结构操作。
 *
 * @param {Array|string|Object} pagesInput 当前页面数据
 * @param {number} currentPageUi 当前页（1 基）
 * @param {string} operation PAGE_MANAGER_OPERATIONS 之一
 * @returns {{changed:boolean,pages:Array,currentPage:number,error:string|null}}
 */
export const applyPagedPageOperation = (pagesInput, currentPageUi, operation) => {
  const pages = renumberPages(normalizePagedPages(pagesInput));
  if (pages.length === 0) {
    return unchanged(pages, 1, '当前没有可管理的页面');
  }
  const current = clampPage(currentPageUi, pages.length);
  const total = pages.length;

  switch (operation) {
    case PAGE_MANAGER_OPERATIONS.ADD: {
      if (total >= MAX_PAGED_NOTE_PAGES) {
        return unchanged(pages, current, `最多支持 ${MAX_PAGED_NOTE_PAGES} 页`);
      }
      const nextPages = pages.slice();
      nextPages.splice(current, 0, createEmptyPagedPage(current + 1));
      return {
        changed: true,
        pages: renumberPages(nextPages),
        currentPage: current + 1,
        error: null,
      };
    }
    case PAGE_MANAGER_OPERATIONS.DUPLICATE: {
      if (total >= MAX_PAGED_NOTE_PAGES) {
        return unchanged(pages, current, `最多支持 ${MAX_PAGED_NOTE_PAGES} 页`);
      }
      const source = pages[current - 1];
      let copy;
      try {
        copy = JSON.parse(JSON.stringify(source));
      } catch (error) {
        copy = createEmptyPagedPage(current + 1);
      }
      const nextPages = pages.slice();
      nextPages.splice(current, 0, copy);
      return {
        changed: true,
        pages: renumberPages(nextPages),
        currentPage: current + 1,
        error: null,
      };
    }
    case PAGE_MANAGER_OPERATIONS.DELETE: {
      if (total <= 1) {
        return unchanged(pages, current, '至少保留一页');
      }
      const nextPages = pages.slice();
      nextPages.splice(current - 1, 1);
      const renumbered = renumberPages(nextPages);
      return {
        changed: true,
        pages: renumbered,
        currentPage: Math.min(current, renumbered.length),
        error: null,
      };
    }
    case PAGE_MANAGER_OPERATIONS.MOVE_UP: {
      if (current <= 1) {
        return unchanged(pages, current, '已经是第一页');
      }
      const nextPages = pages.slice();
      [nextPages[current - 2], nextPages[current - 1]] = [
        nextPages[current - 1],
        nextPages[current - 2],
      ];
      return {
        changed: true,
        pages: renumberPages(nextPages),
        currentPage: current - 1,
        error: null,
      };
    }
    case PAGE_MANAGER_OPERATIONS.MOVE_DOWN: {
      if (current >= total) {
        return unchanged(pages, current, '已经是最后一页');
      }
      const nextPages = pages.slice();
      [nextPages[current - 1], nextPages[current]] = [
        nextPages[current],
        nextPages[current - 1],
      ];
      return {
        changed: true,
        pages: renumberPages(nextPages),
        currentPage: current + 1,
        error: null,
      };
    }
    default:
      return unchanged(pages, current, '未知的页面操作');
  }
};

/**
 * 生成可交给原生 importNote 并写入 Realm 的页面 JSON 载荷。
 * 原生 currentPage 是 0 基；Realm 的 currentPage 列是 1 基，调用方需分别取值。
 */
export const buildPagedPagesPayload = (pagesInput, currentPageUi, base = {}) => {
  const pages = renumberPages(normalizePagedPages(pagesInput));
  const current = clampPage(currentPageUi, pages.length);
  return {
    ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}),
    totalPages: pages.length,
    currentPage: current - 1,
    pages,
  };
};

export default {
  PAGE_MANAGER_OPERATIONS,
  normalizePagedPages,
  createEmptyPagedPage,
  summarizePagedPage,
  applyPagedPageOperation,
  buildPagedPagesPayload,
};
