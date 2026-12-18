/**
 * BatchTagModal 行为（NA-HOME-19）。
 * 选择标签后按模式回传；空选择不可确认；关闭按钮回传 onCancel。
 */

const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

// jestSetup 把 FlatList 换成字符串宿主，不会展开 data；TagSelector 用 FlatList 渲染标签，
// 这里按 data 展开，才能点到具体标签项。
const mockRN = require('react-native');
mockRN.FlatList = ({ data = [], renderItem, keyExtractor }) =>
  React.createElement(
    mockRN.View,
    null,
    (data || []).map((item, index) =>
      React.createElement(
        React.Fragment,
        { key: keyExtractor ? String(keyExtractor(item, index)) : `row-${index}` },
        renderItem({ item, index, separators: {} }),
      ),
    ),
  );

const mockColors = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  text: '#111111',
  textSecondary: '#666666',
  border: '#DDDDDD',
  primary: '#2563EB',
  white: '#FFFFFF',
  onPrimary: '#FFFFFF',
  disabled: '#CBD5E1',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: mockColors, theme: { colors: mockColors } }),
}));

const BatchTagModal = require('../BatchTagModal').default;

const options = [{ id: 't1', name: '工作', count: 2 }];

const selectWorkTag = async getByTestId => {
  await waitFor(() => getByTestId('action.tagSelector.open'));
  fireEvent.press(getByTestId('action.tagSelector.open'));
  fireEvent.press(getByTestId('item.tagSelector.t1'));
  fireEvent.press(getByTestId('action.tagSelector.confirm'));
};

describe('BatchTagModal', () => {
  test('默认添加模式：选择标签后回传', async () => {
    const onConfirm = jest.fn();
    const { getByTestId, getByText } = render(
      <BatchTagModal
        visible
        selectedCount={3}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
        loadOptions={async () => options}
      />,
    );

    await waitFor(() => getByTestId('action.batchTag.confirm'));
    expect(getByText('已选 3 条笔记')).toBeTruthy();
    expect(
      getByTestId('action.batchTag.confirm').props.accessibilityState,
    ).toEqual({ disabled: true });

    await selectWorkTag(getByTestId);
    fireEvent.press(getByTestId('action.batchTag.confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      tagNames: ['工作'],
      mode: 'add',
    });
  });

  test('切换到移除模式后按 remove 回传', async () => {
    const onConfirm = jest.fn();
    const { getByTestId } = render(
      <BatchTagModal
        visible
        selectedCount={2}
        onCancel={jest.fn()}
        onConfirm={onConfirm}
        loadOptions={async () => options}
      />,
    );

    await waitFor(() => getByTestId('action.batchTag.mode.remove'));
    fireEvent.press(getByTestId('action.batchTag.mode.remove'));
    await selectWorkTag(getByTestId);
    fireEvent.press(getByTestId('action.batchTag.confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      tagNames: ['工作'],
      mode: 'remove',
    });
  });

  test('关闭与取消按钮回传 onCancel', async () => {
    const onCancel = jest.fn();
    const { getByTestId } = render(
      <BatchTagModal
        visible
        selectedCount={1}
        onCancel={onCancel}
        onConfirm={jest.fn()}
        loadOptions={async () => options}
      />,
    );
    await waitFor(() => getByTestId('action.batchTag.cancel'));
    fireEvent.press(getByTestId('action.batchTag.cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
