/**
 * 分类树节点（NA-UX-16/19）：展开/收起、点击、编辑删除与无障碍状态。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2563EB',
      card: '#FFFFFF',
      text: '#111111',
      textSecondary: '#666666',
      border: '#DDDDDD',
      error: '#DC2626',
      shadow: '#000000',
    },
  }),
}));

// Typography 会读取完整主题（colors + typography），这里只关心分类组件行为，
// 直接把排版 Text 换成本地 Text 宿主。
jest.mock('../../common/Typography', () => {
  const { Text } = require('react-native');
  return { __esModule: true, Text, Heading: Text, Body: Text, Label: Text, default: { Text } };
});

const { TreeNode } = require('../CategoryTree');

const TREE = {
  id: 'cat-root',
  name: '工作',
  note_count: 3,
  color: '#2563EB',
  children: [
    { id: 'cat-child', name: '项目 A', note_count: 2, color: '#2563EB' },
  ],
};

describe('CategoryTree 节点', () => {
  test('默认展开子节点，展开按钮可收起并更新状态', () => {
    const { getByLabelText, queryByText } = render(
      <TreeNode node={TREE} onPress={jest.fn()} />,
    );

    expect(queryByText('项目 A')).toBeTruthy();
    const toggle = getByLabelText('收起子分类 工作');
    expect(toggle.props.accessibilityState).toEqual({ expanded: true });

    fireEvent.press(toggle);
    expect(queryByText('项目 A')).toBeNull();
    expect(getByLabelText('展开子分类 工作').props.accessibilityState).toEqual({
      expanded: false,
    });
  });

  test('节点点击回调携带节点对象并播报选中状态', () => {
    const onPress = jest.fn();
    const { getByLabelText } = render(
      <TreeNode node={TREE} onPress={onPress} selectedId="cat-root" />,
    );
    const node = getByLabelText('分类 工作，3 篇笔记');
    expect(node.props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(node);
    expect(onPress).toHaveBeenCalledWith(TREE);
  });

  test('编辑/删除按钮阻止冒泡并回调节点', () => {
    const onPress = jest.fn();
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const { getByLabelText } = render(
      <TreeNode
        node={{ id: 'cat-leaf', name: '归档', note_count: 0 }}
        onPress={onPress}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );

    const editEvent = { stopPropagation: jest.fn() };
    fireEvent.press(getByLabelText('编辑分类 归档'), editEvent);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-leaf' }));
    expect(editEvent.stopPropagation).toHaveBeenCalled();

    const deleteEvent = { stopPropagation: jest.fn() };
    fireEvent.press(getByLabelText('删除分类 归档'), deleteEvent);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'cat-leaf' }));
    expect(deleteEvent.stopPropagation).toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
  });
});
