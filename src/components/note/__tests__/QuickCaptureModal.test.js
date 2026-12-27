const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        surface: '#F5F5F5',
        text: '#111111',
        textSecondary: '#666666',
        primary: '#2563EB',
        border: '#DDDDDD',
        error: '#DC2626',
      },
    },
  }),
}));

const QuickCaptureModal = require('../QuickCaptureModal').default;

const now = new Date(2026, 11, 27, 9, 5, 0);

const renderModal = (props = {}) => {
  const onClose = jest.fn();
  const onSubmit = jest.fn().mockResolvedValue(undefined);
  const utils = render(
    React.createElement(QuickCaptureModal, {
      visible: true,
      onClose,
      onSubmit,
      now,
      ...props,
    }),
  );
  return { ...utils, onClose, onSubmit };
};

describe('QuickCaptureModal', () => {
  test('显示目标日期与速记说明', () => {
    const { getByTestId } = renderModal();
    expect(getByTestId('text.quickCapture.target').props.children).toEqual(
      expect.arrayContaining(['将追加到今日笔记「', '」的「今日速记」小节']),
    );
    expect(getByTestId('modal.quickCapture')).toBeTruthy();
  });

  test('空内容提交给出错误且不调用 onSubmit', () => {
    const { getByTestId, onSubmit } = renderModal();
    fireEvent.press(getByTestId('action.quickCapture.save'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('保存调用 onSubmit、成功关闭并清空', async () => {
    const { getByTestId, onSubmit, onClose } = renderModal();
    fireEvent.changeText(getByTestId('input.quickCapture.text'), '  新想法  ');
    fireEvent.press(getByTestId('action.quickCapture.save'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('新想法'));
    expect(onClose).toHaveBeenCalled();
  });

  test('提交失败保留内容并显示错误', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new Error('写入失败'));
    const { getByTestId, getByText, onClose } = renderModal({ onSubmit });
    fireEvent.changeText(getByTestId('input.quickCapture.text'), '重要内容');
    fireEvent.press(getByTestId('action.quickCapture.save'));
    await waitFor(() => expect(getByText('写入失败')).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId('input.quickCapture.text').props.value).toBe('重要内容');
  });
});
