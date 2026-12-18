/**
 * 分类列表加载骨架（NA-UX-11）。
 *
 * 首屏请求中不再返回空内容；用 5 行结构骨架占位，加载完成后才显示空态。
 */
const React = require('react');
const {render} = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      card: '#FFFFFF',
      border: '#DDDDDD',
      text: '#111111',
      textSecondary: '#666666',
      primary: '#2563EB',
    },
  }),
}));

jest.mock('../../common', () => {
  const ReactLocal = require('react');
  const {Text} = require('react-native');
  return {
    __esModule: true,
    EmptyState: ({title}) => ReactLocal.createElement(Text, null, title),
  };
});

const CategoryList = require('../CategoryList').default;

describe('CategoryList 加载骨架（NA-UX-11）', () => {
  test('加载中渲染 5 行骨架而不是空白', () => {
    const utils = render(
      React.createElement(CategoryList, {
        categories: [],
        isLoading: true,
      }),
    );

    // FlatList 在 Jest 宿主里不渲染空列表内容，直接渲染其 ListEmptyComponent。
    const empty = utils.getByTestId('list.categories').props.ListEmptyComponent;
    const state = render(React.createElement(empty));

    expect(state.getByTestId('skeleton.categories')).toBeTruthy();
    expect(state.getByTestId('skeleton.categories.row.4')).toBeTruthy();
    expect(state.queryByText('暂无分类')).toBeNull();
  });

  test('加载结束且无数据时回到空态', () => {
    const utils = render(
      React.createElement(CategoryList, {
        categories: [],
        isLoading: false,
      }),
    );

    const empty = utils.getByTestId('list.categories').props.ListEmptyComponent;
    const state = render(React.createElement(empty));

    expect(state.queryByTestId('skeleton.categories')).toBeNull();
    expect(state.getByText('暂无分类')).toBeTruthy();
  });
});
