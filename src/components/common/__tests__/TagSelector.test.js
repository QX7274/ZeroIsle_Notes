/**
 * 标签选择器回归（NA-ORG-02）。
 *
 * TagSelector 此前全仓零引用；接入编辑器前先锁住「选择/移除/新建」三条回调。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockRN = require('react-native');
mockRN.FlatList = ({
  data = [],
  renderItem,
  keyExtractor,
  ListEmptyComponent,
  ...rest
}) => {
  const rows = (data || []).map((item, index) => {
    const key = keyExtractor ? String(keyExtractor(item, index)) : `row-${index}`;
    return React.createElement(
      React.Fragment,
      { key },
      renderItem({ item, index, separators: {} }),
    );
  });
  const empty = rows.length === 0 && ListEmptyComponent
    ? (React.isValidElement(ListEmptyComponent)
      ? React.cloneElement(ListEmptyComponent, { key: 'empty' })
      : React.createElement(ListEmptyComponent, { key: 'empty' }))
    : null;
  return React.createElement(mockRN.View, rest, [...rows, empty].filter(Boolean));
};

const TagSelector = require('../TagSelector').default;

describe('TagSelector', () => {
  test('选择已有标签后确认，回调带完整标签对象', () => {
    const onTagsChange = jest.fn();
    const { getByTestId } = render(
      <TagSelector
        selectedTags={[]}
        availableTags={[{ id: 'tag-1', name: '工作' }]}
        onTagsChange={onTagsChange}
      />,
    );

    fireEvent.press(getByTestId('action.tagSelector.open'));
    fireEvent.press(getByTestId('item.tagSelector.tag-1'));
    fireEvent.press(getByTestId('action.tagSelector.confirm'));

    expect(onTagsChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'tag-1', name: '工作' }),
    ]);
  });

  test('移除已选标签立即回调', () => {
    const onTagsChange = jest.fn();
    const { getByTestId } = render(
      <TagSelector
        selectedTags={[{ id: 'tag-1', name: '工作' }]}
        availableTags={[]}
        onTagsChange={onTagsChange}
      />,
    );

    fireEvent.press(getByTestId('action.tagSelector.remove.tag-1'));
    expect(onTagsChange).toHaveBeenCalledWith([]);
  });

  test('新建标签：创建成功后自动选中并回调', async () => {
    const onCreateTag = jest.fn().mockResolvedValue({ id: 'tag-new', name: '灵感' });
    const onTagsChange = jest.fn();
    const { getByTestId } = render(
      <TagSelector
        selectedTags={[]}
        availableTags={[]}
        onTagsChange={onTagsChange}
        onCreateTag={onCreateTag}
      />,
    );

    fireEvent.changeText(getByTestId('input.tagSelector.newTag'), '灵感');
    fireEvent.press(getByTestId('action.tagSelector.create'));

    await waitFor(() =>
      expect(onTagsChange).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'tag-new', name: '灵感' }),
      ]),
    );
    expect(onCreateTag).toHaveBeenCalledWith('灵感');
  });

  test('可用标签缺少 id 时用名称作稳定 key（不再崩溃）', () => {
    const { getByTestId } = render(
      <TagSelector
        selectedTags={[]}
        availableTags={[{ name: '无 ID 标签' }]}
        onTagsChange={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('action.tagSelector.open'));
    expect(getByTestId('item.tagSelector.无 ID 标签')).toBeTruthy();
  });
});
