/**
 * 笔记列表屏幕（RISK-NAV-001）
 *
 * 背景：MainNavigator 从未被 App 渲染，但它注册的 NoteList/NoteDetail 被多处真实代码
 * （搜索结果、标签、思维导图「从笔记生成」选择器、语音搜索）导航到；这些目标此前在运行时
 * 全部落空。本屏幕提供运行时真正可达的列表/选择器，供上述入口复用。
 *
 * 支持的用法：
 * - 标签过滤：route.params.tagId / route.params.tag / route.params.tagName
 * - 选择模式：route.params.selectionMode + route.params.onNoteSelected(note)（选择后返回）
 * - 默认：当前用户全部未删除笔记
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import realmService from '../../services/database/realmService';
import { resolveLocalOwnerId } from '../../services/offline/getNotes';

const LOCAL_NOTES_QUERY =
  'is_deleted == false AND (user_id == $0 OR user_id == nil OR user_id == "")';

const toPlain = (note) => ({
  id: note._id,
  title: note.title || '未命名笔记',
  type: note.type || note.noteType || note.file_type || 'text',
  content: note.content || '',
  tags: Array.isArray(note.tags) ? Array.from(note.tags) : [],
  updatedAt: note.updated_at,
});

const NoteListScreen = ({ navigation, route }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const insets = useSafeAreaInsets();

  const params = route?.params || {};
  const tagFilter = params.tagId || params.tag || params.tagName || null;
  const selectionMode = Boolean(params.selectionMode);
  const onNoteSelected = params.onNoteSelected;

  const [notes, setNotes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const realm = await realmService.getRealm();
        const userId = String(await resolveLocalOwnerId());
        let results = realm.objects('Note').filtered(LOCAL_NOTES_QUERY, userId);
        if (tagFilter) {
          results = results.filtered('ANY tags == $0', String(tagFilter));
        }
        const list = Array.from(results).map(toPlain);
        list.sort((left, right) => {
          const leftTime = left.updatedAt ? new Date(left.updatedAt).getTime() : 0;
          const rightTime = right.updatedAt ? new Date(right.updatedAt).getTime() : 0;
          return rightTime - leftTime;
        });
        if (!cancelled) {
          setNotes(list);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError.message || '加载笔记列表失败');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [tagFilter]);

  const handlePress = useCallback(
    (note) => {
      if (selectionMode && typeof onNoteSelected === 'function') {
        onNoteSelected(note);
        navigation.goBack();
        return;
      }
      navigation.navigate('NoteEditor', { noteId: note.id, title: note.title });
    },
    [navigation, onNoteSelected, selectionMode],
  );

  const title = useMemo(() => {
    if (selectionMode) {
      return '选择笔记';
    }
    if (params.tagName || params.tag) {
      return `# ${params.tagName || params.tag}`;
    }
    return '我的笔记';
  }, [params.tag, params.tagName, selectionMode]);

  const state = isLoading ? 'loading' : error ? 'error' : notes.length === 0 ? 'empty' : 'ready';

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background || '#FFFFFF' }]}
      testID="screen.noteList"
    >
      <View testID={`state.noteList.state.${state}`} />
      <View testID={`state.noteList.selectionMode.${selectionMode ? 'true' : 'false'}`} />
      <View testID={`state.noteList.count.${notes.length}`} />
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
          testID="action.noteList.back"
          style={styles.backButton}
        />
        <Text style={[styles.headerTitle, { color: colors.text || '#000000' }]}>{title}</Text>
        <View style={styles.headerRight} />
      </View>

      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.primary || '#2196F3'} />
        </View>
      ) : error ? (
        <View style={styles.centerContainer}>
          <Text style={{ color: colors.error || '#DC2626' }}>{error}</Text>
        </View>
      ) : notes.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={{ color: colors.textSecondary || '#8E8E93' }}>暂无笔记</Text>
        </View>
      ) : (
        <FlatList
          data={notes}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <TouchableOpacity
              style={[styles.row, { borderBottomColor: colors.border || '#E0E0E0' }]}
              onPress={() => handlePress(item)}
              testID={`item.noteList.${item.id}`}
            >
              <Icon name="description" size={20} color={colors.primary || '#2196F3'} />
              <View style={styles.rowBody}>
                <Text
                  style={[styles.rowTitle, { color: colors.text || '#000000' }]}
                  numberOfLines={1}
                >
                  {item.title}
                </Text>
                <Text style={[styles.rowMeta, { color: colors.textSecondary || '#8E8E93' }]}>
                  {item.type}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        />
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
  headerRight: {
    width: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowBody: {
    flex: 1,
    marginLeft: 12,
  },
  rowTitle: {
    fontSize: 16,
    fontWeight: '500',
  },
  rowMeta: {
    fontSize: 12,
    marginTop: 2,
  },
});

export default NoteListScreen;
