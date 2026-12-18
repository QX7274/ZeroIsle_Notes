/**
 * 预览任务列表与消息桥回归：
 * - 支持 - / * / + 与 [x]/[X] 任务行，并生成可交互 checkbox；
 * - 链接点击把 markdown 原始 href 回传（getAttribute）而不是 WebView 解析后的绝对地址；
 * - WebView 消息桥能回调 onTaskToggle / onLinkPress。
 */
const React = require('react');
const { render, act } = require('@testing-library/react-native');

let mockWebViewProps = null;

jest.mock('react-native-webview', () => {
  const ReactLocal = require('react');
  return {
    WebView: props => {
      mockWebViewProps = props;
      return ReactLocal.createElement('View', {testID: 'mock.webview'});
    },
    default: props => {
      mockWebViewProps = props;
      return ReactLocal.createElement('View', {testID: 'mock.webview'});
    },
  };
});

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
    },
  }),
}));

const AdvancedMarkdownPreview = require('../AdvancedMarkdownPreview').default;

describe('AdvancedMarkdownPreview 任务列表与消息桥', () => {
  beforeEach(() => {
    mockWebViewProps = null;
  });

  test('支持 - / * / + 与大小写 X 的任务项', () => {
    const { getByTestId } = render(
      React.createElement(AdvancedMarkdownPreview, {
        content: '- [ ] 待办一\n* [x] 待办二\n+ [X] 待办三',
        enableMath: false,
        enableSyntaxHighlighting: false,
      }),
    );
    expect(getByTestId('mock.webview')).toBeTruthy();
    const html = mockWebViewProps.source.html;
    expect(html).toContain('id="task-1"');
    expect(html).toContain('id="task-2"');
    expect(html).toContain('id="task-3"');
    expect(html).toContain('待办一');
    expect(html).toContain('待办二');
    expect(html).toContain('待办三');
    const checkedCount = (html.match(/type="checkbox" checked/g) || []).length;
    expect(checkedCount).toBe(2);
    expect(html).toContain("this.getAttribute('href')");
  });

  test('WebView 消息桥回调任务勾选与链接点击', () => {
    const onTaskToggle = jest.fn();
    const onLinkPress = jest.fn();
    render(
      React.createElement(AdvancedMarkdownPreview, {
        content: '- [ ] 待办',
        onTaskToggle,
        onLinkPress,
        enableMath: false,
        enableSyntaxHighlighting: false,
      }),
    );
    act(() => {
      mockWebViewProps.onMessage({
        nativeEvent: {
          data: JSON.stringify({type: 'taskToggle', taskId: 'task-1', checked: true}),
        },
      });
    });
    expect(onTaskToggle).toHaveBeenCalledWith('task-1', true);

    act(() => {
      mockWebViewProps.onMessage({
        nativeEvent: {
          data: JSON.stringify({type: 'linkPress', url: 'https://example.com'}),
        },
      });
    });
    expect(onLinkPress).toHaveBeenCalledWith('https://example.com');
  });
});
