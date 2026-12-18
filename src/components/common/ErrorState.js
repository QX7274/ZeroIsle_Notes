/**
 * 错误状态组件
 * 用于显示加载失败时的错误信息
 *
 * 配色接主题 token：暗色/自定义主题下标题、说明、图标与重试按钮跟随
 * ThemeContext 的 colors 重算，不再被模块加载时捕获的浅色常量锁死。
 */
import React, { useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Text } from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { SPACING } from '../../utils/constants/dimensions';
import { COLORS } from '../../utils/constants/colors';
import { useTheme } from '../../context/ThemeContext';

const ErrorState = ({
  icon = 'alert-circle',
  title = '出错了',
  message,
  buttonTitle = '重试',
  onRetry,
  style,
  testID,
  retryTestID,
  accessibilityLiveRegion = 'polite',
}) => {
  const { colors: themeColors } = useTheme();

  const palette = useMemo(
    () => ({
      error: themeColors?.error || COLORS.ERROR,
      title: themeColors?.text || COLORS.TEXT_PRIMARY,
      message: themeColors?.textSecondary || COLORS.TEXT_SECONDARY,
      primary: themeColors?.primary || '#1D4ED8',
      primaryBorder: themeColors?.primary || '#2563EB',
      onPrimary: '#FFFFFF',
    }),
    [themeColors],
  );

  return (
    <View
      style={[styles.container, style]}
      testID={testID}
      accessibilityLiveRegion={accessibilityLiveRegion}
    >
      <Icon
        name={icon}
        size={64}
        color={palette.error}
        style={styles.icon}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />

      <Text
        style={[styles.title, { color: palette.title }]}
        accessibilityRole="header"
      >
        {title}
      </Text>

      {message ? (
        <Text style={[styles.message, { color: palette.message }]}>
          {message}
        </Text>
      ) : null}

      {onRetry ? (
        <TouchableOpacity
          style={[
            styles.button,
            {
              backgroundColor: palette.primary,
              borderColor: palette.primaryBorder,
              shadowColor: palette.primary,
            },
          ]}
          onPress={onRetry}
          testID={retryTestID}
          accessibilityRole="button"
          accessibilityLabel={buttonTitle}
        >
          <Text style={[styles.buttonText, { color: palette.onPrimary }]}>
            {buttonTitle}
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.XLARGE,
    backgroundColor: 'transparent',
  },
  icon: {
    marginBottom: SPACING.MEDIUM,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: SPACING.SMALL,
    textAlign: 'center',
  },
  message: {
    fontSize: 16,
    textAlign: 'center',
    marginBottom: SPACING.LARGE,
    lineHeight: 22,
  },
  button: {
    paddingHorizontal: SPACING.LARGE,
    paddingVertical: SPACING.MEDIUM,
    borderRadius: 16,
    borderWidth: 1,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 2,
  },
  buttonText: {
    fontWeight: '600',
    fontSize: 16,
  },
});

export default ErrorState;
