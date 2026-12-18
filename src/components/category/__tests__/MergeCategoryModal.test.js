/**
 * NA-ORG-17：合并分类弹窗。
 *
 * 只验证选择规则与回传参数，真实合并请求由 CategoryManager 测试覆盖。
 */
const React = require('react');
const {render, fireEvent} = require('@testing-library/react-native');

const mockPalette = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  primary: '#2563EB',
  onPrimary: '#FFFFFF',
  border: '#DDDDDD',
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

const MergeCategoryModal = require('../MergeCategoryModal').default;

const categories = [
  {id: 'cat-work', name: '工作', is_system: false},
  {_id: 'cat-life', name: '生活'},
  {id: 'cat-system', name: '系统', is_system: true},
];

describe('MergeCategoryModal', () => {
  test('系统分类不能作为源分类，但可以作为目标', () => {
    const {queryByTestId, getByTestId} = render(
      <MergeCategoryModal visible categories={categories} onCancel={jest.fn()} onConfirm={jest.fn()} />,
    );

    expect(queryByTestId('option.category.merge.source.cat-system')).toBeNull();
    expect(getByTestId('option.category.merge.target.cat-system')).toBeTruthy();
  });

  test('选定源分类后，目标列表不再显示该分类', () => {
    const {getByTestId, queryByTestId} = render(
      <MergeCategoryModal visible categories={categories} onCancel={jest.fn()} onConfirm={jest.fn()} />,
    );

    fireEvent.press(getByTestId('option.category.merge.source.cat-work'));

    expect(getByTestId('state.category.merge.source.cat-work')).toBeTruthy();
    expect(queryByTestId('option.category.merge.target.cat-work')).toBeNull();
  });

  test('未选齐源/目标前确认禁用，选齐后回传两个 id', () => {
    const onConfirm = jest.fn();
    const {getByTestId} = render(
      <MergeCategoryModal visible categories={categories} onCancel={jest.fn()} onConfirm={onConfirm} />,
    );

    const confirm = getByTestId('action.category.merge.confirm');
    expect(confirm.props.accessibilityState).toEqual({disabled: true});
    fireEvent.press(confirm);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('option.category.merge.source.cat-work'));
    fireEvent.press(getByTestId('option.category.merge.target.cat-life'));

    expect(getByTestId('state.category.merge.ready.true')).toBeTruthy();
    fireEvent.press(getByTestId('action.category.merge.confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      sourceId: 'cat-work',
      targetId: 'cat-life',
    });
  });

  test('取消与关闭回传 onCancel，重新打开会清空选择', () => {
    const onCancel = jest.fn();
    const {getByTestId, rerender} = render(
      <MergeCategoryModal visible categories={categories} onCancel={onCancel} onConfirm={jest.fn()} />,
    );

    fireEvent.press(getByTestId('option.category.merge.source.cat-work'));
    expect(getByTestId('state.category.merge.source.cat-work')).toBeTruthy();

    fireEvent.press(getByTestId('action.category.merge.cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <MergeCategoryModal visible={false} categories={categories} onCancel={onCancel} onConfirm={jest.fn()} />,
    );
    rerender(
      <MergeCategoryModal visible categories={categories} onCancel={onCancel} onConfirm={jest.fn()} />,
    );
    expect(getByTestId('state.category.merge.source.none')).toBeTruthy();
  });
});
