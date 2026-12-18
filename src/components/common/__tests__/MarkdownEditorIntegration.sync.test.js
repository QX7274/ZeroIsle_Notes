/**
 * 编辑器外部内容同步（版本恢复 / 撤销重做可见性）。
 *
 * 历史缺陷：MarkdownEditorIntegration 只在挂载时读取 value，
 * 父组件 setContent 后内部 currentContent 不更新，恢复版本或撤销只改了状态、
 * 屏幕上的编辑器仍显示旧正文。这里锁定：
 * 1. 用户输入 -> onChange 正常；
 * 2. 父组件同值回传（受控回显）不重置编辑器；
 * 3. 父组件写入不同值（版本恢复/撤销）时编辑器同步。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');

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
  const { Text, TouchableOpacity, View } = require('react-native');
  return ({ value, onChange }) =>
    R.createElement(
      View,
      null,
      R.createElement(Text, { testID: 'mock.editor.value' }, value),
      R.createElement(
        TouchableOpacity,
        { testID: 'mock.editor.type', onPress: () => onChange(`${value}X`) },
        R.createElement(Text, null, 'type'),
      ),
    );
});

const MarkdownEditorIntegration = require('../MarkdownEditorIntegration').default;

const renderEditor = (value, onChange = jest.fn()) => {
  const utils = render(
    React.createElement(MarkdownEditorIntegration, { value, onChange }),
  );
  return { ...utils, onChange };
};

describe('MarkdownEditorIntegration 外部内容同步', () => {
  test('用户输入通过 onChange 上抛并立即显示', () => {
    const { getByTestId, onChange } = renderEditor('A');
    expect(getByTestId('mock.editor.value').props.children).toBe('A');

    fireEvent.press(getByTestId('mock.editor.type'));
    expect(onChange).toHaveBeenCalledWith('AX');
    expect(getByTestId('mock.editor.value').props.children).toBe('AX');
  });

  test('父组件同值回传不回退编辑器', () => {
    const { getByTestId, rerender, onChange } = renderEditor('A');
    fireEvent.press(getByTestId('mock.editor.type'));
    expect(onChange).toHaveBeenLastCalledWith('AX');

    rerender(
      React.createElement(MarkdownEditorIntegration, {
        value: 'AX',
        onChange,
      }),
    );
    expect(getByTestId('mock.editor.value').props.children).toBe('AX');
  });

  test('版本恢复/撤销写入不同 value 时编辑器同步', () => {
    const { getByTestId, rerender, onChange } = renderEditor('A');
    fireEvent.press(getByTestId('mock.editor.type'));
    expect(getByTestId('mock.editor.value').props.children).toBe('AX');

    rerender(
      React.createElement(MarkdownEditorIntegration, {
        value: '恢复后的正文',
        onChange,
      }),
    );
    expect(getByTestId('mock.editor.value').props.children).toBe(
      '恢复后的正文',
    );
  });
});
