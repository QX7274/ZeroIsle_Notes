/**
 * 弹窗键盘避让（NA-UX-15）。
 *
 * 分享、标签、分类、笔记样式等弹窗含输入框；直接放在居中的 overlay 里时，
 * iOS 键盘会盖住输入框或底部按钮。统一包一层 KeyboardAvoidingView：
 * - iOS 用 `padding`，键盘弹出时把内容顶上去；
 * - Android 交给 windowSoftInputMode/系统 resize，不叠加 behavior。
 */

import React from 'react';
import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';

const ModalKeyboardAvoider = ({
  children,
  style,
  behavior,
  testID,
  ...rest
}) => (
  <KeyboardAvoidingView
    style={[styles.container, style]}
    behavior={behavior || (Platform.OS === 'ios' ? 'padding' : undefined)}
    keyboardVerticalOffset={0}
    testID={testID}
    {...rest}
  >
    {children}
  </KeyboardAvoidingView>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});

export default ModalKeyboardAvoider;
