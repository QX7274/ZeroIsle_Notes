/**
 * 无限画布内容模板选择弹窗（NA-CANVAS-09）。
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
    },
  }),
}));

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import CanvasTemplateModal from '../CanvasTemplateModal';

describe('CanvasTemplateModal', () => {
  const renderModal = (overrides = {}) => {
    const props = {
      visible: true,
      onClose: jest.fn(),
      onSelect: jest.fn(),
      ...overrides,
    };
    const utils = render(<CanvasTemplateModal {...props} />);
    return { ...utils, props };
  };

  test('列出全部模板并展示元素数量', () => {
    const { getByText, getByTestId } = renderModal();

    expect(getByText('会议纪要')).toBeTruthy();
    expect(getByText('康奈尔笔记')).toBeTruthy();
    expect(getByText('四象限')).toBeTruthy();
    expect(getByText('待办清单')).toBeTruthy();
    expect(getByTestId('action.canvasTemplate.meeting')).toBeTruthy();
  });

  test('选择模板后回传模板并关闭弹窗', () => {
    const { getByTestId, props } = renderModal();

    fireEvent.press(getByTestId('action.canvasTemplate.cornell'));

    expect(props.onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cornell', name: '康奈尔笔记' }),
    );
    expect(props.onClose).toHaveBeenCalled();
  });

  test('取消只关闭弹窗，不选择模板', () => {
    const { getByTestId, props } = renderModal();

    fireEvent.press(getByTestId('action.canvasTemplate.cancel'));

    expect(props.onClose).toHaveBeenCalled();
    expect(props.onSelect).not.toHaveBeenCalled();
  });
});
