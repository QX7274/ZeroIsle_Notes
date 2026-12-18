/**
 * NA-ORG-17：移动笔记弹窗。
 */
const React = require('react');
const {render, fireEvent, waitFor} = require('@testing-library/react-native');

const mockPalette = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  primary: '#2563EB',
  onPrimary: '#FFFFFF',
  border: '#DDDDDD',
  error: '#DC2626',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {colors: mockPalette},
    colors: mockPalette,
    isDarkMode: false,
    dimensions: {
      FONT_SIZE: {XSMALL: 10, SMALL: 12, MEDIUM: 16, LARGE: 18, XLARGE: 22},
      LINE_HEIGHT: {MEDIUM: 24},
      SPACING: {XSMALL: 2, SMALL: 4, MEDIUM: 8, LARGE: 16},
      BORDER_RADIUS: {SMALL: 4, MEDIUM: 8},
    },
  }),
}));

jest.mock('../../common/Typography', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  const Typography = props => ReactMock.createElement(Text, props, props.children);
  return {Text: Typography, Heading: Typography, default: Typography};
});

const MoveNotesModal = require('../MoveNotesModal').default;

const categories = [
  {id: 'cat-work', name: '工作'},
  {id: 'cat-life', name: '生活'},
];
const notes = [
  {id: 'note-1', title: '会议纪要'},
  {id: 'note-2', title: '项目计划'},
];

describe('MoveNotesModal', () => {
  test('选择源分类后加载笔记，源分类不能作为目标', async () => {
    const onLoadNotes = jest.fn(async () => notes);
    const {getByTestId, queryByTestId} = render(
      <MoveNotesModal
        visible
        categories={categories}
        onCancel={jest.fn()}
        onLoadNotes={onLoadNotes}
        onConfirm={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('option.category.moveNotes.source.cat-work'));

    await waitFor(() =>
      expect(getByTestId('state.category.moveNotes.notes.2')).toBeTruthy(),
    );
    expect(onLoadNotes).toHaveBeenCalledWith('cat-work');
    expect(getByTestId('item.category.moveNotes.note.note-1')).toBeTruthy();
    expect(queryByTestId('option.category.moveNotes.target.cat-work')).toBeNull();
  });

  test('勾选笔记与目标分类后回传目标 id 与笔记 id', async () => {
    const onConfirm = jest.fn();
    const {getByTestId} = render(
      <MoveNotesModal
        visible
        categories={categories}
        onCancel={jest.fn()}
        onLoadNotes={jest.fn(async () => notes)}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.press(getByTestId('option.category.moveNotes.source.cat-work'));
    await waitFor(() =>
      expect(getByTestId('state.category.moveNotes.notes.2')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('item.category.moveNotes.note.note-1'));
    fireEvent.press(getByTestId('item.category.moveNotes.note.note-2'));
    fireEvent.press(getByTestId('option.category.moveNotes.target.cat-life'));

    expect(getByTestId('state.category.moveNotes.selected.2')).toBeTruthy();
    expect(getByTestId('state.category.moveNotes.ready.true')).toBeTruthy();

    fireEvent.press(getByTestId('action.category.moveNotes.confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      targetId: 'cat-life',
      noteIds: ['note-1', 'note-2'],
    });
  });

  test('未选笔记/目标时确认禁用且不回调', async () => {
    const onConfirm = jest.fn();
    const {getByTestId} = render(
      <MoveNotesModal
        visible
        categories={categories}
        onCancel={jest.fn()}
        onLoadNotes={jest.fn(async () => notes)}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.press(getByTestId('option.category.moveNotes.source.cat-work'));
    await waitFor(() =>
      expect(getByTestId('state.category.moveNotes.notes.2')).toBeTruthy(),
    );

    const confirm = getByTestId('action.category.moveNotes.confirm');
    expect(confirm.props.accessibilityState).toEqual({disabled: true});
    fireEvent.press(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  test('加载失败显示错误，取消与重开清空选择', async () => {
    const onCancel = jest.fn();
    const {getByTestId, getByText, rerender} = render(
      <MoveNotesModal
        visible
        categories={categories}
        onCancel={onCancel}
        onLoadNotes={jest.fn(async () => {
          throw new Error('网络错误');
        })}
        onConfirm={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('option.category.moveNotes.source.cat-work'));
    await waitFor(() => expect(getByText('网络错误')).toBeTruthy());

    fireEvent.press(getByTestId('action.category.moveNotes.cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <MoveNotesModal
        visible={false}
        categories={categories}
        onCancel={onCancel}
        onLoadNotes={jest.fn(async () => notes)}
        onConfirm={jest.fn()}
      />,
    );
    rerender(
      <MoveNotesModal
        visible
        categories={categories}
        onCancel={onCancel}
        onLoadNotes={jest.fn(async () => notes)}
        onConfirm={jest.fn()}
      />,
    );
    expect(getByTestId('state.category.moveNotes.source.none')).toBeTruthy();
  });
});
