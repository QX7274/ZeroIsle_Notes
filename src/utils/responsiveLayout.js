/**
 * 响应式布局与系统字体缩放（NA-UX-09/10）。
 *
 * 笔记域大量固定 fontSize/lineHeight：系统字体放大后标题、卡片和弹窗容易
 * 截断或重叠。这里给出两个统一的边界：
 * - `MAX_FONT_SIZE_MULTIPLIER`：文本允许随系统放大，但最多 1.3 倍，防止长标题溢出；
 * - `resolveResponsiveModalWidth`：平板横屏弹窗随窗口放宽，不再固定 400。
 */

export const MAX_FONT_SIZE_MULTIPLIER = 1.3;
export const TABLET_MODAL_MAX_WIDTH = 560;

/**
 * 把调用方/系统给出的字体缩放限制在 [1, max]；非法值回退 max。
 * @param {number} value
 * @param {number} max
 * @returns {number}
 */
export const clampFontSizeMultiplier = (
  value,
  max = MAX_FONT_SIZE_MULTIPLIER,
) => {
  const limit = Number(max);
  const safeMax = Number.isFinite(limit) && limit > 0 ? limit : MAX_FONT_SIZE_MULTIPLIER;
  const scale = Number(value);
  if (!Number.isFinite(scale) || scale <= 0) {
    return safeMax;
  }
  return Math.min(safeMax, Math.max(1, scale));
};

/**
 * 弹窗宽度：窄屏保持 90%，平板随窗口放宽但不超过 maxWidth。
 * @param {number} windowWidth
 * @param {{maxWidth?: number, ratio?: number}} [options]
 * @returns {number|string}
 */
export const resolveResponsiveModalWidth = (
  windowWidth,
  { maxWidth = TABLET_MODAL_MAX_WIDTH, ratio = 0.92 } = {},
) => {
  const width = Number(windowWidth);
  if (!Number.isFinite(width) || width <= 0) {
    return '90%';
  }
  const limit = Number(maxWidth);
  const safeMax = Number.isFinite(limit) && limit > 0 ? limit : TABLET_MODAL_MAX_WIDTH;
  const safeRatio = Number(ratio);
  const scaled = width * (Number.isFinite(safeRatio) && safeRatio > 0 ? safeRatio : 0.92);
  return Math.min(safeMax, Math.max(280, scaled));
};

export default {
  MAX_FONT_SIZE_MULTIPLIER,
  TABLET_MODAL_MAX_WIDTH,
  clampFontSizeMultiplier,
  resolveResponsiveModalWidth,
};
