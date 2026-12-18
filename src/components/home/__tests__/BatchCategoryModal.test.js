/**
 * BatchCategoryModal 行为（NA-ORG-13）。
 *
 * - 服务端分类与本地 Realm 分类合并去重；
 * - 选中分类回传 id/name，选「无分类」回传 null；
 * - 未选择时不可确认；关闭/取消回传 onCancel。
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
  onPrimary: '#FFFFFF',
  disabled: '#CBD5E1',
};

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ colors: mockColors, theme: { colors: mockColors } }),
}));

const mockDispatch = jest.fn(action => Promise.resolve(action));

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: selector =>
    selector({
      category: {
        categories: [
          { id: 'cat-server', name: '服务端分类', color: '#00AA00' },
        ],
      },
    }),
}));

jest.mock('../../../redux/slices/categorySlice', () => ({
  fetchCategories: jest.fn(() => ({ type: 'category/fetchCategories' })),
  selectCategories: state => state.category.categories,
}));

jest.mock('../../../services/api/notesApi', () => ({
  __esModule: true,
  default: {
    getNoteCategories: jest.fn(async () => ({
      success: true,
      data: [
        { _id: 'cat-local', name: '本地分类', color: '#FF0000' },
        { _id: 'cat-server', name: '重复分类', color: '#000000' },
      ],
    })),
  },
}));

const BatchCategoryModal = require('../BatchCategoryModal').default;

const renderModal = (props = {}) =>
  render(
    <BatchCategoryModal
      visible
      selectedCount={3}
      onCancel={jest.fn()}
      onConfirm={jest.fn()}
      {...props}
    />,
  );

describe('BatchCategoryModal', () => {
  beforeEach(() => {
    mockDispatch.mockClear();
  });

  test('合并服务端与本地分类、去重后按 id 可选，并刷新服务端分类', async () => {
    const { getByTestId, getByText, queryByText } = renderModal();

    await waitFor(() => getByTestId('action.batchCategory.select.cat-local'));
    expect(getByTestId('action.batchCategory.select.cat-server')).toBeTruthy();
    expect(getByText('已选 3 条笔记')).toBeTruthy();
    // 同 id 的服务端分类只保留一份，本地别名不会覆盖或重复出现。
    expect(queryByText('重复分类')).toBeNull();
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'category/fetchCategories' });
  });

  test('未选择时确认不可用；选择分类后回传 id 与名称', async () => {
    const onConfirm = jest.fn();
    const { getByTestId } = renderModal({ onConfirm });

    await waitFor(() => getByTestId('action.batchCategory.select.cat-local'));
    expect(
      getByTestId('action.batchCategory.confirm').props.accessibilityState,
    ).toEqual({ disabled: true });

    fireEvent.press(getByTestId('action.batchCategory.select.cat-local'));
    expect(
      getByTestId('action.batchCategory.confirm').props.accessibilityState,
    ).toEqual({ disabled: false });

    fireEvent.press(getByTestId('action.batchCategory.confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      categoryId: 'cat-local',
      categoryName: '本地分类',
    });
  });

  test('选择「无分类」回传 categoryId: null', async () => {
    const onConfirm = jest.fn();
    const { getByTestId } = renderModal({ onConfirm });

    await waitFor(() => getByTestId('action.batchCategory.select.none'));
    fireEvent.press(getByTestId('action.batchCategory.select.none'));
    fireEvent.press(getByTestId('action.batchCategory.confirm'));

    expect(onConfirm).toHaveBeenCalledWith({
      categoryId: null,
      categoryName: '',
    });
  });

  test('关闭与取消按钮回传 onCancel', async () => {
    const onCancel = jest.fn();
    const { getByTestId } = renderModal({ onCancel });

    await waitFor(() => getByTestId('action.batchCategory.close'));
    fireEvent.press(getByTestId('action.batchCategory.close'));
    fireEvent.press(getByTestId('action.batchCategory.cancel'));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
