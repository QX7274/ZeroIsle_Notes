/**
 * NA-PAGED-06：页面管理面板交互契约。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

const PagedNotePageManager = require('../PagedNotePageManager').default;

const pages = [
  { pageNumber: 1, strokes: [{ type: 'text', text: '第一页内容' }] },
  { pageNumber: 2, strokes: [] },
  { pageNumber: 3, strokes: [{ type: 'stroke' }] },
];

const renderManager = (overrides = {}) => {
  const props = {
    visible: true,
    pages,
    currentPage: 2,
    busy: false,
    error: null,
    onClose: jest.fn(),
    onSelectPage: jest.fn(),
    onAdd: jest.fn(),
    onDuplicate: jest.fn(),
    onDelete: jest.fn(),
    onMoveUp: jest.fn(),
    onMoveDown: jest.fn(),
    ...overrides,
  };
  const utils = render(React.createElement(PagedNotePageManager, props));
  return { ...utils, props };
};

describe('PagedNotePageManager', () => {
  test('列出全部页面并标出当前页与摘要', () => {
    const { getByTestId, getByText } = renderManager();

    expect(getByTestId('state.pagedCanvas.pageManager.selection').props.children).toEqual([
      '当前第 ',
      2,
      ' 页 / 共 ',
      3,
      ' 页',
    ]);
    expect(getByText('第一页内容')).toBeTruthy();
    expect(getByText('空白页')).toBeTruthy(); // 当前页（第 2 页）为空白
    expect(getByTestId('action.pagedCanvas.pageManager.page.3')).toBeTruthy();
    expect(getByText('当前')).toBeTruthy();
  });

  test('点击页面跳转；点击关闭回调 onClose', () => {
    const { getByTestId, props } = renderManager();

    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.page.3'));
    expect(props.onSelectPage).toHaveBeenCalledWith(3);

    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.close'));
    expect(props.onClose).toHaveBeenCalled();
  });

  test('缩略图条列出全部页面、标出当前页并可快速跳转（NA-PAGED-09）', () => {
    const { getByTestId, props } = renderManager();

    expect(getByTestId('pagedCanvas.pageManager.thumbnails')).toBeTruthy();
    expect(getByTestId('action.pagedCanvas.pageManager.thumbnail.1')).toBeTruthy();
    expect(getByTestId('action.pagedCanvas.pageManager.thumbnail.2')).toBeTruthy();
    expect(getByTestId('action.pagedCanvas.pageManager.thumbnail.3')).toBeTruthy();
    expect(getByTestId('pagedCanvas.pageManager.thumbnail.canvas.1')).toBeTruthy();
    expect(
      getByTestId('action.pagedCanvas.pageManager.thumbnail.2').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      getByTestId('action.pagedCanvas.pageManager.thumbnail.1').props.accessibilityState,
    ).toMatchObject({ selected: false });

    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.thumbnail.3'));
    expect(props.onSelectPage).toHaveBeenCalledWith(3);
  });

  test('忙时缩略图不可点击并标记 disabled', () => {
    const { getByTestId } = renderManager({ busy: true });
    expect(
      getByTestId('action.pagedCanvas.pageManager.thumbnail.1').props.accessibilityState?.disabled,
    ).toBeTruthy();
  });

  test('五个页面操作各自回调', () => {
    const { getByTestId, props } = renderManager();

    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.add'));
    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.duplicate'));
    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.moveUp'));
    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.moveDown'));
    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.delete'));

    expect(props.onAdd).toHaveBeenCalled();
    expect(props.onDuplicate).toHaveBeenCalled();
    expect(props.onMoveUp).toHaveBeenCalled();
    expect(props.onMoveDown).toHaveBeenCalled();
    expect(props.onDelete).toHaveBeenCalled();
  });

  test('忙时显示加载态并禁用写操作；首尾页禁用对应移动按钮', () => {
    const busy = renderManager({ busy: true });
    expect(busy.getByTestId('state.pagedCanvas.pageManager.loading')).toBeTruthy();
    expect(busy.getByTestId('action.pagedCanvas.pageManager.add').props.accessibilityState?.disabled)
      .toBeTruthy();

    const firstPage = renderManager({ currentPage: 1 });
    expect(firstPage.getByTestId('action.pagedCanvas.pageManager.moveUp').props.accessibilityState?.disabled)
      .toBeTruthy();
    expect(firstPage.getByTestId('action.pagedCanvas.pageManager.moveDown').props.accessibilityState?.disabled)
      .toBeFalsy();

    const lastPage = renderManager({ currentPage: 3 });
    expect(lastPage.getByTestId('action.pagedCanvas.pageManager.moveDown').props.accessibilityState?.disabled)
      .toBeTruthy();
  });

  test('200 页时缩略图与页面列表只渲染首屏窗口（NA-PAGED-09）', () => {
    const manyPages = Array.from({ length: 200 }, (_, index) => ({
      pageNumber: index + 1,
      strokes: [],
    }));
    const { getByTestId, queryByTestId } = renderManager({
      pages: manyPages,
      currentPage: 1,
      paperStyle: 'grid',
    });

    expect(getByTestId('action.pagedCanvas.pageManager.thumbnail.1')).toBeTruthy();
    expect(queryByTestId('action.pagedCanvas.pageManager.thumbnail.200')).toBeNull();
    expect(queryByTestId('action.pagedCanvas.pageManager.page.200')).toBeNull();
    expect(getByTestId('action.pagedCanvas.pageManager.thumbnailMore')).toBeTruthy();
    expect(getByTestId('action.pagedCanvas.pageManager.pageMore')).toBeTruthy();

    fireEvent.press(getByTestId('action.pagedCanvas.pageManager.thumbnailMore'));
    expect(getByTestId('action.pagedCanvas.pageManager.thumbnail.13')).toBeTruthy();
    expect(queryByTestId('action.pagedCanvas.pageManager.thumbnail.200')).toBeNull();
  });

  test('错误文案可见，单页时删除禁用', () => {
    const { getByTestId } = renderManager({
      pages: [{ pageNumber: 1, strokes: [] }],
      currentPage: 1,
      error: '至少保留一页',
    });
    expect(getByTestId('state.pagedCanvas.pageManager.error').props.children).toBe('至少保留一页');
    expect(getByTestId('action.pagedCanvas.pageManager.delete').props.accessibilityState?.disabled)
      .toBeTruthy();
  });
});
