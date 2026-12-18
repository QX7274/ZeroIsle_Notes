/**
 * SmartViewModal 行为（NA-ORG-12）。
 * 三个智能视图选项、选中回传、清除与关闭。
 */

const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

const mockColors = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  primary: '#2563EB',
  white: '#FFFFFF',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: mockColors, theme: { colors: mockColors } }),
}));

const SmartViewModal = require('../SmartViewModal').default;

describe('SmartViewModal', () => {
  test('展示本周新建/未分类/待整理三个选项与说明', () => {
    const { getByText, getByTestId } = render(
      <SmartViewModal
        visible
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    expect(getByTestId('modal.home.smartView')).toBeTruthy();
    expect(getByTestId('item.smartView.week')).toBeTruthy();
    expect(getByTestId('item.smartView.uncategorized')).toBeTruthy();
    expect(getByTestId('item.smartView.inbox')).toBeTruthy();
    expect(getByText('本周新建')).toBeTruthy();
    expect(getByText('未分类')).toBeTruthy();
    expect(getByText('待整理')).toBeTruthy();
    expect(getByText('既没有分类、也没有标签的笔记')).toBeTruthy();
  });

  test('点击选项后回传 id 并关闭，已选项带选中状态', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = render(
      <SmartViewModal
        visible
        selected="week"
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    expect(getByTestId('item.smartView.week').props.accessibilityState).toEqual({
      selected: true,
    });
    fireEvent.press(getByTestId('item.smartView.inbox'));
    expect(onSelect).toHaveBeenCalledWith('inbox');
    expect(onClose).toHaveBeenCalled();
  });

  test('清除入口回传 null，并在未选中时标记为当前状态', () => {
    const onSelect = jest.fn();
    const { getByTestId } = render(
      <SmartViewModal
        visible
        selected="week"
        onSelect={onSelect}
        onClose={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('action.smartView.clear'));
    expect(onSelect).toHaveBeenCalledWith(null);

    const { getByTestId: getByTestIdIdle } = render(
      <SmartViewModal visible onSelect={jest.fn()} onClose={jest.fn()} />,
    );
    expect(
      getByTestIdIdle('action.smartView.clear').props.accessibilityState,
    ).toEqual({selected: true});
  });

  test('关闭按钮调用 onClose', () => {
    const onClose = jest.fn();
    const { getByTestId } = render(
      <SmartViewModal visible onSelect={jest.fn()} onClose={onClose} />,
    );

    fireEvent.press(getByTestId('action.smartView.close'));
    expect(onClose).toHaveBeenCalled();
  });
});
