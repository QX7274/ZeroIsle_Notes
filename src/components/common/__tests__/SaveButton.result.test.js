/**
 * SaveButton 结果契约（NA-CARD-02）。
 *
 * 回归：调用方返回 {success:false}（而不是抛错）时，旧实现仍提示「已保存」。
 * 现在必须走失败分支：不弹成功 Toast，并展示错误 Alert。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');
const { Alert, TouchableOpacity } = require('react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2563EB',
      disabled: '#9CA3AF',
    },
  }),
}));

jest.mock('../ToastHelper', () => ({
  showToast: {
    success: jest.fn(),
  },
}));

const { showToast } = require('../ToastHelper');
const SaveButton = require('../SaveButton').default;

const pressSave = utils => {
  const button = utils.UNSAFE_getByType(TouchableOpacity);
  fireEvent.press(button);
};

describe('SaveButton 保存结果', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  test('onSave 返回 {success:false} 时不提示成功，并按错误处理', async () => {
    const onSave = jest.fn(async () => ({
      success: false,
      error: '缺少笔记 ID，无法保存',
    }));
    const utils = render(React.createElement(SaveButton, { onSave }));

    pressSave(utils);

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        '保存失败',
        '缺少笔记 ID，无法保存',
        [{ text: '确定' }],
      );
    });
    expect(showToast.success).not.toHaveBeenCalled();
  });

  test('onSave 返回 {success:true} 时提示保存成功', async () => {
    const onSave = jest.fn(async () => ({ success: true }));
    const utils = render(React.createElement(SaveButton, { onSave }));

    pressSave(utils);

    await waitFor(() => {
      expect(showToast.success).toHaveBeenCalled();
    });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('保存按钮提供 44dp 触控目标、无障碍标签与禁用/忙碌态（UX-03）', () => {
    const onSave = jest.fn();
    const utils = render(
      React.createElement(SaveButton, { onSave, disabled: true, loading: true }),
    );
    const button = utils.getByTestId('action.saveButton');

    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('保存');
    expect(button.props.accessibilityState).toEqual({
      disabled: true,
      busy: true,
    });
    expect(button.props.hitSlop).toEqual({
      top: 4,
      bottom: 4,
      left: 4,
      right: 4,
    });
    expect(
      button.props.style.some(item => item && item.minHeight === 44),
    ).toBe(true);
  });

  test('onSave 抛错时展示错误且不提示成功', async () => {
    const onSave = jest.fn(async () => {
      throw new Error('磁盘已满');
    });
    const utils = render(React.createElement(SaveButton, { onSave }));

    pressSave(utils);

    await waitFor(() => {
      expect(Alert.alert).toHaveBeenCalledWith(
        '保存失败',
        '磁盘已满',
        [{ text: '确定' }],
      );
    });
    expect(showToast.success).not.toHaveBeenCalled();
  });
});
