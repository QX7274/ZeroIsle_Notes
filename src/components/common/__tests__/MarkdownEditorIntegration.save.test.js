/**
 * 编辑器保存语义（NA-EDIT-21）。
 *
 * 历史缺陷：保存按钮只调用父级 onSave，不等待结果就清掉「未保存」标记；
 * 父级写库失败时界面仍显示已保存。本文件锁定：
 * 1. onSave 成功（resolve 非 false）后才清脏；
 * 2. onSave 返回 false / reject 时保留脏标记，允许重试；
 * 3. 保存进行中重复点击不会重复发请求。
 */
const React = require('react');
const { render, fireEvent, act } = require('@testing-library/react-native');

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

const UNSAVED_TEXT = '未保存';

const mountDirtyEditor = async onSave => {
  const utils = render(
    React.createElement(MarkdownEditorIntegration, {
      value: 'A',
      onChange: jest.fn(),
      onSave,
    }),
  );
  fireEvent.press(utils.getByTestId('mock.editor.type'));
  expect(utils.getByTestId('action.markdownEditor.save').props.disabled).toBe(false);
  expect(utils.queryByText(UNSAVED_TEXT)).toBeTruthy();
  return utils;
};

describe('MarkdownEditorIntegration 保存结果等待', () => {
  test('onSave 成功后才移除未保存标记', async () => {
    let resolveSave;
    const onSave = jest.fn(
      () =>
        new Promise(resolve => {
          resolveSave = resolve;
        }),
    );
    const utils = await mountDirtyEditor(onSave);

    await act(async () => {
      fireEvent.press(utils.getByTestId('action.markdownEditor.save'));
    });

    expect(onSave).toHaveBeenCalledWith('AX');
    // 父级尚未完成写库：脏标记必须保留
    expect(utils.queryByText(UNSAVED_TEXT)).toBeTruthy();

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });

    expect(utils.queryByText(UNSAVED_TEXT)).toBeNull();
  });

  test('onSave 返回 false 时保留未保存标记', async () => {
    const onSave = jest.fn(async () => false);
    const utils = await mountDirtyEditor(onSave);

    await act(async () => {
      fireEvent.press(utils.getByTestId('action.markdownEditor.save'));
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(utils.queryByText(UNSAVED_TEXT)).toBeTruthy();
    expect(utils.getByTestId('action.markdownEditor.save').props.disabled).toBe(false);
  });

  test('onSave 抛错时保留未保存标记，可再次保存', async () => {
    const onSave = jest.fn(async () => {
      throw new Error('写库失败');
    });
    const utils = await mountDirtyEditor(onSave);

    await act(async () => {
      fireEvent.press(utils.getByTestId('action.markdownEditor.save'));
    });

    expect(utils.queryByText(UNSAVED_TEXT)).toBeTruthy();

    onSave.mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.press(utils.getByTestId('action.markdownEditor.save'));
    });

    expect(onSave).toHaveBeenCalledTimes(2);
    expect(utils.queryByText(UNSAVED_TEXT)).toBeNull();
  });

  test('保存进行中重复点击不会重复调用 onSave', async () => {
    let resolveSave;
    const onSave = jest.fn(
      () =>
        new Promise(resolve => {
          resolveSave = resolve;
        }),
    );
    const utils = await mountDirtyEditor(onSave);

    await act(async () => {
      fireEvent.press(utils.getByTestId('action.markdownEditor.save'));
    });
    // 第一次请求尚未完成，再点一次
    fireEvent.press(utils.getByTestId('action.markdownEditor.save'));

    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave(true);
      await Promise.resolve();
    });
  });
});
