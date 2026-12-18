/**
 * 笔记域离线状态条（NA-UX-12）。
 *
 * 首页/编辑器此前没有任何离线提示：断网后仍可编辑，但用户不知道修改会在
 * 联网后同步，容易误以为已保存到服务端。本组件订阅 `useNetworkStatus`
 * （内部接 `networkService.addNetworkListener` + 首次 `checkConnection`），
 * 在线时不渲染、不占布局；离线时显示提示并作为读屏 live region 播报。
 * 只做展示，不处理离线队列。
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import useNetworkStatus from '../../hooks/useNetworkStatus';
import { useTheme } from '../../context/ThemeContext';

export const OFFLINE_BANNER_TEXT = '当前离线，修改将在联网后同步';

const OfflineBanner = ({
  text = OFFLINE_BANNER_TEXT,
  style,
  testID = 'banner.offline',
}) => {
  const { isOnline } = useNetworkStatus();
  const { colors } = useTheme();

  if (isOnline) {
    return null;
  }

  const warningColor = colors.warning || '#F59E0B';
  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: `${warningColor}1A`,
          borderBottomColor: `${warningColor}55`,
        },
        style,
      ]}
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
    >
      <Icon name="cloud-off" size={16} color={warningColor} />
      <Text style={[styles.text, { color: colors.text }]} numberOfLines={2}>
        {text}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  text: {
    flex: 1,
    marginLeft: 8,
    fontSize: 13,
    lineHeight: 18,
  },
});

export default OfflineBanner;
