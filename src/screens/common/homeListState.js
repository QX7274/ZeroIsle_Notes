/**
 * 首页列表四态派生（NA-HOME-03）。
 *
 * 加载失败不再与空列表合并：
 * - loading 优先；
 * - 没有数据时，有错误 → error，无错误 → empty；
 * - 有数据时保持 ready，错误通过横幅提示（失败不清空已有列表）。
 */
export const resolveHomeListState = ({
  isLoading = false,
  loadError = null,
  noteCount = 0,
} = {}) => {
  if (isLoading) {
    return 'loading';
  }
  if (!noteCount) {
    return loadError ? 'error' : 'empty';
  }
  return 'ready';
};

/**
 * 首屏骨架屏判定（NA-UX-11）。
 *
 * 只在「正在加载 + 列表没有任何数据 + 没有待展示的错误」时用结构骨架替代
 * 空态：用户能提前看到列表结构，而不是「欢迎空态 + 全屏转圈」。
 * 已有数据时的刷新/导入不遮挡列表；错误重试前错误文案仍在，也不会被骨架盖掉。
 */
export const shouldShowHomeListSkeleton = ({
  isLoading = false,
  loadError = null,
  noteCount = 0,
} = {}) => Boolean(isLoading) && !noteCount && !loadError;

export default { resolveHomeListState, shouldShowHomeListSkeleton };
