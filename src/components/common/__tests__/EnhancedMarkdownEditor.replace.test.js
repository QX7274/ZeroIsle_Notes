/**
 * 回归：编辑器工具栏查找替换必须替换整篇正文，而不是把整篇内容按选区插入。
 * 旧实现把 onInsert('', fullContent) 交给编辑器，编辑器又按「选区包裹」语义插入，
 * 导致查找替换后正文被重复拼接。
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
      },
      dimensions: {},
    },
  }),
}));

jest.mock('../../../hooks/useMarkdownPreview', () => ({
  __esModule: true,
  default: () => ({
    previewContent: '',
    isUpdating: false,
    validation: {isValid: true, errors: [], warnings: []},
  }),
}));

jest.mock('../AdvancedMarkdownPreview', () => () => null);

const EnhancedMarkdownEditor = require('../EnhancedMarkdownEditor').default;

describe('EnhancedMarkdownEditor 查找替换接线', () => {
  test('全部替换与替换当前只改正文，不重复插入内容', () => {
    const onChange = jest.fn();
    const ControlledEditor = ({initial}) => {
      const [value, setValue] = React.useState(initial);
      return React.createElement(EnhancedMarkdownEditor, {
        value,
        onChange: text => {
          onChange(text);
          setValue(text);
        },
      });
    };
    const { getByTestId } = render(
      React.createElement(ControlledEditor, { initial: '猫和猫' }),
    );

    fireEvent.press(getByTestId('action.markdownToolbar.find'));
    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), '猫');
    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), '狗');
    fireEvent.press(getByTestId('action.markdownToolbar.replace'));

    expect(onChange).toHaveBeenLastCalledWith('狗和猫');
    expect(getByTestId('input.markdownEditor.content').props.value).toBe('狗和猫');

    fireEvent.press(getByTestId('action.markdownToolbar.replaceAll'));
    expect(onChange).toHaveBeenLastCalledWith('狗和狗');
    expect(getByTestId('input.markdownEditor.content').props.value).toBe('狗和狗');
  });

  test('选中多行插入列表只替换选区，不保留重复原文', () => {
    const ControlledEditor = ({initial}) => {
      const [value, setValue] = React.useState(initial);
      return React.createElement(EnhancedMarkdownEditor, {
        value,
        onChange: setValue,
      });
    };
    const { getByTestId, getByLabelText } = render(
      React.createElement(ControlledEditor, { initial: '第一项\n第二项' }),
    );
    const input = getByTestId('input.markdownEditor.content');
    fireEvent(input, 'selectionChange', {
      nativeEvent: { selection: { start: 0, end: 7 } },
    });
    fireEvent.press(getByLabelText('无序列表'));

    expect(input.props.value).toBe('- 第一项\n- 第二项');
  });

  test('选中文本插入链接会替换选区', () => {
    const ControlledEditor = ({initial}) => {
      const [value, setValue] = React.useState(initial);
      return React.createElement(EnhancedMarkdownEditor, {
        value,
        onChange: setValue,
      });
    };
    const { getByTestId, getByLabelText, getByPlaceholderText } =
      render(React.createElement(ControlledEditor, { initial: '看示例文本' }));
    const input = getByTestId('input.markdownEditor.content');
    fireEvent(input, 'selectionChange', {
      nativeEvent: { selection: { start: 1, end: 3 } },
    });
    fireEvent.press(getByLabelText('链接'));
    expect(getByPlaceholderText('链接文本').props.value).toBe('示例');
    fireEvent.changeText(
      getByPlaceholderText('链接地址 (https://...)'),
      'https://example.com',
    );
    fireEvent.press(getByTestId('action.markdownToolbar.linkConfirm'));

    expect(input.props.value).toBe('看[示例](https://example.com)文本');
  });
});
