/**
 * TagFilterModal 行为（NA-HOME-11）。
 * 标签目录加载、选中回传、清除与空态。
 */

const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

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

const TagFilterModal = require('../TagFilterModal').default;

const options = [
  { id: 't1', name: '工作', count: 2, color: '#2563EB' },
  { id: 't2', name: '生活', count: 1, color: '#16A34A' },
];

describe('TagFilterModal', () => {
  test('展示标签及计数，点击后回传并关闭', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId, getByText } = render(
      <TagFilterModal
        visible
        onSelect={onSelect}
        onClose={onClose}
        loadOptions={async () => options}
      />,
    );

    await waitFor(() => getByTestId('item.tagFilter.工作'));
    expect(getByText('工作')).toBeTruthy();
    expect(getByText('2')).toBeTruthy();

    fireEvent.press(getByTestId('item.tagFilter.工作'));
    expect(onSelect).toHaveBeenCalledWith('工作');
    expect(onClose).toHaveBeenCalled();
  });

  test('已选标签时提供清除入口', async () => {
    const onSelect = jest.fn();
    const { getByTestId } = render(
      <TagFilterModal
        visible
        selectedTag="工作"
        onSelect={onSelect}
        onClose={jest.fn()}
        loadOptions={async () => options}
      />,
    );

    await waitFor(() => getByTestId('action.tagFilter.clear'));
    fireEvent.press(getByTestId('action.tagFilter.clear'));
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  test('目录为空时显示空态文案', async () => {
    const { getByText } = render(
      <TagFilterModal
        visible
        onSelect={jest.fn()}
        onClose={jest.fn()}
        loadOptions={async () => []}
      />,
    );
    await waitFor(() => getByText('还没有可用标签，先在笔记里添加标签吧。'));
  });
});
