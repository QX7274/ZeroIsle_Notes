/**
 * 统一返回按钮（UX-04）：40×40 + hitSlop 8，带无障碍标签与按钮角色。
 */
const React = require('react');
const { fireEvent, render } = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: { colors: { primary: '#2563EB' } },
  }),
}));

const ScreenHeaderBackButton = require('../ScreenHeaderBackButton').default;

describe('ScreenHeaderBackButton（UX-04）', () => {
  test('提供 44dp 级触控区域、返回标签与点击回调', () => {
    const onPress = jest.fn();
    const { getByTestId } = render(
      React.createElement(ScreenHeaderBackButton, { onPress }),
    );
    const button = getByTestId('action.header.back');

    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('返回');
    expect(button.props.hitSlop).toBe(8);
    const resolvedStyle =
      typeof button.props.style === 'function'
        ? button.props.style({ pressed: false })
        : button.props.style;
    expect(
      resolvedStyle.some(item => item && item.width === 40),
    ).toBe(true);

    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('允许调用方覆盖 testID', () => {
    const { getByTestId } = render(
      React.createElement(ScreenHeaderBackButton, {
        onPress: jest.fn(),
        testID: 'action.custom.back',
      }),
    );

    expect(getByTestId('action.custom.back')).toBeTruthy();
  });
});
