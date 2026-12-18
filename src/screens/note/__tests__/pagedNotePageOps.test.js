/**
 * NA-PAGED-06：分页页面管理纯函数（新增/删除/重排/复制）。
 */
const {
  PAGE_MANAGER_OPERATIONS,
  normalizePagedPages,
  summarizePagedPage,
  applyPagedPageOperation,
  buildPagedPagesPayload,
} = require('../pagedNotePageOps');
const { MAX_PAGED_NOTE_PAGES } = require('../pagedNoteHelpers');

const page = (strokes = []) => ({ strokes });

describe('normalizePagedPages', () => {
  test('接受数组、JSON 字符串与完整导出对象，并统一页码/笔迹数组', () => {
    expect(normalizePagedPages([{ strokes: undefined, pageNumber: 9 }])).toEqual([
      { strokes: [], pageNumber: 1 },
    ]);

    const fromString = normalizePagedPages(JSON.stringify({ pages: [{ strokes: [] }] }));
    expect(fromString).toHaveLength(1);
    expect(fromString[0].pageNumber).toBe(1);

    const fromObject = normalizePagedPages({
      totalPages: 2,
      pages: [{ strokes: [] }, { strokes: [{ type: 'text', text: 'hi' }] }],
    });
    expect(fromObject.map(item => item.pageNumber)).toEqual([1, 2]);
  });

  test('非法输入返回空数组，不抛错', () => {
    expect(normalizePagedPages(null)).toEqual([]);
    expect(normalizePagedPages('not json')).toEqual([]);
    expect(normalizePagedPages({ foo: 'bar' })).toEqual([]);
  });
});

describe('summarizePagedPage', () => {
  test('优先展示文本，其次图片/笔迹数量，空白页有明确文案', () => {
    expect(summarizePagedPage(page([{ type: 'text', text: '  第一行  文本 内容  ' }]))).toBe(
      '第一行 文本 内容',
    );
    expect(summarizePagedPage(page([{ type: 'stroke' }, { type: 'stroke' }]))).toBe('2 条笔迹');
    expect(summarizePagedPage(page([{ type: 'image' }, { type: 'stroke' }]))).toBe('2 个元素');
    expect(summarizePagedPage(page([]))).toBe('空白页');
  });
});

describe('applyPagedPageOperation', () => {
  const threePages = [page(), page([{ type: 'stroke' }]), page()];

  test('新增页插入当前页之后并跳到新页', () => {
    const result = applyPagedPageOperation(threePages, 2, PAGE_MANAGER_OPERATIONS.ADD);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(4);
    expect(result.currentPage).toBe(3);
    expect(result.pages[2].strokes).toEqual([]);
    expect(result.pages.map(item => item.pageNumber)).toEqual([1, 2, 3, 4]);
  });

  test('复制当前页生成独立副本并插入其后', () => {
    const source = page([{ type: 'text', text: '原页' }]);
    const result = applyPagedPageOperation([page(), source], 2, PAGE_MANAGER_OPERATIONS.DUPLICATE);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(3);
    expect(result.currentPage).toBe(3);
    expect(result.pages[2].strokes).toEqual([{ type: 'text', text: '原页' }]);
    // 深拷贝：改副本不应影响原页
    result.pages[2].strokes[0].text = '副本';
    expect(result.pages[1].strokes[0].text).toBe('原页');
  });

  test('删除当前页后页码收敛，只剩一页时拒绝', () => {
    const result = applyPagedPageOperation(threePages, 3, PAGE_MANAGER_OPERATIONS.DELETE);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(2);
    expect(result.currentPage).toBe(2);

    const blocked = applyPagedPageOperation([page()], 1, PAGE_MANAGER_OPERATIONS.DELETE);
    expect(blocked.changed).toBe(false);
    expect(blocked.error).toBe('至少保留一页');
    expect(blocked.pages).toHaveLength(1);
  });

  test('上移/下移交换页面并跟随当前页，首尾页拒绝', () => {
    const movedUp = applyPagedPageOperation(threePages, 3, PAGE_MANAGER_OPERATIONS.MOVE_UP);
    expect(movedUp.changed).toBe(true);
    expect(movedUp.currentPage).toBe(2);
    expect(movedUp.pages[1].strokes).toEqual([]); // 原第 3 页（空白）移到第 2 页
    expect(movedUp.pages[2].strokes).toEqual([{ type: 'stroke' }]);

    const movedDown = applyPagedPageOperation(threePages, 1, PAGE_MANAGER_OPERATIONS.MOVE_DOWN);
    expect(movedDown.changed).toBe(true);
    expect(movedDown.currentPage).toBe(2);
    expect(movedDown.pages[0].strokes).toEqual([{ type: 'stroke' }]);

    const atTop = applyPagedPageOperation(threePages, 1, PAGE_MANAGER_OPERATIONS.MOVE_UP);
    expect(atTop.changed).toBe(false);
    expect(atTop.error).toBe('已经是第一页');

    const atBottom = applyPagedPageOperation(threePages, 3, PAGE_MANAGER_OPERATIONS.MOVE_DOWN);
    expect(atBottom.changed).toBe(false);
    expect(atBottom.error).toBe('已经是最后一页');
  });

  test('超过页数上限时拒绝新增/复制', () => {
    const full = Array.from({ length: MAX_PAGED_NOTE_PAGES }, () => page());
    const add = applyPagedPageOperation(full, 1, PAGE_MANAGER_OPERATIONS.ADD);
    expect(add.changed).toBe(false);
    expect(add.error).toContain(String(MAX_PAGED_NOTE_PAGES));

    const duplicate = applyPagedPageOperation(full, 1, PAGE_MANAGER_OPERATIONS.DUPLICATE);
    expect(duplicate.changed).toBe(false);
  });

  test('未知操作与空页面数据返回可读错误', () => {
    expect(applyPagedPageOperation(threePages, 1, 'explode').changed).toBe(false);
    const empty = applyPagedPageOperation([], 1, PAGE_MANAGER_OPERATIONS.ADD);
    expect(empty.changed).toBe(false);
    expect(empty.error).toBe('当前没有可管理的页面');
  });
});

describe('buildPagedPagesPayload', () => {
  test('原生 currentPage 为 0 基，上限收敛到有效页', () => {
    const pages = [page(), page()];
    expect(buildPagedPagesPayload(pages, 1)).toMatchObject({
      totalPages: 2,
      currentPage: 0,
    });
    expect(buildPagedPagesPayload(pages, 2, { scale: 1.5 })).toMatchObject({
      totalPages: 2,
      currentPage: 1,
      scale: 1.5,
    });
    expect(buildPagedPagesPayload(pages, 99).currentPage).toBe(1);
    expect(buildPagedPagesPayload(pages, 0).currentPage).toBe(0);
  });
});
