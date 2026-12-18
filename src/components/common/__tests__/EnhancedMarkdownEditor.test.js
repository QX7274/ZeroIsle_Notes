/**
 * 多行 Markdown 编辑器（NA-EDIT-12 / NA-EDIT-10）。
 *
 * NoteEditor 已切到 EnhancedMarkdownEditor：单个 multiline TextInput +
 * MarkdownToolbar。本文件锁定：
 * 1. 正文输入是真正的多行输入（multiline=true），换行不会被吃掉；
 * 2. 工具栏存在，插入语法时按选区包裹且回抛 onChange；
 * 3. readOnly 时不渲染工具栏。
 */
const React = require('react');
const { Alert, Linking } = require('react-native');
const { render, fireEvent, act } = require('@testing-library/react-native');

let mockPreviewProps = null;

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
    stats: {},
  }),
}));

jest.mock('../AdvancedMarkdownPreview', () => props => {
  mockPreviewProps = props;
  return null;
});

jest.mock('../MarkdownToolbar', () => {
  const R = require('react');
  const { Text, TouchableOpacity } = require('react-native');
  return ({onInsert}) =>
    R.createElement(
      TouchableOpacity,
      {testID: 'mock.toolbar.bold', onPress: () => onInsert('**', '**')},
      R.createElement(Text, null, 'B'),
    );
});

const EnhancedMarkdownEditor = require('../EnhancedMarkdownEditor').default;

