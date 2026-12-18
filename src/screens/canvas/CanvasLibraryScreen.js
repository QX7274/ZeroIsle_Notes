/**
 * 画布库（NA-CANVAS-09）。
 *
 * 独立列出所有未删除的无限画布，支持新建（四种纸张样式视为模板）、
 * 打开、重命名、复制与删除。删除为软删除，可在「最近删除」恢复。
 * 画布内容（笔迹/元素）仍由 `FluidInfiniteCanvasScreenNative` 打开后加载，
 * 本页只读取标题、样式与更新时间等摘要字段。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import CanvasStyleModal from '../../components/canvas/CanvasStyleModal';
import NoteTitleEditorModal from '../../components/note/NoteTitleEditorModal';
import realmService from '../../services/database/realmService';
import {
  listCanvases,
  duplicateCanvas,
  renameCanvas,
  deleteCanvas,
} from '../../services/canvas/canvasLibraryService';

const pad = value => String(value).padStart(2, '0');

export const formatCanvasUpdatedAt = value => {
  if (!value) {
    return '未知时间';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '未知时间';
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const CanvasLibraryScreen = ({ navigation }) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();

  const [canvases, setCanvases] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [styleModalVisible, setStyleModalVisible] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);

  const load = useCallback(async ({ refresh = false } = {}) => {
    if (refresh) {
      setRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const items = await listCanvases();
      setCanvases(items);
    } catch (error) {
      setLoadError(error?.message || '画布加载失败');
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 从画布屏幕返回时刷新：画布内重命名/保存后，库列表不应停留在旧标题。
  const initialFocusSkippedRef = useRef(false);
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') {
      return undefined;
    }
    return navigation.addListener('focus', () => {
      if (!initialFocusSkippedRef.current) {
        initialFocusSkippedRef.current = true;
        return;
      }
      load({ refresh: true });
    });
  }, [navigation, load]);

  const handleCreate = useCallback(
    (style, name) => {
      const title =
        String(name || '').trim() ||
        `无限画布 ${new Date().toLocaleString()}`;
      const noteId = realmService.createObjectId();
      setStyleModalVisible(false);
      navigation.navigate('InfiniteCanvas', {
        noteId,
        title,
        canvasStyle: style || 'white',
        createNew: true,
      });
    },
    [navigation],
  );

  const handleOpen = useCallback(
    canvas => {
      navigation.navigate('InfiniteCanvas', {
        noteId: canvas.id,
        title: canvas.title,
        canvasStyle: canvas.canvasStyle,
      });
    },
    [navigation],
  );

  const handleDuplicate = useCallback(
    async canvas => {
      if (busyId) {
        return;
      }
      setBusyId(canvas.id);
      try {
        const duplicated = await duplicateCanvas(canvas.id);
        await load({ refresh: true });
        showToast.success(`已复制为「${duplicated.title}」`);
      } catch (error) {
        showToast.error((error && error.message) || '复制画布失败');
      } finally {
        setBusyId(null);
      }
    },
    [busyId, load],
  );

  const handleDelete = useCallback(
    canvas => {
      if (busyId) {
        return;
      }
      Alert.alert(
        '删除画布',
        `确定删除「${canvas.title}」吗？删除后可在「最近删除」中恢复。`,
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: async () => {
              setBusyId(canvas.id);
              try {
                await deleteCanvas(canvas.id);
                setCanvases(previous =>
                  previous.filter(item => item.id !== canvas.id),
                );
                showToast.success('画布已删除，可在最近删除中恢复');
              } catch (error) {
                showToast.error((error && error.message) || '删除画布失败');
              } finally {
                setBusyId(null);
              }
            },
          },
        ],
      );
    },
    [busyId],
  );

  const handleRenameSubmit = useCallback(
    async title => {
      const target = renameTarget;
      setRenameTarget(null);
      if (!target) {
        return;
      }
      try {
        const trimmed = await renameCanvas(target.id, title);
        setCanvases(previous =>
          previous.map(item =>
            item.id === target.id ? { ...item, title: trimmed } : item,
          ),
        );
        showToast.success('画布已重命名');
      } catch (error) {
        showToast.error((error && error.message) || '重命名画布失败');
      }
    },
    [renameTarget],
  );

  const state = isLoading
    ? 'loading'
    : loadError
    ? 'error'
    : canvases.length === 0
    ? 'empty'
    : 'ready';

  const renderItem = canvas => {
    const busy = busyId === canvas.id;
    const primary = colors.primary || '#2563EB';
    return (
      <View
        key={canvas.id}
        style={[
          styles.card,
          {
            backgroundColor: colors.card || '#FFFFFF',
            borderColor: colors.border || '#E0E0E0',
          },
        ]}
      >
        <TouchableOpacity
          style={styles.cardMain}
          onPress={() => handleOpen(canvas)}
          accessibilityRole="button"
          accessibilityLabel={`打开画布 ${canvas.title}`}
          testID={`canvasLibrary.item.${canvas.id}`}
        >
          <View
            style={[styles.cardIcon, { backgroundColor: `${primary}15` }]}
          >
            <Icon name="brush" size={22} color={primary} />
          </View>
          <View style={styles.cardBody}>
            <Text
              style={[styles.cardTitle, { color: colors.text || '#111111' }]}
              numberOfLines={1}
            >
              {canvas.title}
            </Text>
            <Text
              style={[
                styles.cardMeta,
                { color: colors.textSecondary || '#666666' },
              ]}
              numberOfLines={1}
            >
              {canvas.styleName} · 更新于{' '}
              {formatCanvasUpdatedAt(canvas.updatedAt)}
            </Text>
          </View>
        </TouchableOpacity>

        <View style={styles.cardActions}>
          <TouchableOpacity
            style={styles.cardActionButton}
            onPress={() => setRenameTarget(canvas)}
            disabled={Boolean(busyId)}
            accessibilityRole="button"
            accessibilityLabel={`重命名画布 ${canvas.title}`}
            testID={`action.canvasLibrary.rename.${canvas.id}`}
          >
            <Icon
              name="edit"
              size={20}
              color={colors.textSecondary || '#666666'}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cardActionButton}
            onPress={() => handleDuplicate(canvas)}
            disabled={Boolean(busyId)}
            accessibilityRole="button"
            accessibilityLabel={`复制画布 ${canvas.title}`}
            testID={`action.canvasLibrary.duplicate.${canvas.id}`}
          >
            {busy ? (
              <ActivityIndicator size="small" color={primary} />
            ) : (
              <Icon
                name="content-copy"
                size={20}
                color={colors.textSecondary || '#666666'}
              />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cardActionButton}
            onPress={() => handleDelete(canvas)}
            disabled={Boolean(busyId)}
            accessibilityRole="button"
            accessibilityLabel={`删除画布 ${canvas.title}`}
            testID={`action.canvasLibrary.delete.${canvas.id}`}
          >
            <Icon name="delete-outline" size={20} color="#DC2626" />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView
      style={[
        styles.container,
        { backgroundColor: colors.background || '#FFFFFF' },
      ]}
      testID="screen.canvasLibrary"
    >
      <View testID={`state.canvasLibrary.state.${state}`} />
      <View testID={`state.canvasLibrary.count.${canvases.length}`} />
      <View
        testID={`state.canvasLibrary.styleModal.visibility.${
          styleModalVisible ? 'visible' : 'hidden'
        }`}
      />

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
          testID="action.canvasLibrary.back"
          style={styles.backButton}
        />
        <Text
          style={[styles.headerTitle, { color: colors.text || '#000000' }]}
        >
          画布库
        </Text>
        <TouchableOpacity
          style={styles.headerAction}
          onPress={() => setStyleModalVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="新建画布"
          testID="action.canvasLibrary.create"
        >
          <Icon
            name="add"
            size={20}
            color={colors.primary || '#2563EB'}
          />
          <Text
            style={{
              color: colors.primary || '#2563EB',
              fontWeight: '600',
              marginLeft: 4,
            }}
          >
            新建
          </Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        <ListSkeleton
          rows={5}
          colors={colors}
          accessibilityLabel="正在加载画布库"
          testID="skeleton.canvasLibrary"
        />
      ) : loadError ? (
        <View
          style={styles.centerContainer}
          testID="state.canvasLibrary.error"
          accessibilityLiveRegion="polite"
        >
          <Text
            style={{ color: colors.error || '#DC2626', textAlign: 'center' }}
            accessibilityRole="alert"
          >
            {loadError}
          </Text>
          <TouchableOpacity
            style={[
              styles.retryButton,
              { borderColor: colors.primary || '#2563EB' },
            ]}
            onPress={() => load()}
            accessibilityRole="button"
            accessibilityLabel="重试加载画布库"
            testID="action.canvasLibrary.retry"
          >
            <Text
              style={{ color: colors.primary || '#2563EB', fontWeight: '600' }}
            >
              重试
            </Text>
          </TouchableOpacity>
        </View>
      ) : canvases.length === 0 ? (
        <View style={styles.centerContainer} testID="state.canvasLibrary.empty">
          <Icon
            name="brush"
            size={48}
            color={colors.textSecondary || '#8E8E93'}
          />
          <Text
            style={[
              styles.emptyTitle,
              { color: colors.text || '#000000', marginTop: 12 },
            ]}
          >
            还没有画布
          </Text>
          <Text
            style={[
              styles.emptyHint,
              { color: colors.textSecondary || '#8E8E93' },
            ]}
          >
            新建时可选择白纸、淡黄、方格或横线四种纸张样式；已删除的画布可在「最近删除」恢复。
          </Text>
          <TouchableOpacity
            style={[
              styles.emptyButton,
              { backgroundColor: colors.primary || '#2563EB' },
            ]}
            onPress={() => setStyleModalVisible(true)}
            accessibilityRole="button"
            accessibilityLabel="新建第一张画布"
            testID="action.canvasLibrary.createEmpty"
          >
            <Text style={styles.emptyButtonText}>新建画布</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load({ refresh: true })}
              colors={[colors.primary || '#2563EB']}
              tintColor={colors.primary || '#2563EB'}
            />
          }
        >
          {canvases.map(renderItem)}
        </ScrollView>
      )}

      <CanvasStyleModal
        visible={styleModalVisible}
        onClose={() => setStyleModalVisible(false)}
        onSelect={handleCreate}
      />

      <NoteTitleEditorModal
        visible={Boolean(renameTarget)}
        initialTitle={renameTarget?.title || ''}
        onClose={() => setRenameTarget(null)}
        onSubmit={handleRenameSubmit}
        testID="canvasLibrary.renameModal"
        title="重命名画布"
        placeholder="输入画布标题"
        inputLabel="画布标题"
      />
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
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    marginRight: 8,
  },
  headerTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: '700',
  },
  headerAction: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'flex-end',
  },
  listContent: {
    padding: 16,
    paddingBottom: 32,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  cardMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },
  cardIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  cardBody: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  cardMeta: {
    fontSize: 12,
    marginTop: 4,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
  },
  cardActionButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  emptyHint: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  emptyButton: {
    marginTop: 20,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 24,
  },
  emptyButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
});

export default CanvasLibraryScreen;
