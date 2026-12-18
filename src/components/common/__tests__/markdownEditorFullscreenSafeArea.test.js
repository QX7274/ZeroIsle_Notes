/**
 * NA-EDIT-23：MarkdownEditorIntegration 全屏编辑头部安全区。
 *
 * 旧样式把 `paddingTop: 50` 写死在 StyleSheet 里，刘海屏上与状态栏
 * 高度不匹配。这里用可变的 safe-area mock 验证：有真实 inset 时取
 * 较大值；inset 为 0（测试/无 Provider）时仍回落 50。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

let mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        card: '#F5F5F5',
        text: '#111111',
        textSecondary: '#666666',
        border: '#DDDDDD',
        primary: '#2563EB',
        warning: '#FF9500',
      },
      dimensions: {},
    },
  }),
}));

jest.mock('../EnhancedMarkdownEditor', () => {
  const R = require('react');
  const { Text } = require('react-native');
  return () => R.createElement(Text, null, 'editor');
});

const MarkdownEditorIntegration = require('../MarkdownEditorIntegration').default;

const flattenStyle = style => {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return style.reduce(
      (acc, item) => Object.assign(acc, flattenStyle(item)),
      {},
    );
  }
  return style;
};

const openFullscreen = () => {
  const utils = render(
    React.createElement(MarkdownEditorIntegration, {
      value: 'A',
      onChange: jest.fn(),
    }),
  );
  fireEvent.press(utils.getByTestId('action.markdownEditor.fullscreen'));
  return utils;
};

describe('MarkdownEditorIntegration 全屏头部安全区', () => {
  beforeEach(() => {
    mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };
  });

  test('刘海屏使用真实状态栏高度（59）', () => {
    const { getByTestId } = openFullscreen();
    expect(
      flattenStyle(getByTestId('state.markdownEditor.fullscreen').props.style)
        .paddingTop,
    ).toBe(59);
  });

  test('inset 为 0 时回落旧值 50', () => {
    mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
    const { getByTestId } = openFullscreen();
    expect(
      flattenStyle(getByTestId('state.markdownEditor.fullscreen').props.style)
        .paddingTop,
    ).toBe(50);
  });
});
