/**
 * 分类表单回归（NA-ORG-03/04/07）。
 *
 * 历史缺陷：CategoryEditor / CategoryPicker 都误用了「全局 Redux Modal」，
 * 传入的 visible/children 被忽略——分类编辑器永远不显示、选择器点了没反应。
 * 本用例锁住「表单真的渲染、保存真的带数据、选择真的回调」。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');
const { Alert } = require('react-native');

const mockRN = require('react-native');
mockRN.FlatList = ({
  data = [],
  renderItem,
  keyExtractor,
  ListHeaderComponent,
  ListEmptyComponent,
  ...rest
}) => {
  const toElement = (candidate, key) => {
    if (!candidate) {
      return null;
    }
    if (React.isValidElement(candidate)) {
      return React.cloneElement(candidate, { key });
    }
    return React.createElement(candidate, { key });
  };
  const rows = (data || []).map((item, index) => {
    const key = keyExtractor ? String(keyExtractor(item, index)) : `row-${index}`;
    return React.createElement(
      React.Fragment,
      { key },
      renderItem({ item, index, separators: {} }),
    );
  });
  return React.createElement(
    mockRN.View,
    rest,
    [toElement(ListHeaderComponent, 'header'), ...rows, rows.length === 0 ? toElement(ListEmptyComponent, 'empty') : null]
      .filter(Boolean),
  );
};

const CategoryEditor = require('../CategoryEditor').default;
const CategoryPicker = require('../CategoryPicker').default;

const categories = [
  { id: 'cat-1', name: '工作', color: '#2196F3' },
  { id: 'cat-2', name: '生活', parent: 'cat-1' },
];

describe('CategoryEditor', () => {
  beforeEach(() => {
    Alert.alert.mockClear();
  });

  test('新建分类：输入名称后保存，回调带完整表单数据', () => {
    const onSave = jest.fn();
    const { getByTestId, getByText } = render(
      <CategoryEditor
        visible
        category={null}
        allCategories={categories}
        onSave={onSave}
        onCancel={jest.fn()}
      />,
    );

    fireEvent.changeText(getByTestId('input.categoryEditor.name'), '  灵感  ');
    fireEvent.changeText(getByTestId('input.categoryEditor.description'), '随手记');
    fireEvent.press(getByTestId('action.categoryEditor.color.4CAF50'));
    fireEvent.press(getByText('创建'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '灵感',
        description: '随手记',
        color: '#4CAF50',
        icon: 'folder',
      }),
    );
  });

  test('重名分类不保存，并给出提示', () => {
    const onSave = jest.fn();
    const { getByTestId, getByText } = render(
      <CategoryEditor
        visible
        category={null}
        allCategories={categories}
        onSave={onSave}
        onCancel={jest.fn()}
      />,
    );

    fireEvent.changeText(getByTestId('input.categoryEditor.name'), '工作');
    fireEvent.press(getByText('创建'));

    expect(onSave).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('提示', '该分类名称已存在');
  });

  test('编辑分类时选择父分类并保存（父分类选择器真实回调）', () => {
    const onSave = jest.fn();
    const { getByTestId, getByText } = render(
      <CategoryEditor
        visible
        category={{ id: 'cat-2', name: '生活' }}
        allCategories={categories}
        onSave={onSave}
        onCancel={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('action.categoryEditor.pickParent'));
    fireEvent.press(getByTestId('item.categoryPicker.cat-1'));
    fireEvent.press(getByText('保存'));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cat-2', name: '生活', parent: 'cat-1' }),
    );
  });

  test('编辑分类时不能把自己选为父分类', () => {
    const { queryByTestId } = render(
      <CategoryEditor
        visible
        category={{ id: 'cat-1', name: '工作' }}
        allCategories={categories}
        onSave={jest.fn()}
        onCancel={jest.fn()}
      />,
    );

    fireEvent.press(queryByTestId('action.categoryEditor.pickParent'));

    expect(queryByTestId('item.categoryPicker.cat-1')).toBeNull();
  });
});

describe('CategoryPicker', () => {
  test('点击分类返回其 id', () => {
    const onSelect = jest.fn();
    const { getByTestId } = render(
      <CategoryPicker visible categories={categories} onSelect={onSelect} onCancel={jest.fn()} />,
    );

    fireEvent.press(getByTestId('item.categoryPicker.cat-2'));
    expect(onSelect).toHaveBeenCalledWith('cat-2');
  });

  test('allowNone 时「无」返回 null', () => {
    const onSelect = jest.fn();
    const { getByTestId } = render(
      <CategoryPicker
        visible
        categories={categories}
        allowNone
        onSelect={onSelect}
        onCancel={jest.fn()}
      />,
    );

    fireEvent.press(getByTestId('item.categoryPicker.none'));
    expect(onSelect).toHaveBeenCalledWith(null);
  });
});
