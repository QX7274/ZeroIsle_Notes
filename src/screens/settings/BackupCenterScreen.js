/**
 * 本地备份中心（NA-DATA-06）
 *
 * 入口：设置 → 本地备份。
 * 能力：列出 autoBackupService 生成的本地备份、立即备份、恢复、删除。
 * 恢复是「按 _id 合并」（不删除现有笔记），与 autoBackupService.restoreBackup 保持一致。
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { Text } from '../../components/common/Typography';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import ScreenState, {
  resolveStateMessage,
} from '../../components/common/ScreenState';
import autoBackupService from '../../services/backup/autoBackupService';

const pad2 = value => String(value).padStart(2, '0');

const formatTime = isoString => {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return String(isoString || '未知时间');
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

const formatSize = bytes => {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) {
    return '未知大小';
  }
  return autoBackupService.formatFileSize(size);
};

const BackupCenterScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const insets = useSafeAreaInsets();

  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await autoBackupService.getBackupList();
      setBackups(Array.isArray(list) ? list : []);
    } catch (loadError) {
      setError(loadError?.message || '读取本地备份失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async () => {
    if (creating) {
      return;
    }
    setCreating(true);
    try {
      const backup = await autoBackupService.createManualBackup();
      await load();
      Alert.alert(
        '备份完成',
        `已创建本地备份，共 ${backup?.notesCount ?? 0} 条笔记。`,
      );
    } catch (createError) {
      Alert.alert('备份失败', createError?.message || '请稍后重试');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = backup => {
    if (!backup?.id || busyId) {
      return;
    }
    Alert.alert(
      '恢复备份',
      `将把 ${formatTime(
        backup.timestamp,
      )} 的备份合并回本机（不会删除现有笔记）。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '恢复',
          style: 'destructive',
          onPress: async () => {
            setBusyId(backup.id);
            try {
              const result = await autoBackupService.restoreBackup(backup.id);
              Alert.alert(
                '恢复完成',
                `已恢复 ${result?.restoredNotes ?? 0} 条笔记。`,
              );
            } catch (restoreError) {
              Alert.alert(
                '恢复失败',
                restoreError?.message || '请稍后重试',
              );
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const handleDelete = backup => {
    if (!backup?.id || busyId) {
      return;
    }
    Alert.alert(
      '删除备份',
      `确定删除 ${formatTime(backup.timestamp)} 的本地备份吗？删除后无法恢复。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            setBusyId(backup.id);
            try {
              const result = await autoBackupService.deleteBackup(backup.id);
              setBackups(prev =>
                prev.filter(item => item.id !== backup.id),
              );
              if (result?.fileDeleted === false) {
                Alert.alert(
                  '已从列表移除',
                  '备份文件删除失败，可能仍占用本地存储。',
                );
              }
            } catch (deleteError) {
              Alert.alert(
                '删除失败',
                deleteError?.message || '请稍后重试',
              );
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const hasBackups = backups.length > 0;
  const showLoading = loading && !hasBackups;
  const showError = !!error && !hasBackups && !loading;

  return (
    <SafeAreaView
      style={[styles.page, { backgroundColor: colors.background || '#F3F8FF' }]}
      testID="state.settings.backup.screen"
    >
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
        <ScreenHeaderBackButton
          onPress={() => navigation?.goBack?.()}
          testID="action.settings.backup.back"
          style={styles.backButton}
        />
        <Text variant="heading" level="h5">
          本地备份
        </Text>
      </View>

      <View
        style={[
          styles.intro,
          { backgroundColor: colors.card || '#FFFFFF' },
        ]}
      >
        <Text variant="body" color="hint">
          备份保存在本机，包含笔记、文件信息、设置与离线队列；恢复时按笔记
          ID 合并，不会删除现有笔记。换设备或卸载应用前请自行留存文件。
        </Text>
      </View>

      <TouchableOpacity
        testID="action.settings.backup.create"
        accessibilityRole="button"
        accessibilityLabel="立即创建本地备份"
        onPress={handleCreate}
        disabled={creating}
        style={[
          styles.createButton,
          {
            backgroundColor: colors.primary || '#1D4ED8',
            opacity: creating ? 0.7 : 1,
          },
        ]}
      >
        {creating ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Icon name="backup" size={20} color="#FFFFFF" />
        )}
        <Text style={styles.createButtonText}>
          {creating ? '正在备份...' : '立即备份'}
        </Text>
      </TouchableOpacity>

      {showLoading ? (
        <ScreenState
          status="loading"
          scope="settings.backup"
          loadingText="正在读取本地备份..."
          style={styles.state}
        />
      ) : showError ? (
        <ScreenState
          status="error"
          scope="settings.backup"
          title="备份读取失败"
          message={resolveStateMessage(error, '请稍后重试')}
          onRetry={load}
          style={styles.state}
        />
      ) : !hasBackups ? (
        <ScreenState
          status="empty"
          scope="settings.backup"
          icon="backup"
          title="暂无本地备份"
          message="点击「立即备份」创建第一份备份"
          style={styles.state}
        />
      ) : (
        <>
          {error ? (
            <Text
              style={[styles.inlineError, { color: colors.error || '#DC2626' }]}
              testID="state.settings.backup.partialError"
            >
              {resolveStateMessage(error, '备份列表可能未更新')}
            </Text>
          ) : null}
          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            testID="list.settings.backup"
          >
            {backups.map(backup => {
              const busy = busyId === backup.id;
              return (
                <View
                  key={backup.id}
                  testID={`item.settings.backup.${backup.id}`}
                  style={[
                    styles.row,
                    { backgroundColor: colors.card || '#FFFFFF' },
                  ]}
                >
                  <View style={styles.rowInfo}>
                    <Text variant="body" bold>
                      {formatTime(backup.timestamp)}
                    </Text>
                    <Text variant="caption" color="hint">
                      {`${backup.notesCount ?? 0} 条笔记 · ${
                        backup.filesCount ?? 0
                      } 个文件 · ${formatSize(backup.size)}`}
                    </Text>
                  </View>
                  <View style={styles.rowActions}>
                    {busy ? (
                      <ActivityIndicator
                        size="small"
                        color={colors.primary}
                        testID={`state.settings.backup.busy.${backup.id}`}
                      />
                    ) : (
                      <>
                        <TouchableOpacity
                          testID={`action.settings.backup.restore.${backup.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`恢复 ${formatTime(
                            backup.timestamp,
                          )} 的备份`}
                          onPress={() => handleRestore(backup)}
                          style={[
                            styles.actionButton,
                            {
                              borderColor: colors.primary || '#1D4ED8',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.actionText,
                              { color: colors.primary || '#1D4ED8' },
                            ]}
                          >
                            恢复
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          testID={`action.settings.backup.delete.${backup.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`删除 ${formatTime(
                            backup.timestamp,
                          )} 的备份`}
                          onPress={() => handleDelete(backup)}
                          style={[
                            styles.actionButton,
                            {
                              borderColor: colors.error || '#DC2626',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.actionText,
                              { color: colors.error || '#DC2626' },
                            ]}
                          >
                            删除
                          </Text>
                        </TouchableOpacity>
                      </>
                    )}
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  page: {
    flex: 1,
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  backButton: {
    width: 40,
    height: 40,
    marginRight: 12,
  },
  intro: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  createButton: {
    minHeight: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  createButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginLeft: 8,
  },
  state: {
    flexGrow: 1,
  },
  inlineError: {
    fontSize: 12,
    marginBottom: 8,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 12,
  },
  row: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowInfo: {
    flex: 1,
    marginRight: 10,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    minWidth: 56,
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  actionText: {
    fontSize: 13,
    fontWeight: '600',
  },
});

export default BackupCenterScreen;
