/**
 * 空状态组件
 * 用于显示列表为空时的提示信息
 *
 * 配色接主题 token：暗色/自定义主题切换后图标、标题、说明与按钮会跟随
 * ThemeContext 的 colors 重算，不再被模块加载时捕获的浅色常量锁死。
 */
import React, { useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Text } from 'react-native-paper';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { SPACING } from '../../utils/constants/dimensions';
import { COLORS } from '../../utils/constants/colors';
import { useTheme } from '../../context/ThemeContext';

const EmptyState = ({
  icon,
  title,
  message,
  buttonTitle,
  onButtonPress,
  secondaryButtonTitle,
  onSecondaryButtonPress,
  buttonTestID,
  secondaryButtonTestID,
  style,
  testID,
  accessibilityLabel,
  accessibilityLiveRegion,
}) => {
  const { colors: themeColors } = useTheme();

  const palette = useMemo(
    () => ({
      icon: themeColors?.textSecondary || COLORS.TEXT_SECONDARY,
      title: themeColors?.text || COLORS.TEXT_PRIMARY,
      message: themeColors?.textSecondary || COLORS.TEXT_SECONDARY,
      primary: themeColors?.primary || '#1D4ED8',
      primaryBorder: themeColors?.primary || '#2563EB',
      onPrimary: themeColors?.onPrimary || '#FFFFFF',
      secondaryBackground: themeColors?.card || '#FFFFFF',
      secondaryBorder: themeColors?.border || '#CFE1FF',
      secondaryText: themeColors?.primary || '#2563EB',
    }),
    [themeColors],
  );

  return (
    <View
      style={[styles.container, style]}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion={accessibilityLiveRegion}
    >
      {icon ? (
        <Icon
          name={icon}
          size={64}
          color={palette.icon}
          style={styles.icon}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      ) : null}

      {title ? (
        <Text
          style={[styles.title, { color: palette.title }]}
          accessibilityRole="header"
        >
          {title}
        </Text>
      ) : null}

      {message ? (
        <Text style={[styles.message, { color: palette.message }]}>
          {message}
        </Text>
      ) : null}

      {buttonTitle && onButtonPress ? (
        <TouchableOpacity
          style={[
            styles.button,
            {
              backgroundColor: palette.primary,
              borderColor: palette.primaryBorder,
              shadowColor: palette.primary,
            },
          ]}
          onPress={onButtonPress}
          testID={buttonTestID}
          accessibilityRole="button"
          accessibilityLabel={buttonTitle}
        >
          <Text style={[styles.buttonText, { color: palette.onPrimary }]}>
            {buttonTitle}
          </Text>
        </TouchableOpacity>
      ) : null}

      {secondaryButtonTitle && onSecondaryButtonPress ? (
        <TouchableOpacity
          style={[
            styles.secondaryButton,
            {
              backgroundColor: palette.secondaryBackground,
              borderColor: palette.secondaryBorder,
            },
          ]}
          onPress={onSecondaryButtonPress}
          testID={secondaryButtonTestID}
          accessibilityRole="button"
          accessibilityLabel={secondaryButtonTitle}
        >
          <Text
            style={[styles.secondaryButtonText, { color: palette.secondaryText }]}
          >
            {secondaryButtonTitle}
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
    marginBottom: SPACING.MEDIUM,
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
  secondaryButton: {
    paddingHorizontal: SPACING.LARGE,
    paddingVertical: SPACING.MEDIUM,
    borderRadius: 16,
    borderWidth: 1,
  },
  secondaryButtonText: {
    fontWeight: '600',
    fontSize: 16,
  },
});

export default EmptyState;
