/**
 * 笔记操作面板（长按首页卡片）交互契约：
 * 收藏/归档行根据当前状态切换文案与 action，点击后回调并关闭；删除等操作不再走 Alert。
 */
const React = require('react');
const { fireEvent, render } = require('@testing-library/react-native');
const NoteActionsSheet = require('../NoteActionsSheet').default;

const colors = {
  card: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  primary: '#2563EB',
  error: '#DC2626',
};

const renderSheet = (props = {}) => {
  const handlers = {
    onClose: jest.fn(),
    onToggleFavorite: jest.fn(),
    onToggleArchive: jest.fn(),
    onTogglePin: jest.fn(),
    onOrganize: jest.fn(),
    onDuplicate: jest.fn(),
    onShowInfo: jest.fn(),
    onRename: jest.fn(),
    onExport: jest.fn(),
    onPrint: jest.fn(),
    onDelete: jest.fn(),
  };
  const note = { _id: 'note-1', title: '会议纪要' };
  const utils = render(
    <NoteActionsSheet
      visible
      note={note}
      colors={colors}
      {...handlers}
      {...props}
    />,
  );
  return { ...utils, handlers, note };
};

describe('NoteActionsSheet', () => {
  test('普通笔记显示「收藏」「归档」', () => {
    const { getByText, getByTestId } = renderSheet();
    expect(getByText('收藏')).toBeTruthy();
    expect(getByText('归档')).toBeTruthy();
    expect(getByTestId('state.noteActions.favorite.false')).toBeTruthy();
    expect(getByTestId('state.noteActions.archived.false')).toBeTruthy();
  });

  test('已收藏且已归档的笔记显示取消文案', () => {
    const { getByText } = renderSheet({
      note: {
        _id: 'note-2',
        title: '归档收藏',
        is_favorite: true,
        is_archived: true,
      },
    });
    expect(getByText('取消收藏')).toBeTruthy();
    expect(getByText('取消归档')).toBeTruthy();
  });

  test('未提供重命名/导出回调时不渲染对应行（搜索结果长按复用）', () => {
    const { queryByTestId, getByTestId } = renderSheet({
      onRename: undefined,
      onExport: undefined,
    });

    expect(queryByTestId('action.noteActions.rename')).toBeNull();
    expect(queryByTestId('action.noteActions.export')).toBeNull();
    expect(getByTestId('action.noteActions.favorite')).toBeTruthy();
    expect(getByTestId('action.noteActions.delete')).toBeTruthy();
  });

  test('点击收藏先关闭面板再回调原笔记', () => {
    const { getByTestId, handlers, note } = renderSheet();
    fireEvent.press(getByTestId('action.noteActions.favorite'));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleFavorite).toHaveBeenCalledWith(note);
  });

  test('点击归档、重命名、导出、删除分别回调', () => {
    const { getByTestId, handlers, note } = renderSheet();
    fireEvent.press(getByTestId('action.noteActions.archive'));
    fireEvent.press(getByTestId('action.noteActions.rename'));
    fireEvent.press(getByTestId('action.noteActions.export'));
    fireEvent.press(getByTestId('action.noteActions.delete'));
    expect(handlers.onToggleArchive).toHaveBeenCalledWith(note);
    expect(handlers.onRename).toHaveBeenCalledWith(note);
    expect(handlers.onExport).toHaveBeenCalledWith(note);
    expect(handlers.onDelete).toHaveBeenCalledWith(note);
  });

  test('点击打印先关闭面板再回调原笔记', () => {
    const { getByTestId, handlers, note } = renderSheet();
    fireEvent.press(getByTestId('action.noteActions.print'));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onPrint).toHaveBeenCalledWith(note);
  });

  test('非正文笔记未提供打印回调时不渲染打印行', () => {
    const { queryByTestId, getByTestId } = renderSheet({
      onPrint: undefined,
    });
    expect(queryByTestId('action.noteActions.print')).toBeNull();
    expect(getByTestId('action.noteActions.export')).toBeTruthy();
  });

  test('点击取消或遮罩只关闭，不触发任何操作', () => {
    const { getByTestId, handlers } = renderSheet();
    fireEvent.press(getByTestId('action.noteActions.cancel'));
    fireEvent.press(getByTestId('modal.noteActions.backdrop'));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);
    expect(handlers.onToggleFavorite).not.toHaveBeenCalled();
    expect(handlers.onToggleArchive).not.toHaveBeenCalled();
    expect(handlers.onDelete).not.toHaveBeenCalled();
  });

  test('置顶状态决定文案与状态锚点', () => {
    const plain = renderSheet();
    expect(plain.getByText('置顶')).toBeTruthy();
    expect(plain.getByTestId('state.noteActions.pinned.false')).toBeTruthy();

    const pinned = renderSheet({
      note: { _id: 'note-3', title: '置顶笔记', is_pinned: true },
    });
    expect(pinned.getByText('取消置顶')).toBeTruthy();
    expect(pinned.getByTestId('state.noteActions.pinned.true')).toBeTruthy();
  });

  test('未提供标签分类/创建副本回调时不渲染对应行', () => {
    const { queryByTestId } = renderSheet({
      onOrganize: undefined,
      onDuplicate: undefined,
      onShowInfo: undefined,
    });

    expect(queryByTestId('action.noteActions.organize')).toBeNull();
    expect(queryByTestId('action.noteActions.duplicate')).toBeNull();
    expect(queryByTestId('action.noteActions.info')).toBeNull();
  });

  test('点击置顶、标签与分类、创建副本、查看信息分别先关闭面板再回调', () => {
    const { getByTestId, handlers, note } = renderSheet();
    fireEvent.press(getByTestId('action.noteActions.pin'));
    fireEvent.press(getByTestId('action.noteActions.organize'));
    fireEvent.press(getByTestId('action.noteActions.duplicate'));
    fireEvent.press(getByTestId('action.noteActions.info'));
    expect(handlers.onClose).toHaveBeenCalledTimes(4);
    expect(handlers.onTogglePin).toHaveBeenCalledWith(note);
    expect(handlers.onOrganize).toHaveBeenCalledWith(note);
    expect(handlers.onDuplicate).toHaveBeenCalledWith(note);
    expect(handlers.onShowInfo).toHaveBeenCalledWith(note);
  });

  test('手动排序模式显示上移/下移，边界项禁用', () => {
    const onMoveUp = jest.fn();
    const onMoveDown = jest.fn();
    const { getByTestId, handlers, note } = renderSheet({
      showManualOrder: true,
      canMoveUp: false,
      canMoveDown: true,
      onMoveUp,
      onMoveDown,
    });

    const up = getByTestId('action.noteActions.moveUp');
    const down = getByTestId('action.noteActions.moveDown');
    expect(up.props.disabled).toBe(true);
    expect(up.props.accessibilityState).toEqual({ disabled: true });
    expect(down.props.disabled).toBe(false);

    fireEvent.press(down);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(onMoveDown).toHaveBeenCalledWith(note);
    expect(onMoveUp).not.toHaveBeenCalled();
  });

  test('非手动排序模式不渲染上移/下移行', () => {
    const { queryByTestId, getByTestId } = renderSheet({
      showManualOrder: false,
      onMoveUp: jest.fn(),
      onMoveDown: jest.fn(),
    });

    expect(queryByTestId('action.noteActions.moveUp')).toBeNull();
    expect(queryByTestId('action.noteActions.moveDown')).toBeNull();
    expect(getByTestId('action.noteActions.favorite')).toBeTruthy();
  });

  test('手动排序模式缺少回调时对应行禁用', () => {
    const { getByTestId } = renderSheet({
      showManualOrder: true,
      canMoveUp: true,
      canMoveDown: true,
      onMoveUp: undefined,
      onMoveDown: undefined,
    });

    expect(getByTestId('action.noteActions.moveUp').props.disabled).toBe(true);
    expect(getByTestId('action.noteActions.moveDown').props.disabled).toBe(true);
  });

  test('无笔记时不渲染任何内容', () => {
    const { toJSON } = render(
      <NoteActionsSheet visible note={null} colors={colors} />,
    );
    expect(toJSON()).toBeNull();
  });
});
