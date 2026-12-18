/**
 * 响应式布局与字体缩放边界（NA-UX-09/10）。
 */
import {
  MAX_FONT_SIZE_MULTIPLIER,
  TABLET_MODAL_MAX_WIDTH,
  clampFontSizeMultiplier,
  resolveResponsiveModalWidth,
} from '../responsiveLayout';

describe('responsiveLayout', () => {
  test('字体缩放限制在 1–1.3，非法值回退上限', () => {
    expect(clampFontSizeMultiplier(0.8)).toBe(1);
    expect(clampFontSizeMultiplier(1.15)).toBe(1.15);
    expect(clampFontSizeMultiplier(2.4)).toBe(MAX_FONT_SIZE_MULTIPLIER);
    expect(clampFontSizeMultiplier(undefined)).toBe(MAX_FONT_SIZE_MULTIPLIER);
    expect(clampFontSizeMultiplier('abc')).toBe(MAX_FONT_SIZE_MULTIPLIER);
    expect(clampFontSizeMultiplier(2, 1.6)).toBe(1.6);
  });

  test('弹窗在平板放宽，最大 560，窄屏保持比例', () => {
    expect(resolveResponsiveModalWidth(375)).toBeCloseTo(345);
    expect(resolveResponsiveModalWidth(800)).toBe(TABLET_MODAL_MAX_WIDTH);
    expect(resolveResponsiveModalWidth(1440)).toBe(TABLET_MODAL_MAX_WIDTH);
    expect(resolveResponsiveModalWidth(0)).toBe('90%');
    expect(resolveResponsiveModalWidth(undefined)).toBe('90%');
    expect(resolveResponsiveModalWidth(300, { maxWidth: 400, ratio: 0.9 })).toBe(280);
  });
});
