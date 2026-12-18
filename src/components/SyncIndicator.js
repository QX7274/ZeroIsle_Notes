/**
 * 同步指示器组件（NA-SYNC-19 / NA-UX-16 / NA-UX-22）。
 *
 * 在首页头部常驻展示全局同步状态：离线、同步错误、同步中、待同步数量、已同步；
 * 有待同步项时点击可直接触发一次同步。图标旋转尊重系统「减弱动态」开关，
 * 状态通过 accessibilityLabel 播报，不再只靠颜色区分。
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Easing,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import useSyncStatus from '../hooks/useSyncStatus';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { useTheme } from '../context/ThemeContext';
import SyncFailureModal from './sync/SyncFailureModal';

const getStatusKey = ({ isOnline, error, isSyncing, queueLength, failedCount }) => {
  if (!isOnline) {
    return 'offline';
  }
  if (isSyncing) {
    return 'syncing';
  }
  if (error) {
    return 'error';
  }
  if (failedCount > 0) {
    return 'failed';
  }
  if (queueLength > 0) {
    return 'pending';
  }
  return 'synced';
};

/**
 * 同步指示器组件
 * @param {Object} props 组件属性
 * @returns {JSX.Element} 组件
 */
const SyncIndicator = ({
  style,
  showText = false,
  size = 24,
  onPress,
  loadFailures,
}) => {
  const { colors } = useTheme();
  const { isReduceMotionEnabled } = useReduceMotion();
  const {
    isSyncing,
    lastSyncTime,
    queueLength,
    isOnline,
    syncNow,
    retryFailed,
    error,
    failedCount = 0,
  } = useSyncStatus();

  const [spinValue] = useState(() => new Animated.Value(0));
  const [lastSyncTimeText, setLastSyncTimeText] = useState('');
  // NA-SYNC-19：有待处理失败时，点击打开失败明细而不是直接重试。
  const [showFailures, setShowFailures] = useState(false);

  // 旋转动画：系统开启「减弱动态」时不播放，直接停在静态图标。
  useEffect(() => {
    let animation;

    if (isSyncing && !isReduceMotionEnabled) {
      animation = Animated.loop(
        Animated.timing(spinValue, {
          toValue: 1,
          duration: 2000,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );

      animation.start();
    } else {
      spinValue.setValue(0);
    }

    return () => {
      if (animation) {
        animation.stop();
      }
    };
  }, [isSyncing, isReduceMotionEnabled, spinValue]);

  // 格式化上次同步时间
  useEffect(() => {
    if (lastSyncTime) {
      const updateTimeText = () => {
        try {
          const syncDate = new Date(lastSyncTime);
          const timeText = formatDistanceToNow(syncDate, {
            addSuffix: true,
            locale: zhCN,
          });
          setLastSyncTimeText(timeText);
        } catch (err) {
          setLastSyncTimeText('未知时间');
        }
      };

      updateTimeText();
      const interval = setInterval(updateTimeText, 60000);

      return () => clearInterval(interval);
    }
    setLastSyncTimeText('从未同步');
    return undefined;
  }, [lastSyncTime]);

  const spin = spinValue.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const statusKey = getStatusKey({
    isOnline,
    error,
    isSyncing,
    queueLength,
    failedCount,
  });

  // 图标和颜色
  const iconByStatus = {
    offline: { icon: 'cloud-off', color: colors.textSecondary || '#666666' },
    error: { icon: 'error', color: colors.error || '#DC2626' },
    syncing: { icon: 'sync', color: colors.primary },
    failed: { icon: 'sync-problem', color: colors.error || '#DC2626' },
    pending: { icon: 'sync-problem', color: colors.warning || '#FFA000' },
    synced: { icon: 'cloud-done', color: colors.success || '#4CAF50' },
  };
  const { icon, color } = iconByStatus[statusKey];

  // 状态文案与读屏播报
  const statusTextByKey = {
    offline: '离线模式',
    error: '同步错误',
    syncing: '正在同步...',
    failed: `同步失败: ${failedCount} 项`,
    pending: `待同步: ${queueLength}`,
    synced: '已同步',
  };
  const statusText = statusTextByKey[statusKey];

  const lastSyncHint =
    statusKey === 'synced' && lastSyncTime
      ? `，上次同步${lastSyncTimeText}`
      : '';
  const actionHint =
    statusKey === 'failed'
      ? '，双击查看失败明细并重试'
      : statusKey === 'pending'
        ? '，双击立即同步'
        : statusKey === 'offline'
          ? '，网络恢复后自动同步'
          : statusKey === 'error'
            ? '，双击重试同步'
            : '';
  const accessibilityLabel = `同步状态：${statusText}${lastSyncHint}${actionHint}`;

  const canSync =
    !onPress && isOnline && !isSyncing && (queueLength > 0 || failedCount > 0);

  const handlePress = async () => {
    if (onPress) {
      onPress();
      return;
    }
    // 有失败明细时优先打开列表，让用户看到具体失败原因后再重试。
    if (failedCount > 0) {
      setShowFailures(true);
      return;
    }
    if (!canSync) {
      return;
    }
    try {
      await syncNow();
    } catch (err) {
      // 错误已在 useSyncStatus 中记录并驱动错误图标。
    }
  };

  return (
    <>
      <TouchableOpacity
        style={[styles.container, style]}
        onPress={handlePress}
        disabled={!onPress && (isSyncing || !canSync)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{
          disabled: !onPress && (isSyncing || !canSync),
          busy: isSyncing,
        }}
        testID="action.syncIndicator"
      >
        <View testID={`state.syncIndicator.status.${statusKey}`} />
        <Animated.View style={{ transform: [{ rotate: spin }] }}>
          <Icon name={icon} size={size} color={color} />
        </Animated.View>

        {showText && (
          <View style={styles.textContainer}>
            <Text style={[styles.statusText, { color: colors.text }]}>
              {statusText}
            </Text>

            {lastSyncTime && (
              <Text style={[styles.timeText, { color: colors.textSecondary }]}>
                {`上次同步: ${lastSyncTimeText}`}
              </Text>
            )}
          </View>
        )}
      </TouchableOpacity>

      <SyncFailureModal
        visible={showFailures}
        onClose={() => setShowFailures(false)}
        onRetry={retryFailed}
        loadFailures={loadFailures}
      />
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
  },
  textContainer: {
    marginLeft: 8,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '500',
  },
  timeText: {
    fontSize: 12,
    opacity: 0.7,
  },
});

export default SyncIndicator;