describe('EnhancedMarkdownEditor 多行输入与工具栏', () => {
  test('正文输入是真正的多行 TextInput', () => {
    const {getByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {value: '第一行\n第二行'}),
    );

    const input = getByTestId('input.markdownEditor.content');
    expect(input.props.multiline).toBe(true);
    expect(input.props.value).toBe('第一行\n第二行');
  });

  test('输入换行会原样上抛 onChange', () => {
    const onChange = jest.fn();
    const {getByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {value: 'A', onChange}),
    );

    fireEvent.changeText(getByTestId('input.markdownEditor.content'), 'A\nB');
    expect(onChange).toHaveBeenCalledWith('A\nB');
  });

  test('选区变化把偏移与当前正文上报给协作层', () => {
    const onSelectionChange = jest.fn();
    const {getByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: 'abc\ndef',
        onSelectionChange,
      }),
    );

    fireEvent(getByTestId('input.markdownEditor.content'), 'selectionChange', {
      nativeEvent: {selection: {start: 2, end: 5}},
    });

    expect(onSelectionChange).toHaveBeenCalledWith(
      {start: 2, end: 5},
      'abc\ndef',
    );
  });

  test('工具栏插入语法时按当前选区包裹文本', () => {
    const onChange = jest.fn();
    // 编辑器要求父级把新值回传（MarkdownEditorIntegration 正是这样用的），
    // 这里用受控壳模拟真实调用方。
    const ControlledEditor = () => {
      const [value, setValue] = React.useState('abcd');
      const handleChange = text => {
        onChange(text);
        setValue(text);
      };
      return React.createElement(EnhancedMarkdownEditor, {value, onChange: handleChange});
    };

    const {getByTestId} = render(React.createElement(ControlledEditor));

    const input = getByTestId('input.markdownEditor.content');
    fireEvent(input, 'selectionChange', {
      nativeEvent: {selection: {start: 1, end: 3}},
    });

    fireEvent.press(getByTestId('mock.toolbar.bold'));

    expect(onChange).toHaveBeenCalledWith('a**bc**d');
    expect(getByTestId('input.markdownEditor.content').props.value).toBe('a**bc**d');
  });

  test('空内容显示调用方占位，只读时输入不可编辑', () => {
    const editable = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: '',
        placeholder: '写点什么…',
      }),
    );
    expect(editable.getByTestId('input.markdownEditor.content').props.placeholder).toBe(
      '写点什么…',
    );
    editable.unmount();

    const readOnly = render(
      React.createElement(EnhancedMarkdownEditor, {value: 'A', readOnly: true}),
    );
    expect(readOnly.getByTestId('input.markdownEditor.content').props.editable).toBe(
      false,
    );
  });

  test('工具栏包在稳定锚点内；只读时不渲染', () => {
    const editable = render(
      React.createElement(EnhancedMarkdownEditor, {value: 'A'}),
    );
    expect(editable.getByTestId('toolbar.markdownEditor.format')).toBeTruthy();
    editable.unmount();

    const readOnly = render(
      React.createElement(EnhancedMarkdownEditor, {value: 'A', readOnly: true}),
    );
    expect(readOnly.queryByTestId('toolbar.markdownEditor.format')).toBeNull();
  });

  test('底部状态栏显示字符/行/字数与阅读时长（NA-EDIT-16）', () => {
    const {getByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: '今天写笔记\nhello world',
      }),
    );

    const statsText = getByTestId('state.markdownEditor.stats.text').props.children;
    const flat = Array.isArray(statsText) ? statsText.join('') : String(statsText);
    // 中文字符 5 + 拉丁词 2
    expect(flat).toContain('字符');
    expect(flat).toContain('2 行');
    expect(flat).toContain('7 字');
    expect(flat).toContain('约 1 分钟');
  });

  test('只读时不渲染状态栏', () => {
    const {queryByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {value: 'A', readOnly: true}),
    );
    expect(queryByTestId('state.markdownEditor.stats')).toBeNull();
  });

  test('块引用只在空行输入 (( 时触发，正文末尾 (( 不弹搜索（NA-EDIT-14）', () => {
    const onOpenBlockReferenceSearch = jest.fn();
    const {getByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: '',
        onOpenBlockReferenceSearch,
      }),
    );

    const input = getByTestId('input.markdownEditor.content');
    fireEvent.changeText(input, '这是一行正文((');
    expect(onOpenBlockReferenceSearch).not.toHaveBeenCalled();

    fireEvent.changeText(input, '第一行\n((');
    expect(onOpenBlockReferenceSearch).toHaveBeenCalledTimes(1);
  });

  test('传入远端光标时在正文内渲染协作光标层（NA-EXT-10）', () => {
    const {getByTestId, getByText} = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: 'abcdef',
        remoteCollaborators: {u2: {username: 'bob', color: '#123456'}},
        remoteCursors: {u2: {position: 2}},
        remoteSelections: {},
      }),
    );

    expect(
      getByTestId('layer.markdownEditor.remoteCursor', {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    expect(getByText('c', {includeHiddenElements: true})).toBeTruthy();
  });

  test('没有远端光标时不渲染协作覆盖层', () => {
    const {queryByTestId} = render(
      React.createElement(EnhancedMarkdownEditor, {
        value: 'abcdef',
        remoteCollaborators: {me: {username: 'alice'}},
        remoteCursors: {me: {position: 1}},
        remoteSelections: {},
        selfName: 'alice',
      }),
    );

    expect(
      queryByTestId('layer.markdownEditor.remoteCursor', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  });

  test('回车自动续写列表、任务与引用，空项回车退出列表', () => {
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

    const cases = [
      {initial: '- 第一项', typed: '- 第一项\n', expected: '- 第一项\n- '},
      {initial: '- [ ] 写周报', typed: '- [ ] 写周报\n', expected: '- [ ] 写周报\n- [ ] '},
      {initial: '> 引用', typed: '> 引用\n', expected: '> 引用\n> '},
      {initial: '1. 第一项', typed: '1. 第一项\n', expected: '1. 第一项\n2. '},
      {initial: '- ', typed: '- \n', expected: ''},
    ];
    cases.forEach(({initial, typed, expected}) => {
      const screen = render(React.createElement(ControlledEditor, {initial}));
      fireEvent.changeText(
        screen.getByTestId('input.markdownEditor.content'),
        typed,
      );
      expect(onChange).toHaveBeenLastCalledWith(expected);
      expect(screen.getByTestId('input.markdownEditor.content').props.value).toBe(
        expected,
      );
      screen.unmount();
    });
  });

  test('预览勾选任务会回写正文并触发保存', () => {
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
    const {getByTestId} = render(
      React.createElement(ControlledEditor, {
        initial: '- [ ] 写周报\n- [x] 发邮件',
      }),
    );

    expect(mockPreviewProps).not.toBeNull();
    act(() => {
      mockPreviewProps.onTaskToggle('task-2', false);
    });
    expect(onChange).toHaveBeenCalledWith('- [ ] 写周报\n- [ ] 发邮件');
    expect(getByTestId('input.markdownEditor.content').props.value).toBe(
      '- [ ] 写周报\n- [ ] 发邮件',
    );
  });

  test('预览链接只允许安全协议，失败给出中文提示', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(React.createElement(EnhancedMarkdownEditor, {value: '[a](https://example.com)'}));

    await act(async () => {
      mockPreviewProps.onLinkPress('https://example.com/a');
    });
    expect(openSpy).toHaveBeenCalledWith('https://example.com/a');

    act(() => {
      mockPreviewProps.onLinkPress(['java', 'script:alert(1)'].join(''));
    });
    expect(alertSpy).toHaveBeenCalledWith(
      '无法打开链接',
      '仅支持打开 http、https 或 mailto 链接。',
    );
    expect(openSpy).toHaveBeenCalledTimes(1);

    openSpy.mockRejectedValueOnce(new Error('no handler'));
    await act(async () => {
      mockPreviewProps.onLinkPress('mailto:a@example.com');
    });
    expect(alertSpy).toHaveBeenCalledWith(
      '无法打开链接',
      '系统无法处理该链接，请检查地址是否正确。',
    );
    openSpy.mockRestore();
    alertSpy.mockRestore();
  });
});
