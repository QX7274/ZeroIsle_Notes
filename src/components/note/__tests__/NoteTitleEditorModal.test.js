/**
 * 笔记标题重命名弹窗（NA-PAGED-07 / NA-CANVAS-05）行为测试。
 */
jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      background: '#FFFFFF',
      surface: '#FFFFFF',
      text: '#111111',
      textSecondary: '#666666',
      border: '#DDDDDD',
      primary: '#2563EB',
      onPrimary: '#FFFFFF',
    },
  }),
}));

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import NoteTitleEditorModal from '../NoteTitleEditorModal';

describe('NoteTitleEditorModal', () => {
  const renderModal = (overrides = {}) => {
    const props = {
      visible: true,
      initialTitle: '旧标题',
      onClose: jest.fn(),
      onSubmit: jest.fn(),
      testID: 'noteTitleEditor',
      ...overrides,
    };
    const utils = render(<NoteTitleEditorModal {...props} />);
    return { ...utils, props };
  };

  test('打开时带出当前标题，保存时提交 trim 后的标题', () => {
    const { getByTestId, props } = renderModal();

    expect(getByTestId('input.noteTitleEditor').props.value).toBe('旧标题');

    fireEvent.changeText(getByTestId('input.noteTitleEditor'), '  新标题  ');
    fireEvent.press(getByTestId('action.noteTitleEditor.save'));

    expect(props.onSubmit).toHaveBeenCalledWith('新标题');
  });

  test('空白标题不可提交', () => {
    const { getByTestId, props } = renderModal();

    fireEvent.changeText(getByTestId('input.noteTitleEditor'), '   ');
    fireEvent.press(getByTestId('action.noteTitleEditor.save'));

    expect(props.onSubmit).not.toHaveBeenCalled();
    expect(
      getByTestId('action.noteTitleEditor.save').props.accessibilityState,
    ).toEqual({ disabled: true });
  });

  test('取消不会提交标题', () => {
    const { getByTestId, props } = renderModal();

    fireEvent.changeText(getByTestId('input.noteTitleEditor'), '不会保存');
    fireEvent.press(getByTestId('action.noteTitleEditor.cancel'));

    expect(props.onClose).toHaveBeenCalled();
    expect(props.onSubmit).not.toHaveBeenCalled();
  });

  test('输入框回车等同保存', () => {
    const { getByTestId, props } = renderModal();

    fireEvent.changeText(getByTestId('input.noteTitleEditor'), '回车标题');
    fireEvent(getByTestId('input.noteTitleEditor'), 'submitEditing');

    expect(props.onSubmit).toHaveBeenCalledWith('回车标题');
  });
});
