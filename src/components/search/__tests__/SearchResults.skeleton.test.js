/**
 * 搜索结果加载骨架（NA-UX-11）。
 *
 * 搜索结果首屏请求中保留 `state.search.results.loading` 锚点，同时用 6 行
 * 结构骨架替代居中转圈，加载完成后仍走原有结果/错误/空态分支。
 */
const React = require('react');
const {render} = require('@testing-library/react-native');

// common 桶会连带加载 ColorPicker/AsyncStorage 等原生依赖；加载分支只需要骨架，
// 这里把无关组件替身化。
jest.mock('../../common', () => {
  const ReactLocal = require('react');
  const {View, Text} = require('react-native');
  return {
    __esModule: true,
    Card: ({children, ...props}) =>
      ReactLocal.createElement(View, props, children),
    ScreenState: () => null,
    resolveStateMessage: error => String(error || ''),
    Text,
  };
});

jest.mock('../../common/Typography', () => {
  const {Text} = require('react-native');
  return {__esModule: true, Text};
});

jest.mock('../../common/AdvancedMarkdownPreview', () => () => null);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#FFFFFF',
        text: '#111111',
        textSecondary: '#666666',
        border: '#DDDDDD',
        primary: '#2563EB',
      },
    },
    colors: {
      background: '#FFFFFF',
      card: '#FFFFFF',
      text: '#111111',
      textSecondary: '#666666',
      border: '#DDDDDD',
      primary: '#2563EB',
    },
  }),
}));

const SearchResults = require('../SearchResults').default;

describe('SearchResults 加载骨架（NA-UX-11）', () => {
  test('加载中保留状态锚点并渲染 6 行骨架', () => {
    const utils = render(
      React.createElement(SearchResults, {
        results: [],
        isLoading: true,
        error: null,
        onRetry: jest.fn(),
        onResultPress: jest.fn(),
      }),
    );

    expect(utils.getByTestId('state.search.results.loading')).toBeTruthy();
    expect(utils.getByTestId('skeleton.search.results')).toBeTruthy();
    expect(utils.getByTestId('skeleton.search.results.row.5')).toBeTruthy();
  });
});
