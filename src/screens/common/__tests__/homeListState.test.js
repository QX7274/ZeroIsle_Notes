/**
 * 首页列表四态（NA-HOME-03）。
 *
 * 回归重点：加载失败且没有任何数据时必须是 error，而不是 empty；
 * 已有数据时失败不能把列表降级成空态。
 */
import { resolveHomeListState, shouldShowHomeListSkeleton } from '../homeListState';

describe('resolveHomeListState', () => {
  test('加载中优先显示 loading', () => {
    expect(
      resolveHomeListState({ isLoading: true, loadError: '失败', noteCount: 0 }),
    ).toBe('loading');
    expect(
      resolveHomeListState({ isLoading: true, loadError: null, noteCount: 3 }),
    ).toBe('loading');
  });

  test('无数据且无错误是空态', () => {
    expect(resolveHomeListState({ noteCount: 0 })).toBe('empty');
    expect(resolveHomeListState({ loadError: '', noteCount: 0 })).toBe('empty');
  });

  test('无数据且有错误是错误态，不再伪装成空态', () => {
    expect(
      resolveHomeListState({ loadError: '笔记加载失败，请重试', noteCount: 0 }),
    ).toBe('error');
  });

  test('已有数据时失败保持 ready（列表不清空，错误走横幅）', () => {
    expect(
      resolveHomeListState({ loadError: '刷新失败', noteCount: 12 }),
    ).toBe('ready');
  });

  test('空参数安全', () => {
    expect(resolveHomeListState()).toBe('empty');
  });
});

describe('shouldShowHomeListSkeleton（NA-UX-11 首屏骨架）', () => {
  test('首屏加载且无数据时显示骨架', () => {
    expect(
      shouldShowHomeListSkeleton({ isLoading: true, noteCount: 0 }),
    ).toBe(true);
  });

  test('已有数据时的刷新/导入不遮挡列表', () => {
    expect(
      shouldShowHomeListSkeleton({ isLoading: true, noteCount: 3 }),
    ).toBe(false);
  });

  test('有错误时保留错误态，骨架不盖掉重试入口', () => {
    expect(
      shouldShowHomeListSkeleton({
        isLoading: true,
        noteCount: 0,
        loadError: '加载失败，请重试',
      }),
    ).toBe(false);
    // 重试时 loadNotes 会先清空错误，随后回到骨架。
    expect(
      shouldShowHomeListSkeleton({
        isLoading: true,
        noteCount: 0,
        loadError: null,
      }),
    ).toBe(true);
  });

  test('未加载或空参数不显示骨架', () => {
    expect(shouldShowHomeListSkeleton({ noteCount: 0 })).toBe(false);
    expect(shouldShowHomeListSkeleton()).toBe(false);
  });
});
