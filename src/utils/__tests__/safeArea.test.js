/**
 * NA-UX-21：横向安全区工具。
 *
 * 竖屏时 left/right inset 为 0，页面布局必须保持不变；横屏/分屏时整屏内容
 * 内缩，避免被侧边刘海或圆角遮挡。
 */
import React from 'react';
import { View } from 'react-native';
import { render } from '@testing-library/react-native';

let mockInsets = { left: 0, right: 0, top: 0, bottom: 0 };

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

import {
  horizontalSafeAreaStyle,
  withHorizontalSafeArea,
} from '../safeArea';

const flattenStyle = style => {
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return style || {};
};

describe('NA-UX-21 横向安全区', () => {
  beforeEach(() => {
    mockInsets = { left: 0, right: 0, top: 0, bottom: 0 };
  });

  test('竖屏/无侧边 inset 时保持 0，不改变既有布局', () => {
    expect(horizontalSafeAreaStyle(mockInsets)).toEqual({
      marginLeft: 0,
      marginRight: 0,
    });
    expect(horizontalSafeAreaStyle(undefined)).toEqual({
      marginLeft: 0,
      marginRight: 0,
    });
    expect(horizontalSafeAreaStyle({ left: -3, right: NaN })).toEqual({
      marginLeft: 0,
      marginRight: 0,
    });
  });

  test('横屏/分屏时整屏让出左右刘海', () => {
    mockInsets = { left: 47, right: 47, top: 0, bottom: 21 };
    const Screen = () => <View testID="stub.screen" />;
    const Wrapped = withHorizontalSafeArea(Screen);
    const { getByTestId } = render(<Wrapped />);

    const wrapper = flattenStyle(
      getByTestId('safeArea.horizontalWrapper').props.style,
    );
    expect(wrapper.marginLeft).toBe(47);
    expect(wrapper.marginRight).toBe(47);
    expect(getByTestId('stub.screen')).toBeTruthy();
  });

  test('包裹后的 displayName 保留可读名称', () => {
    const Screen = () => null;
    Screen.displayName = 'DemoScreen';
    expect(withHorizontalSafeArea(Screen).displayName).toBe(
      'withHorizontalSafeArea(DemoScreen)',
    );
  });
});
