/**
 * 首页网格响应式列数（NA-HOME-21）。
 * 竖屏窄屏 2 列起，随宽度升到平板 6 列；卡片宽度扣内边距与列间距。
 */
import {
  GRID_GAP,
  GRID_HORIZONTAL_PADDING,
  resolveGridColumns,
  resolveGridItemWidth,
} from '../homeGrid';

describe('homeGrid', () => {
  test('按窗口宽度返回 2–6 列', () => {
    expect(resolveGridColumns(320)).toBe(2);
    expect(resolveGridColumns(375)).toBe(2);
    expect(resolveGridColumns(480)).toBe(3);
    expect(resolveGridColumns(600)).toBe(3);
    expect(resolveGridColumns(680)).toBe(4);
    expect(resolveGridColumns(768)).toBe(4);
    expect(resolveGridColumns(840)).toBe(5);
    expect(resolveGridColumns(1024)).toBe(6);
    expect(resolveGridColumns(1440)).toBe(6);
  });

  test('无效宽度回退 2 列', () => {
    expect(resolveGridColumns(undefined)).toBe(2);
    expect(resolveGridColumns(0)).toBe(2);
    expect(resolveGridColumns(-100)).toBe(2);
    expect(resolveGridColumns('abc')).toBe(2);
  });

  test('卡片宽度扣掉左右内边距与列间距', () => {
    // 375 宽 2 列：(375 - 32 - 10) / 2 = 166.5
    expect(resolveGridItemWidth(375, 2)).toBeCloseTo(166.5);
    // 768 宽 4 列：(768 - 32 - 30) / 4 = 176.5
    expect(resolveGridItemWidth(768, 4)).toBeCloseTo(176.5);
    expect(GRID_GAP).toBe(10);
    expect(GRID_HORIZONTAL_PADDING).toBe(32);
  });

  test('无效宽度返回 0，列数至少按 1 计算', () => {
    expect(resolveGridItemWidth(0, 3)).toBe(0);
    expect(resolveGridItemWidth(375, 0)).toBeCloseTo(375 - 32);
  });
});
