/**
 * 查看器返回按钮（NA-UX-04）：44dp 最小触控目标与无障碍标签。
 */
const React = require('react');
const { fireEvent, render } = require('@testing-library/react-native');

const BackButton = require('../BackButton').default;

describe('viewer BackButton（NA-UX-04）', () => {
  test('提供 44dp 级触控区域、返回标签与点击回调', () => {
    const onPress = jest.fn();
    const { getByTestId } = render(
      React.createElement(BackButton, { onPress }),
    );
    const button = getByTestId('action.viewer.back');

    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('返回');
    expect(button.props.hitSlop).toEqual({
      top: 4,
      bottom: 4,
      left: 4,
      right: 4,
    });
    expect(
      button.props.style.some(
        item => item && item.minHeight === 44 && item.minWidth === 44,
      ),
    ).toBe(true);

    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('允许调用方覆盖 testID 与尺寸', () => {
    const { getByTestId } = render(
      React.createElement(BackButton, {
        onPress: jest.fn(),
        testID: 'action.card.back',
        size: 20,
      }),
    );

    expect(getByTestId('action.card.back')).toBeTruthy();
  });
});
