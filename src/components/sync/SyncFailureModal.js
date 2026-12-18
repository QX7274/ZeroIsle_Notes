/**
 * 同步失败明细面板（NA-SYNC-19）。
 *
 * 列出 SyncInfo / OfflineQueue 中 status=failed 的项（按更新时间倒序），
 * 展示来源、操作、错误与重试次数，并提供一次「重试同步」。
 * 只负责展示与触发；数据的读取与重试由调用方注入，便于测试。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import {
  formatFailureEntity,
  formatFailureOperation,
  loadSyncFailures,
} from '../../services/sync/syncFailureService';

const SyncFailureModal = ({
  visible,
  onClose,
  onRetry,
  loadFailures = loadSyncFailures,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const [failures, setFailures] = useState({ count: 0, items: [] });
  const [isLoading, setIsLoading] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [message, setMessage] = useState('');

  const reload = useCallback(async () => {
    const result = await loadFailures();
    setFailures({
      count: Number(result && result.count) || 0,
      items: Array.isArray(result && result.items) ? result.items : [],
    });
    return result;
  }, [loadFailures]);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    let cancelled = false;
    setIsLoading(true);
    setMessage('');
    Promise.resolve()
      .then(() => loadFailures())
      .then(result => {
        if (!cancelled) {
          setFailures({
            count: Number(result && result.count) || 0,
            items: Array.isArray(result && result.items) ? result.items : [],
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailures({ count: 0, items: [] });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible, loadFailures]);

  const handleRetry = async () => {
    if (isRetrying) {
      return;
    }
    setIsRetrying(true);
    setMessage('');
    try {
      if (onRetry) {
        await onRetry();
      }
      const result = await reload();
      const remaining = Number(result && result.count) || 0;
      setMessage(
        remaining === 0
          ? '已全部同步'
          : `仍有 ${remaining} 项失败，请稍后重试`,
      );
    } catch (error) {
      setMessage(error.message || '重试同步失败，请稍后重试');
    } finally {
      setIsRetrying(false);
    }
  };

  const retryDisabled = isRetrying || failures.count === 0;

  return (
    <Modal visible={visible} transparent animationType={modalAnimationType('fade')} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="modal.syncFailures">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>同步失败</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭同步失败明细"
              testID="action.syncFailures.close"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {failures.count > 0
              ? `共 ${failures.count} 项未能同步到云端`
              : '当前没有同步失败'}
          </Text>

          {isLoading ? (
            <View style={styles.loading} testID="state.syncFailures.loading">
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : failures.items.length === 0 ? (
            <View style={styles.empty} testID="state.syncFailures.empty">
              <Icon name="cloud-done" size={28} color={colors.success || '#16A34A'} />
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                所有改动都已同步或等待重试
              </Text>
            </View>
          ) : (
            <ScrollView
              style={styles.list}
              keyboardShouldPersistTaps="handled"
              testID="list.syncFailures"
            >
              {failures.items.map(item => (
                <View
                  key={item.id}
                  style={[styles.item, { borderColor: colors.border }]}
                  testID={`item.syncFailures.${item.id}`}
                >
                  <View style={styles.itemHeader}>
                    <Text style={[styles.itemTitle, { color: colors.text }]}>
                      {`${formatFailureEntity(item)} · ${formatFailureOperation(item)}`}
                    </Text>
                    <Text style={[styles.itemRetry, { color: colors.textSecondary }]}>
                      {`重试 ${item.retryCount} 次`}
                    </Text>
                  </View>
                  <Text
                    style={[styles.itemError, { color: colors.error || '#DC2626' }]}
                    numberOfLines={3}
                  >
                    {item.error}
                  </Text>
                  <Text style={[styles.itemSource, { color: colors.textSecondary }]}>
                    {item.source === 'OfflineQueue' ? '离线队列' : '旧同步队列'}
                    {item.entityId ? ` · ${item.entityId}` : ''}
                  </Text>
                </View>
              ))}
            </ScrollView>
          )}

          {message ? (
            <Text
              style={[
                styles.message,
                {
                  color:
                    message === '已全部同步'
                      ? colors.success || '#16A34A'
                      : colors.error || '#DC2626',
                },
              ]}
              testID="state.syncFailures.message"
            >
              {message}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionButton, { borderColor: colors.border }]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭"
              testID="action.syncFailures.cancel"
            >
              <Text style={[styles.actionText, { color: colors.textSecondary }]}>关闭</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.actionButton,
                {
                  backgroundColor: retryDisabled
                    ? colors.disabled || colors.border
                    : colors.primary,
                  borderColor: 'transparent',
                },
              ]}
              onPress={handleRetry}
              disabled={retryDisabled}
              accessibilityRole="button"
              accessibilityLabel="重试同步"
              accessibilityState={{ disabled: retryDisabled, busy: isRetrying }}
              testID="action.syncFailures.retry"
            >
              <Text style={[styles.actionText, { color: colors.onPrimary || '#FFFFFF' }]}>
                {isRetrying ? '重试中…' : '重试同步'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.35)',
      paddingHorizontal: 20,
    },
    sheet: {
      maxHeight: '80%',
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    title: {
      fontSize: 16,
      fontWeight: '600',
    },
    subtitle: {
      marginTop: 6,
      fontSize: 12,
    },
    loading: {
      paddingVertical: 24,
      alignItems: 'center',
    },
    empty: {
      paddingVertical: 24,
      alignItems: 'center',
      gap: 8,
    },
    emptyText: {
      fontSize: 13,
      textAlign: 'center',
    },
    list: {
      marginTop: 12,
      maxHeight: 280,
    },
    item: {
      padding: 10,
      marginBottom: 8,
      borderRadius: 10,
      borderWidth: 1,
    },
    itemHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    itemTitle: {
      flex: 1,
      fontSize: 14,
      fontWeight: '500',
    },
    itemRetry: {
      fontSize: 11,
    },
    itemError: {
      marginTop: 4,
      fontSize: 12,
      lineHeight: 17,
    },
    itemSource: {
      marginTop: 4,
      fontSize: 11,
    },
    message: {
      marginTop: 8,
      fontSize: 12,
      textAlign: 'center',
    },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 12,
    },
    actionButton: {
      minWidth: 88,
      alignItems: 'center',
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 8,
      borderWidth: 1,
    },
    actionText: {
      fontSize: 14,
      fontWeight: '500',
    },
  });

export default SyncFailureModal;
