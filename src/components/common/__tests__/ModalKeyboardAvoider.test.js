/**
 * 弹窗键盘避让（NA-UX-15）：iOS 使用 padding，Android 交给系统 resize。
 */
const React = require('react');
const { render } = require('@testing-library/react-native');
const mockRN = require('react-native');
const ModalKeyboardAvoider = require('../ModalKeyboardAvoider').default;

describe('ModalKeyboardAvoider', () => {
  const originalOS = mockRN.Platform.OS;

  afterEach(() => {
    mockRN.Platform.OS = originalOS;
  });

  test('iOS 使用 padding，并渲染子内容', () => {
    mockRN.Platform.OS = 'ios';
    const { getByTestId, getByText } = render(
      <ModalKeyboardAvoider testID="overlay.test">
        <mockRN.Text>内容</mockRN.Text>
      </ModalKeyboardAvoider>,
    );

    const overlay = getByTestId('overlay.test');
    expect(overlay.type).toBe('KeyboardAvoidingView');
    expect(overlay.props.behavior).toBe('padding');
    expect(getByText('内容')).toBeTruthy();
  });

  test('Android 不叠加 behavior，允许调用方覆盖', () => {
    mockRN.Platform.OS = 'android';
    const { getByTestId, rerender } = render(
      <ModalKeyboardAvoider testID="overlay.test">
        <mockRN.Text>内容</mockRN.Text>
      </ModalKeyboardAvoider>,
    );
    expect(getByTestId('overlay.test').props.behavior).toBeUndefined();

    rerender(
      <ModalKeyboardAvoider testID="overlay.test" behavior="height">
        <mockRN.Text>内容</mockRN.Text>
      </ModalKeyboardAvoider>,
    );
    expect(getByTestId('overlay.test').props.behavior).toBe('height');
  });
});
