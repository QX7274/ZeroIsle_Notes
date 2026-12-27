import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Modal,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Text,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import realmService from '../../services/database/realmService';

const MAX_CANDIDATES = 500;
const MAX_RESULTS = 50;

const normalize = value => String(value || '').trim().toLowerCase();

// 必须定义在组件外：默认参数中的内联函数每次渲染都是新引用，
// 会让依赖 realmProvider 的加载 effect 无限重跑。
const defaultRealmProvider = () => realmService.getRealm();

const toNoteSummary = note => ({
  _id: String(note._id !== undefined && note._id !== null ? note._id : note.id || ''),
  title: String(note.title || '未命名'),
  tags:
    note.tags && typeof note.tags.length === 'number'
      ? Array.from(note.tags).map(String)
      : [],
});

/**
 * 双链目标选择器：输入 [[ 后在编辑器内弹出，选择已有笔记或创建新目标。
 * 只读取最近 500 篇未删除笔记，避免大库下打开弹窗时全量扫描。
 */
const WikiLinkPickerModal = ({
  visible,
  onClose,
  onSelect,
  excludeNoteId,
  realmProvider = defaultRealmProvider,
}) => {
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    if (!visible) {
      setQuery('');
      setLoadError('');
      return undefined;
    }
    setLoading(true);
    setLoadError('');
    Promise.resolve()
      .then(() => realmProvider())
      .then(realm => {
        if (!active) {
          return;
        }
        let collection = realm.objects('Note');
        try {
          collection = collection.filtered('is_deleted == false');
        } catch (error) {
          // Mock/精简 Realm 不支持该谓词时继续使用原始集合。
        }
        let list = [];
        try {
          const sliced =
            typeof collection.sorted === 'function'
              ? collection.sorted('updated_at', true).slice(0, MAX_CANDIDATES)
              : typeof collection.slice === 'function'
                ? collection.slice(0, MAX_CANDIDATES)
                : collection;
          list = Array.from(sliced || []);
        } catch (error) {
          list = [];
        }
        const excluded = excludeNoteId === null || excludeNoteId === undefined
          ? ''
          : String(excludeNoteId);
        const summaries = list
          .map(toNoteSummary)
          .filter(note => note._id && note._id !== excluded);
        if (active) {
          setNotes(summaries);
          setLoading(false);
        }
      })
      .catch(error => {
        if (active) {
          setNotes([]);
          setLoadError(error?.message || '读取笔记失败');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [visible, excludeNoteId, realmProvider]);

  const trimmedQuery = query.trim();
  const filteredNotes = useMemo(() => {
    if (!trimmedQuery) {
      return notes.slice(0, MAX_RESULTS);
    }
    const needle = normalize(trimmedQuery);
    return notes
      .filter(note => {
        if (normalize(note.title).includes(needle)) {
          return true;
        }
        return note.tags.some(tag => normalize(tag).includes(needle));
      })
      .slice(0, MAX_RESULTS);
  }, [notes, trimmedQuery]);

  const hasExactTitle = useMemo(() => {
    if (!trimmedQuery) {
      return false;
    }
    const needle = normalize(trimmedQuery);
    return notes.some(note => normalize(note.title) === needle);
  }, [notes, trimmedQuery]);

  const canCreate = trimmedQuery.length > 0 && !hasExactTitle && !/[\r\n[\]|]/.test(trimmedQuery);

  const handleSelect = useCallback(
    title => {
      const clean = String(title || '').trim();
      if (!clean) {
        return;
      }
      onSelect?.(clean);
    },
    [onSelect],
  );

  const renderItem = ({ item }) => (
    <TouchableOpacity
      style={styles.resultItem}
      onPress={() => handleSelect(item.title)}
      accessibilityRole="button"
      accessibilityLabel={`插入双链 ${item.title}`}
      testID={`item.wikiLinkPicker.${item._id}`}
    >
      <Icon name="description" size={18} color={theme.colors.primary} />
      <View style={styles.resultTextContainer}>
        <Text style={styles.resultTitle} numberOfLines={1}>
          {item.title}
        </Text>
        {item.tags.length > 0 ? (
          <Text style={styles.resultMeta} numberOfLines={1}>
            #{item.tags.join(' #')}
          </Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );

  const listData = canCreate
    ? [{ _id: '__create__', title: trimmedQuery, create: true, tags: [] }, ...filteredNotes]
    : filteredNotes;

  const renderList = () => (
    <FlatList
      data={listData}
      keyExtractor={item => item._id}
      renderItem={({ item }) =>
        item.create ? (
          <TouchableOpacity
            style={[styles.resultItem, styles.createItem]}
            onPress={() => handleSelect(item.title)}
            accessibilityRole="button"
            accessibilityLabel={`创建并插入双链 ${item.title}`}
            testID="item.wikiLinkPicker.create"
          >
            <Icon name="add-circle-outline" size={18} color={theme.colors.primary} />
            <Text style={styles.createText} numberOfLines={1}>
              插入新链接「{item.title}」
            </Text>
          </TouchableOpacity>
        ) : (
          renderItem({ item })
        )
      }
      ListEmptyComponent={
        loading ? (
          <View style={styles.emptyContainer} testID="state.wikiLinkPicker.loading">
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : (
          <View style={styles.emptyContainer} testID="state.wikiLinkPicker.empty">
            <Text style={styles.emptyText}>
              {loadError
                ? `读取笔记失败：${loadError}`
                : trimmedQuery
                  ? '没有匹配的笔记，可在上方输入新标题创建链接。'
                  : '暂无可用笔记，输入标题创建第一条双链。'}
            </Text>
          </View>
        )
      }
      keyboardShouldPersistTaps="handled"
    />
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('slide')}
      onRequestClose={onClose}
    >
      <View style={styles.modalContainer}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="关闭双链选择器"
          testID="action.wikiLinkPicker.closeBackdrop"
        />
        <View style={[styles.modalContent, { backgroundColor: theme.colors.card }]} testID="modal.wikiLinkPicker">
          <View style={styles.headerRow}>
            <Text style={styles.title}>插入双向链接</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭"
              testID="action.wikiLinkPicker.close"
            >
              <Icon name="close" size={22} color={theme.colors.textSecondary} />
            </TouchableOpacity>
          </View>
          <TextInput
            style={styles.searchInput}
            placeholder="搜索笔记标题，或输入新标题..."
            placeholderTextColor={theme.colors.textSecondary}
            value={query}
            onChangeText={setQuery}
            autoFocus
            accessibilityLabel="搜索要链接的笔记"
            testID="input.wikiLinkPicker.search"
          />
          {renderList()}
        </View>
      </View>
    </Modal>
  );
};

const getStyles = theme =>
  StyleSheet.create({
    modalContainer: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
    },
    modalContent: {
      maxHeight: '70%',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 24,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    title: {
      fontSize: 17,
      fontWeight: '600',
      color: theme.colors.text,
    },
    searchInput: {
      fontSize: 16,
      color: theme.colors.text,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
      paddingVertical: 8,
      marginBottom: 8,
    },
    resultItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    resultTextContainer: {
      flex: 1,
      marginLeft: 10,
    },
    resultTitle: {
      fontSize: 15,
      color: theme.colors.text,
    },
    resultMeta: {
      fontSize: 12,
      color: theme.colors.textSecondary,
      marginTop: 2,
    },
    createItem: {
      gap: 8,
    },
    createText: {
      flex: 1,
      fontSize: 15,
      color: theme.colors.primary,
      fontWeight: '500',
    },
    emptyContainer: {
      paddingVertical: 28,
      alignItems: 'center',
    },
    emptyText: {
      fontSize: 13,
      color: theme.colors.textSecondary,
      textAlign: 'center',
    },
  });

export default WikiLinkPickerModal;
