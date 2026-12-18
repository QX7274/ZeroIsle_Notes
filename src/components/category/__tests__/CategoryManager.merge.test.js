/**
 * NA-ORG-17：分类管理页的合并分类入口。
 *
 * 真实合并请求由 categorySlice 处理；这里验证工具栏入口、弹窗选择与
 * dispatch(mergeCategories) 的接线，以及成功后的列表刷新。
 */
const React = require('react');
const {render, fireEvent, waitFor, act} = require('@testing-library/react-native');

const mockDispatch = jest.fn();
let mockState;

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: selector => selector(mockState),
}));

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

jest.mock('../../../redux/slices/categorySlice', () => {
  const mergeCategories = jest.fn(payload => ({
    type: 'category/mergeCategories',
    payload,
    unwrap: () => Promise.resolve(payload),
  }));
  const moveNotesToCategory = jest.fn(payload => ({
    type: 'category/moveNotesToCategory',
    payload,
    unwrap: () => Promise.resolve(payload),
  }));
  return {
    fetchCategories: jest.fn(() => ({type: 'category/fetchCategories'})),
    fetchCategoryTree: jest.fn(() => ({type: 'category/fetchCategoryTree'})),
    fetchCategoryNotes: jest.fn(({id}) => ({
      type: 'category/fetchCategoryNotes',
      payload: id,
      unwrap: () =>
        Promise.resolve({
          categoryId: id,
          notes: [{id: 'note-1', title: '会议纪要'}],
        }),
    })),
    createCategory: jest.fn(() => ({type: 'category/create'})),
    updateCategory: jest.fn(() => ({type: 'category/update'})),
    deleteCategory: jest.fn(() => ({type: 'category/delete'})),
    mergeCategories,
    moveNotesToCategory,
    setCurrentCategory: jest.fn(() => ({type: 'category/setCurrent'})),
    clearError: jest.fn(() => ({type: 'category/clearError'})),
    clearSuccessMessage: jest.fn(() => ({type: 'category/clearSuccess'})),
    selectCategories: state => state.categories,
    selectCategoryTree: state => state.categoryTree,
    selectCurrentCategory: state => state.currentCategory,
    selectIsLoading: state => state.isLoading,
    selectIsCreating: state => state.isCreating,
    selectIsUpdating: state => state.isUpdating,
    selectIsDeleting: state => state.isDeleting,
    selectError: state => state.error,
    selectSuccessMessage: state => state.successMessage,
  };
});

jest.mock('../../../redux/slices/uiSlice', () => ({
  showToast: jest.fn(payload => ({type: 'ui/showToast', payload})),
}));

jest.mock('../../common/Typography', () => {
  const ReactMock = require('react');
  const {Text} = require('react-native');
  const Typography = props => ReactMock.createElement(Text, props, props.children);
  return {Text: Typography, Heading: Typography, default: Typography};
});

jest.mock('../CategoryList', () => {
  const ReactMock = require('react');
  const {View} = require('react-native');
  return () => ReactMock.createElement(View, {testID: 'stub.category.list'});
});
jest.mock('../CategoryTree', () => () => null);
jest.mock('../CategoryEditor', () => () => null);
jest.mock('../CategoryStatistics', () => () => null);
jest.mock('../../common', () => ({
  Loading: () => null,
}));

const categorySlice = require('../../../redux/slices/categorySlice');
const CategoryManager = require('../CategoryManager').default;

const baseState = {
  categories: [
    {id: 'cat-work', name: '工作'},
    {id: 'cat-life', name: '生活'},
  ],
  categoryTree: [],
  currentCategory: null,
  isLoading: false,
  isCreating: false,
  isUpdating: false,
  isDeleting: false,
  error: null,
  successMessage: null,
};

describe('CategoryManager 合并分类', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDispatch.mockImplementation(action => action);
    mockState = {...baseState};
  });

  test('工具栏可打开合并弹窗并派发源/目标分类', async () => {
    const {getByTestId} = render(<CategoryManager />);

    fireEvent.press(getByTestId('action.category.merge'));
    expect(getByTestId('modal.category.merge')).toBeTruthy();

    fireEvent.press(getByTestId('option.category.merge.source.cat-work'));
    fireEvent.press(getByTestId('option.category.merge.target.cat-life'));

    await act(async () => {
      fireEvent.press(getByTestId('action.category.merge.confirm'));
    });

    expect(categorySlice.mergeCategories).toHaveBeenCalledWith({
      sourceId: 'cat-work',
      targetId: 'cat-life',
    });
    await waitFor(() =>
      expect(categorySlice.fetchCategories).toHaveBeenCalledTimes(2),
    );
  });

  test('少于两个分类时合并入口禁用', () => {
    mockState = {...baseState, categories: [{id: 'cat-work', name: '工作'}]};
    const {getByTestId} = render(<CategoryManager />);

    const mergeButton = getByTestId('action.category.merge');
    expect(mergeButton.props.accessibilityState).toEqual({disabled: true});
  });

  test('移动笔记入口加载源分类笔记并派发目标与笔记 id', async () => {
    const {getByTestId} = render(<CategoryManager />);

    fireEvent.press(getByTestId('action.category.moveNotes'));
    fireEvent.press(getByTestId('option.category.moveNotes.source.cat-work'));

    await waitFor(() =>
      expect(getByTestId('state.category.moveNotes.notes.1')).toBeTruthy(),
    );
    expect(categorySlice.fetchCategoryNotes).toHaveBeenCalledWith({
      id: 'cat-work',
    });

    fireEvent.press(getByTestId('item.category.moveNotes.note.note-1'));
    fireEvent.press(getByTestId('option.category.moveNotes.target.cat-life'));
    await act(async () => {
      fireEvent.press(getByTestId('action.category.moveNotes.confirm'));
    });

    expect(categorySlice.moveNotesToCategory).toHaveBeenCalledWith({
      categoryId: 'cat-life',
      noteIds: ['note-1'],
    });
    await waitFor(() =>
      expect(categorySlice.fetchCategories).toHaveBeenCalledTimes(2),
    );
  });

  test('没有分类时移动笔记入口禁用', () => {
    mockState = {...baseState, categories: []};
    const {getByTestId} = render(<CategoryManager />);

    expect(
      getByTestId('action.category.moveNotes').props.accessibilityState,
    ).toEqual({disabled: true});
  });
});
