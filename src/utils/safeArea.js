/**
 * 横向安全区工具（NA-UX-21）。
 *
 * iOS 横屏/分屏时刘海位于左右侧，仅处理 `insets.top` 的自绘头部仍可能被挖孔
 * 或圆角遮挡。这里统一用 margin 叠加到页面根节点：竖屏 inset 为 0 时不改变
 * 原有布局，横屏时整页内容整体内缩，不依赖各页面各自的 padding 基数。
 */
import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const toInset = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

export const horizontalSafeAreaStyle = insets => ({
  marginLeft: toInset(insets?.left),
  marginRight: toInset(insets?.right),
});

export const withHorizontalSafeArea = Component => {
  const WrappedScreen = props => {
    const insets = useSafeAreaInsets();
    return (
      <View
        testID="safeArea.horizontalWrapper"
        style={[styles.container, horizontalSafeAreaStyle(insets)]}
      >
        <Component {...props} />
      </View>
    );
  };
  WrappedScreen.displayName = `withHorizontalSafeArea(${
    Component.displayName || Component.name || 'Screen'
  })`;
  return WrappedScreen;
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});

export default withHorizontalSafeArea;
