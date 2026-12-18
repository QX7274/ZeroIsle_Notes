/**
 * 分类管理页（NA-UX-19）：加载分类、选择分类回传首页筛选参数、搜索结果跳转。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#FFFFFF',
      card: '#FFFFFF',
      text: '#111111',
      primary: '#2563EB',
    },
  }),
}));

jest.mock('../../../components/search', () => {
  const ReactMock = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return {
    UnifiedSearchBar: ({ onSearch, onCancel }) =>
      ReactMock.createElement(
        ReactMock.Fragment,
        null,
        ReactMock.createElement(
          TouchableOpacity,
          {
            testID: 'stub.search.submit',
            onPress: () =>
              onSearch([{ id: 'note-1', title: '分类下笔记' }]),
          },
          ReactMock.createElement(Text, null, 'search'),
        ),
        ReactMock.createElement(
          TouchableOpacity,
          { testID: 'stub.search.cancel', onPress: onCancel },
          ReactMock.createElement(Text, null, 'cancel'),
        ),
      ),
  };
});

jest.mock('../../../components/category', () => {
  const ReactMock = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  const CATEGORY = { id: 'cat-1', name: '工作' };
  return {
    CategoryManager: ({ onCategorySelect }) =>
      ReactMock.createElement(
        TouchableOpacity,
        {
          testID: 'stub.category.select',
          onPress: () => onCategorySelect(CATEGORY),
        },
        ReactMock.createElement(Text, null, 'category'),
      ),
  };
});

jest.mock('../../../redux/slices/categorySlice', () => ({
  fetchCategories: jest.fn(() => ({ type: 'category/fetch' })),
  setCurrentCategory: jest.fn(category => ({
    type: 'category/setCurrent',
    payload: category,
  })),
}));

const {
  fetchCategories,
  setCurrentCategory,
} = require('../../../redux/slices/categorySlice');
const CategoryScreen = require('../CategoryScreen').default;

describe('CategoryScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('挂载时请求分类数据', () => {
    render(<CategoryScreen navigation={{ navigate: jest.fn() }} />);
    expect(fetchCategories).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith({ type: 'category/fetch' });
  });

  test('选择分类后写入当前分类并带参数返回首页', () => {
    const navigation = { navigate: jest.fn() };
    const { getByTestId } = render(<CategoryScreen navigation={navigation} />);

    fireEvent.press(getByTestId('stub.category.select'));

    expect(setCurrentCategory).toHaveBeenCalledWith({
      id: 'cat-1',
      name: '工作',
    });
    expect(navigation.navigate).toHaveBeenCalledWith('HomeStack', {
      screen: 'Home',
      params: { categoryId: 'cat-1', categoryName: '工作' },
    });
  });

  test('搜索结果跳转 SearchResults', () => {
    const navigation = { navigate: jest.fn() };
    const { getByTestId } = render(<CategoryScreen navigation={navigation} />);

    fireEvent.press(getByTestId('stub.search.submit'));
    expect(navigation.navigate).toHaveBeenCalledWith('SearchResults', {
      results: [{ id: 'note-1', title: '分类下笔记' }],
      source: 'category',
    });
  });
});
