/**
 * NA-UX-06：ViewerLayout 用 safe-area-context 适配刘海/横屏/平板。
 *
 * 旧实现把 paddingTop 硬编码为 44（iOS）/24（Android）。这里用可变的
 * safe-area mock 验证：有真实 inset 时优先使用；inset 为 0（测试/无 Provider）
 * 时回落旧值，保证历史布局不回归。
 */
import React from 'react';
import { render } from '@testing-library/react-native';

let mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('../../common/AllInOneToolbar', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../FileHistoryNavigation', () => ({
  __esModule: true,
  default: () => null,
}));

import ViewerLayout from '../ViewerLayout';

const flattenStyle = style => {
  if (!style) {
    return {};
  }
  if (Array.isArray(style)) {
    return style.reduce(
      (acc, item) => Object.assign(acc, flattenStyle(item)),
      {},
    );
  }
  return style;
};

const baseProps = {
  colors: { background: '#FFFFFF', surface: '#FFFFFF', text: '#111111' },
  children: null,
};

describe('ViewerLayout 安全区', () => {
  beforeEach(() => {
    mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };
  });

  test('刘海屏：工具栏顶部让出状态栏高度，内容底部让出 Home Indicator', () => {
    const { getByTestId } = render(
      React.createElement(ViewerLayout, { ...baseProps, title: 'PDF' }),
    );

    const toolbar = flattenStyle(getByTestId('viewerLayout.toolbar').props.style);
    expect(toolbar.paddingTop).toBe(59);
    expect(toolbar.height).toBe(56);

    const content = flattenStyle(getByTestId('viewerLayout.content').props.style);
    expect(content.paddingBottom).toBe(34);
  });

  test('inset 为 0 时回落旧值（iOS 44 / 无底部留白）', () => {
    mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
    const { getByTestId } = render(
      React.createElement(ViewerLayout, { ...baseProps, title: 'PDF' }),
    );

    expect(
      flattenStyle(getByTestId('viewerLayout.toolbar').props.style).paddingTop,
    ).toBe(44);
    expect(
      flattenStyle(getByTestId('viewerLayout.content').props.style)
        .paddingBottom,
    ).toBeUndefined();
  });

  test('横屏/分屏：整页左右让出侧边刘海 inset', () => {
    mockInsets = { top: 0, bottom: 0, left: 47, right: 47 };
    const { getByTestId } = render(
      React.createElement(ViewerLayout, { ...baseProps, title: 'PDF' }),
    );

    const container = flattenStyle(
      getByTestId('viewerLayout.container').props.style,
    );
    expect(container.paddingLeft).toBe(47);
    expect(container.paddingRight).toBe(47);
  });
});
