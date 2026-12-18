/**
 * 分类卡片（NA-UX-16/19）：主操作/编辑/删除回调与无障碍标签。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2563EB',
      primaryLight: '#DBEAFE',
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

const CategoryCard = require('../CategoryCard').default;

const CATEGORY = {
  id: 'cat-1',
  name: '工作',
  description: '工作相关笔记',
  note_count: 12,
  color: '#2563EB',
};

describe('CategoryCard', () => {
  test('主点击与长按回调携带分类对象，并播报名称/数量', () => {
    const onPress = jest.fn();
    const onLongPress = jest.fn();
    const { getByLabelText } = render(
      <CategoryCard
        category={CATEGORY}
        onPress={onPress}
        onLongPress={onLongPress}
      />,
    );

    const card = getByLabelText('分类 工作，12 篇笔记');
    expect(card.props.accessibilityRole).toBe('button');
    fireEvent.press(card);
    fireEvent(card, 'longPress');
    expect(onPress).toHaveBeenCalledWith(CATEGORY);
    expect(onLongPress).toHaveBeenCalledWith(CATEGORY);
  });

  test('编辑/删除按钮有独立标签且阻止冒泡', () => {
    const onPress = jest.fn();
    const onEdit = jest.fn();
    const onDelete = jest.fn();
    const { getByLabelText } = render(
      <CategoryCard
        category={CATEGORY}
        onPress={onPress}
        onEdit={onEdit}
        onDelete={onDelete}
      />,
    );

    const event = { stopPropagation: jest.fn() };
    fireEvent.press(getByLabelText('编辑分类 工作'), event);
    expect(onEdit).toHaveBeenCalledWith(CATEGORY);
    expect(event.stopPropagation).toHaveBeenCalled();

    const deleteEvent = { stopPropagation: jest.fn() };
    fireEvent.press(getByLabelText('删除分类 工作'), deleteEvent);
    expect(onDelete).toHaveBeenCalledWith(CATEGORY);
    expect(deleteEvent.stopPropagation).toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
  });

  test('选中态写入 accessibilityState 与标签', () => {
    const { getByLabelText } = render(
      <CategoryCard category={CATEGORY} isSelected onPress={jest.fn()} />,
    );
    const card = getByLabelText('分类 工作，12 篇笔记，已选中');
    expect(card.props.accessibilityState).toEqual({ selected: true });
  });
});
