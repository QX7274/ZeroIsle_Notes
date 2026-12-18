/**
 * 首页笔记网格的响应式列数（NA-HOME-21）。
 *
 * 旧实现固定「竖屏 3 列、横屏 4 列」，不随窗口宽度变化：
 * 窄屏/分屏时卡片过密，大平板时又浪费宽度。这里按窗口宽度取断点，
 * 并保证卡片最小可读宽度（列数 2–6）。
 */

export const GRID_GAP = 10;
export const GRID_HORIZONTAL_PADDING = 32;

export const GRID_BREAKPOINTS = Object.freeze([
  { minWidth: 1024, columns: 6 },
  { minWidth: 840, columns: 5 },
  { minWidth: 680, columns: 4 },
  { minWidth: 480, columns: 3 },
  { minWidth: 0, columns: 2 },
]);

/**
 * @param {number} width 窗口宽度（px）
 * @returns {number} 列数（2–6）
 */
export const resolveGridColumns = width => {
  const value = Number(width);
  if (!Number.isFinite(value) || value <= 0) {
    return 2;
  }
  const matched = GRID_BREAKPOINTS.find(item => value >= item.minWidth);
  return matched ? matched.columns : 2;
};

/**
 * 单张卡片宽度：扣掉左右内边距与列间距后均分。
 * @param {number} width 窗口宽度
 * @param {number} columns 列数（可由 resolveGridColumns 得到）
 */
export const resolveGridItemWidth = (
  width,
  columns,
  { gap = GRID_GAP, padding = GRID_HORIZONTAL_PADDING } = {},
) => {
  const value = Number(width);
  const count = Math.max(1, Number(columns) || 1);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return (value - padding - (count - 1) * gap) / count;
};

export default { resolveGridColumns, resolveGridItemWidth };
