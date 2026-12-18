/**
 * 工具栏查找/替换（NA-EDIT-17）。
 *
 * 覆盖：
 * - 打开查找条后输入关键词显示命中计数；
 * - 「下一个」把选区移到第 2 个命中并回绕；
 * - 替换当前命中只改该处，「全部」替换所有命中（不区分大小写）；
 * - 关闭查找条清空关键词与替换词。
 */
const React = require('react');
const {render, fireEvent} = require('@testing-library/react-native');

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

const MarkdownToolbar = require('../MarkdownToolbar').default;

const setup = (content = '猫和猫', extra = {}) => {
  const onInsert = jest.fn();
  const onRequestSelection = jest.fn();
  const utils = render(
    React.createElement(MarkdownToolbar, {
      onInsert,
      content,
      selection: {start: 0, end: 0, onRequestSelection},
      ...extra,
    }),
  );
  fireEvent.press(utils.getByTestId('action.markdownToolbar.find'));
  return {...utils, onInsert, onRequestSelection};
};

describe('MarkdownToolbar 查找与替换', () => {
  test('输入关键词后显示命中计数', () => {
    const {getByTestId} = setup('猫和猫和猫');

    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), '猫');

    expect(getByTestId('text.markdownToolbar.findCount').props.children).toBe('1/3');
  });

  test('「下一个」移动选区并在尾部回绕', () => {
    const {getByTestId, onRequestSelection} = setup('猫和猫');

    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), '猫');
    fireEvent.press(getByTestId('action.markdownToolbar.findNext'));
    expect(onRequestSelection).toHaveBeenLastCalledWith({start: 2, end: 3});

    fireEvent.press(getByTestId('action.markdownToolbar.findNext'));
    // 回绕到第一个命中
    expect(onRequestSelection).toHaveBeenLastCalledWith({start: 0, end: 1});
  });

  test('替换当前命中只改该处', () => {
    const {getByTestId, onInsert} = setup('猫和猫');

    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), '猫');
    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), '狗');
    fireEvent.press(getByTestId('action.markdownToolbar.replace'));

    expect(onInsert).toHaveBeenCalledWith('', '狗和猫');
  });

  test('替换全部命中且不区分大小写', () => {
    const {getByTestId, onInsert} = setup('Cat cat CAT');

    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), 'cat');
    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), 'dog');
    fireEvent.press(getByTestId('action.markdownToolbar.replaceAll'));

    expect(onInsert).toHaveBeenCalledWith('', 'dog dog dog');
  });

  test('关闭查找条后清空关键词与替换词', () => {
    const {getByTestId, queryByTestId} = setup('猫');

    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), '猫');
    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), '狗');
    fireEvent.press(getByTestId('action.markdownToolbar.findClose'));

    expect(queryByTestId('bar.markdownToolbar.find')).toBeNull();
    fireEvent.press(getByTestId('action.markdownToolbar.find'));
    expect(getByTestId('input.markdownToolbar.find').props.value).toBe('');
    expect(getByTestId('input.markdownToolbar.replace').props.value).toBe('');
  });

  test('空关键词不替换', () => {
    const {getByTestId, onInsert} = setup('猫和猫');

    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), '狗');
    fireEvent.press(getByTestId('action.markdownToolbar.replace'));
    fireEvent.press(getByTestId('action.markdownToolbar.replaceAll'));

    expect(onInsert).not.toHaveBeenCalled();
  });

  test('提供 onReplaceContent 时整篇替换且 $& 不被展开', () => {
    const onInsert = jest.fn();
    const onReplaceContent = jest.fn();
    const {getByTestId} = render(
      React.createElement(MarkdownToolbar, {
        onInsert,
        onReplaceContent,
        content: 'Cat cat',
        selection: {start: 0, end: 0, onRequestSelection: jest.fn()},
      }),
    );
    fireEvent.press(getByTestId('action.markdownToolbar.find'));
    fireEvent.changeText(getByTestId('input.markdownToolbar.find'), 'cat');
    fireEvent.changeText(getByTestId('input.markdownToolbar.replace'), '$&hi');

    fireEvent.press(getByTestId('action.markdownToolbar.replace'));
    expect(onReplaceContent).toHaveBeenLastCalledWith('$&hi cat');

    fireEvent.press(getByTestId('action.markdownToolbar.replaceAll'));
    expect(onReplaceContent).toHaveBeenLastCalledWith('$&hi $&hi');
    expect(onInsert).not.toHaveBeenCalled();
  });
});
