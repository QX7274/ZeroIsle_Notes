/**
 * 回收站 / 最近删除（NA-HOME-07、NA-ORG-09）。
 *
 * 删除是软删除：这里列出 is_deleted=true 的笔记，支持：
 * - 恢复：先恢复服务端（在线时），再本地恢复并进入离线队列上行；
 * - 彻底删除：服务端 purge + 本地 Realm 移除（离线时进入队列）；
 * - 清空：逐条彻底删除，失败逐条汇总，不伪装全部成功。
 *
 * 联网时进入页面会先用服务端回收站刷新本地，保证其它设备删除的笔记可见。
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';

import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import ListSkeleton from '../../components/common/ListSkeleton';
import { showToast } from '../../components/common/ToastHelper';
import notesApi from '../../services/api/notesApi';
import { networkService } from '../../services/network/networkService';
import { describeError } from '../../utils/errorMessage';

const TYPE_ICONS = {
  text: 'description',
  markdown: 'code',
  card: 'style',
  paged_note: 'auto-stories',
  canvas: 'brush',
  pdf: 'picture-as-pdf',
  file: 'insert-drive-file',
  word: 'article',
  ppt: 'slideshow',
  image: 'image',
};

const TYPE_LABELS = {
  text: '文本',
  markdown: 'Markdown',
  card: '卡片',
  paged_note: '分页手写',
  canvas: '无限画布',
  pdf: 'PDF',
  file: '文件',
  word: 'Word',
  ppt: 'PPT',
  image: '图片',
};

const noteIdOf = note => String((note && (note._id || note.id)) || '');

const formatDeletedAt = value => {
  if (!value) {
    return '删除时间未知';
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '删除时间未知';
  }
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
};

const TrashScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const insets = useSafeAreaInsets();

  const [notes, setNotes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [isClearing, setIsClearing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async ({ refreshServer = false, pullToRefresh = false } = {}) => {
    if (pullToRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError(null);

    try {
      if (refreshServer && networkService.isOnline()) {
        // 失败不阻断本地列表：离线/服务端异常时仍展示本地回收站。
        await notesApi.syncTrashFromServer();
      }
      const result = await notesApi.getDeletedNotes();
      setNotes(Array.isArray(result?.data) ? result.data : []);
    } catch (loadError) {
      setError(describeError(loadError, { action: '加载回收站' }).message);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load({ refreshServer: true });
  }, [load]);

  const handleRestore = useCallback(
    async note => {
      const id = noteIdOf(note);
      if (!id || busyId || isClearing) {
        return;
      }
      setBusyId(id);
      try {
        const result = await notesApi.restoreNote(id);
        setNotes(previous => previous.filter(item => noteIdOf(item) !== id));
        showToast.success(
          result?.serverRestored ? '笔记已恢复' : '笔记已恢复，将在联网后同步',
        );
      } catch (restoreError) {
        showToast.error((restoreError && restoreError.message) || '恢复笔记失败');
      } finally {
        setBusyId(null);
      }
    },
    [busyId, isClearing],
  );

  const handlePermanentDelete = useCallback(
    note => {
      const id = noteIdOf(note);
      if (!id || busyId || isClearing) {
        return;
      }
      Alert.alert(
        '彻底删除',
        `确定要彻底删除「${note.title || '未命名笔记'}」吗？此操作无法恢复。`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '彻底删除',
            style: 'destructive',
            onPress: async () => {
              setBusyId(id);
              try {
                const result = await notesApi.permanentlyDeleteNote(id);
                setNotes(previous => previous.filter(item => noteIdOf(item) !== id));
                showToast.success(
                  result?.queued ? '已彻底删除，服务端将在联网后同步' : '已彻底删除',
                );
              } catch (deleteError) {
                showToast.error(
                  (deleteError && deleteError.message) || '彻底删除笔记失败',
                );
              } finally {
                setBusyId(null);
              }
            },
          },
        ],
      );
    },
    [busyId, isClearing],
  );

  const handleEmptyTrash = useCallback(() => {
    if (notes.length === 0 || busyId || isClearing) {
      return;
    }
    Alert.alert(
      '清空回收站',
      `将彻底删除 ${notes.length} 条笔记，此操作无法恢复。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '清空',
          style: 'destructive',
          onPress: async () => {
            setIsClearing(true);
            try {
              const result = await notesApi.emptyTrash();
              const latest = await notesApi.getDeletedNotes();
              setNotes(Array.isArray(latest?.data) ? latest.data : []);
              if (result.failed > 0) {
                showToast.error(
                  `已删除 ${result.deleted} 条，${result.failed} 条失败，请重试`,
                );
              } else {
                showToast.success('回收站已清空');
              }
            } catch (clearError) {
              showToast.error((clearError && clearError.message) || '清空回收站失败');
            } finally {
              setIsClearing(false);
            }
          },
        },
      ],
    );
  }, [busyId, isClearing, notes.length]);

  const state = isLoading ? 'loading' : error ? 'error' : notes.length === 0 ? 'empty' : 'ready';
  const emptyText = networkService.isOnline()
    ? '回收站是空的'
    : '回收站是空的（离线，仅显示本机删除的笔记）';

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background || '#FFFFFF' }]}
      testID="screen.trash"
    >
      <View testID={`state.trash.state.${state}`} />
      <View testID={`state.trash.count.${notes.length}`} />
      <View testID={`state.trash.busy.${busyId ? 'true' : 'false'}`} />
      <View testID={`state.trash.clearing.${isClearing ? 'true' : 'false'}`} />

      <View
        style={[
          styles.headerBar,
          {
            borderBottomColor: colors.border || '#E0E0E0',
            backgroundColor: colors.card || '#FFFFFF',
            paddingTop: Math.max(insets.top, 12),
          },
        ]}
      >
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.trash.back"
          style={styles.backButton}
        />
        <Text style={[styles.headerTitle, { color: colors.text || '#000000' }]}>
          最近删除
        </Text>
        <TouchableOpacity
          style={styles.headerAction}
          onPress={handleEmptyTrash}
          disabled={notes.length === 0 || Boolean(busyId) || isClearing}
          accessibilityRole="button"
          accessibilityLabel="清空回收站"
          testID="action.trash.empty"
        >
          <Text
            style={{
              color:
                notes.length === 0 || busyId || isClearing
                  ? colors.textSecondary || '#8E8E93'
                  : colors.error || '#DC2626',
              fontWeight: '600',
            }}
          >
            清空
          </Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ListSkeleton
          rows={5}
          colors={colors}
          accessibilityLabel="正在加载回收站"
          testID="skeleton.trash"
        />
      ) : error ? (
        <View
          style={styles.centerContainer}
          testID="state.trash.error"
          accessibilityLiveRegion="polite"
        >
          <Text
            style={{ color: colors.error || '#DC2626', textAlign: 'center' }}
            accessibilityRole="alert"
          >
            {error}
          </Text>
          <TouchableOpacity
            style={[styles.retryButton, { borderColor: colors.primary || '#2196F3' }]}
            onPress={() => load({ refreshServer: true })}
            accessibilityRole="button"
            accessibilityLabel="重试加载回收站"
            testID="action.trash.retry"
          >
            <Text style={{ color: colors.primary || '#2196F3', fontWeight: '600' }}>
              重试
            </Text>
          </TouchableOpacity>
        </View>
      ) : notes.length === 0 ? (
        <View style={styles.centerContainer} testID="state.trash.empty">
          <Icon
            name="delete-sweep"
            size={48}
            color={colors.textSecondary || '#8E8E93'}
          />
          <Text
            style={[
              styles.emptyTitle,
              { color: colors.text || '#000000', marginTop: 12 },
            ]}
          >
            {emptyText}
          </Text>
          <Text
            style={[styles.emptyHint, { color: colors.textSecondary || '#8E8E93' }]}
          >
            删除的笔记会保留在这里，可随时恢复或彻底删除。
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => load({ refreshServer: true, pullToRefresh: true })}
              tintColor={colors.primary || '#2196F3'}
            />
          }
        >
          <Text
            style={[styles.listHint, { color: colors.textSecondary || '#8E8E93' }]}
          >
            删除的笔记会保留在这里。联网时会与其它设备同步。
          </Text>
          {notes.map(item => {
            const id = noteIdOf(item);
            const noteType = item.type || item.noteType || 'text';
            const isBusy = busyId === id;
            return (
              <View
                key={id}
                style={[styles.row, { borderBottomColor: colors.border || '#E0E0E0' }]}
                testID={`trash.item.${id}`}
              >
                <View style={styles.rowBody}>
                  <View style={styles.rowTitleLine}>
                    <Icon
                      name={TYPE_ICONS[noteType] || 'insert-drive-file'}
                      size={18}
                      color={colors.primary || '#2196F3'}
                    />
                    <Text
                      style={[styles.rowTitle, { color: colors.text || '#000000' }]}
                      numberOfLines={1}
                    >
                      {item.title || '未命名笔记'}
                    </Text>
                  </View>
                  <Text
                    style={[styles.rowMeta, { color: colors.textSecondary || '#8E8E93' }]}
                  >
                    {TYPE_LABELS[noteType] || noteType} · 删除于{' '}
                    {formatDeletedAt(item.deleted_at)}
                  </Text>
                </View>

                <TouchableOpacity
                  style={[styles.rowAction, { borderColor: colors.primary || '#2196F3' }]}
                  onPress={() => handleRestore(item)}
                  disabled={Boolean(busyId) || isClearing}
                  accessibilityRole="button"
                  accessibilityLabel={`恢复笔记 ${item.title || '未命名笔记'}`}
                  testID={`action.trash.restore.${id}`}
                >
                  {isBusy ? (
                    <ActivityIndicator size="small" color={colors.primary || '#2196F3'} />
                  ) : (
                    <Text style={{ color: colors.primary || '#2196F3', fontWeight: '600' }}>
                      恢复
                    </Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.rowIconAction}
                  onPress={() => handlePermanentDelete(item)}
                  disabled={Boolean(busyId) || isClearing}
                  accessibilityRole="button"
                  accessibilityLabel={`彻底删除笔记 ${item.title || '未命名笔记'}`}
                  testID={`action.trash.delete.${id}`}
                >
                  <Icon
                    name="delete-forever"
                    size={22}
                    color={colors.error || '#DC2626'}
                  />
                </TouchableOpacity>
              </View>
            );
          })}
        </ScrollView>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backButton: {
    marginLeft: -4,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '600',
    fontSize: 18,
  },
  headerAction: {
    minWidth: 40,
    alignItems: 'flex-end',
    paddingVertical: 6,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '600',
  },
  emptyHint: {
    fontSize: 13,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  listContent: {
    paddingVertical: 8,
  },
  listHint: {
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowBody: {
    flex: 1,
    marginRight: 8,
  },
  rowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '500',
    marginLeft: 8,
  },
  rowMeta: {
    fontSize: 12,
    marginTop: 4,
    marginLeft: 26,
  },
  rowAction: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    minWidth: 56,
    alignItems: 'center',
  },
  rowIconAction: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
});

export default TrashScreen;
