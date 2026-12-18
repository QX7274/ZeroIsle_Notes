/**
 * 标签管理页（NA-ORG-01）
 *
 * 历史状态：本屏幕从 `../../components/notes` 导入并不存在的 `TagManager`，
 * 既无法编译进任何真实调用链，也没有在导航器注册，属于纯死代码。
 *
 * 现在的数据口径：
 * - 笔记本地 `Note.tags` 存的是**标签名称**（见 `services/notes/noteTags.js`），
 *   服务端 `Note.tags` 是标签 UUID；上行/下行由 noteUplink/notePull 翻译。
 * - 因此标签页以「笔记里的名称」为事实来源统计数量，`Tag` 表只作为颜色/受管标签补充。
 * - 点击标签进入 NoteList，按名称过滤（NoteList 的 `ANY tags == $0` 匹配名称）。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import ListSkeleton from '../../components/common/ListSkeleton';
import { useTheme } from '../../context/ThemeContext';
import realmService from '../../services/database/realmService';
import notesApi from '../../services/api/notesApi';
import tagApi from '../../services/api/tagApi';
import { resolveLocalOwnerId } from '../../services/offline/getNotes';
import { fetchServerTagNameToId } from '../../services/notes/noteTags';
import {
  LOCAL_TAG_NOTES_QUERY,
  buildTagCatalog,
  normalizeTagName,
} from '../../services/notes/tagCatalog';

const normalizeName = normalizeTagName;

const FALLBACK_TAG_COLORS = {
  primary: '#007AFF',
  text: '#000000',
  textSecondary: '#8E8E93',
  card: '#FFFFFF',
  background: '#F2F2F2',
  border: '#E5E5EA',
  error: '#DC2626',
};

const TagScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || FALLBACK_TAG_COLORS;
  const styles = useMemo(() => getStyles(colors), [colors]);

  const [tags, setTags] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  // NA-ORG-11：新建时可选父标签（只允许受管且有服务端 UUID 的标签）。
  const [parentTagId, setParentTagId] = useState(null);
  const [isCreating, setIsCreating] = useState(false);
  const [busyTagName, setBusyTagName] = useState('');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        setIsLoading(true);
        setError('');
        const userId = String(await resolveLocalOwnerId());
        const realm = await realmService.getRealm();
        const list = buildTagCatalog(realm, userId);
        if (!cancelled) {
          setTags(list);
        }
      } catch (loadError) {
        if (!cancelled) {
          console.warn('TagScreen: 加载标签失败', loadError);
          setError(loadError?.message || '加载标签失败，请重试');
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
  }, [reloadToken]);

  const filteredTags = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) {
      return tags;
    }
    return tags.filter(tag => tag.name.toLowerCase().includes(keyword));
  }, [tags, searchQuery]);

  const parentOptions = useMemo(
    () => tags.filter(tag => tag.managed && tag.id && (tag.depth || 0) < 4),
    [tags],
  );

  const openCreate = useCallback(() => {
    setParentTagId(null);
    setShowCreate(true);
  }, []);

  const handleOpenTag = useCallback(tag => {
    // NoteList 的 tag 过滤匹配本地名称（不是 UUID）。
    navigation.navigate('NoteList', { tag: tag.name, tagName: tag.name });
  }, [navigation]);

  const handleCreate = useCallback(async () => {
    const name = normalizeName(newTagName);
    if (!name) {
      Alert.alert('提示', '请输入标签名称');
      return;
    }
    if (tags.some(tag => tag.name === name)) {
      Alert.alert('提示', '同名标签已存在');
      return;
    }

    try {
      setIsCreating(true);
      const payload = { name };
      if (parentTagId) {
        payload.parent = parentTagId;
      }
      await tagApi.createTag(payload);
      setNewTagName('');
      setParentTagId(null);
      setShowCreate(false);
      setReloadToken(token => token + 1);
    } catch (createError) {
      console.warn('TagScreen: 创建标签失败', createError);
      Alert.alert('创建失败', createError?.message || '无法创建标签，请稍后重试');
    } finally {
      setIsCreating(false);
    }
  }, [newTagName, parentTagId, tags]);

  const removeTagFromNotes = useCallback(async name => {
    const userId = String(await resolveLocalOwnerId());
    const realm = await realmService.getRealm();
    const notes = Array.from(
      realm.objects('Note').filtered(LOCAL_TAG_NOTES_QUERY, userId),
    ).filter(note => Array.from(note.tags || []).some(value => normalizeName(value) === name));

    for (const note of notes) {
      const nextTags = Array.from(note.tags || [])
        .map(normalizeName)
        .filter(value => value && value !== name);
      // 走统一写路径：本地落库 + 入离线队列 + 尝试上行。
      await notesApi.updateNote(note._id, { tags: nextTags, is_synced: false });
    }
    return notes.length;
  }, []);

  const deleteManagedTagRecord = useCallback(async name => {
    const realm = await realmService.getRealm();
    realm.write(() => {
      const records = realm.objects('Tag').filtered('name == $0 AND is_deleted == false', name);
      for (const record of Array.from(records)) {
        // NA-ORG-11：删除父标签前把本地子标签提升到祖父级，避免悬空 parent_id。
        const children = realm.objects('Tag').filtered(
          'parent_id == $0 AND is_deleted == false',
          String(record._id),
        );
        for (const child of Array.from(children)) {
          child.parent_id = record.parent_id || null;
        }
        realm.delete(record);
      }
    });
  }, []);

  const handleDelete = useCallback(tag => {
    const run = async () => {
      try {
        setBusyTagName(tag.name);
        // 先删服务端标签实体（若存在）；失败则中止，避免「服务端还在、本地已清」。
        let serverId = null;
        try {
          const byName = await fetchServerTagNameToId({ force: true });
          serverId = byName.get(tag.name) || null;
        } catch (lookupError) {
          console.warn('TagScreen: 查询服务端标签失败，按本地标签处理', lookupError);
        }
        if (serverId) {
          await tagApi.deleteTag(serverId);
        }

        const affected = await removeTagFromNotes(tag.name);
        await deleteManagedTagRecord(tag.name);
        setReloadToken(token => token + 1);
        Alert.alert('已删除', `已从 ${affected} 条笔记中移除标签「${tag.name}」`);
      } catch (deleteError) {
        console.warn('TagScreen: 删除标签失败', deleteError);
        Alert.alert('删除失败', deleteError?.message || '无法删除标签，请稍后重试');
      } finally {
        setBusyTagName('');
      }
    };

    Alert.alert(
      '删除标签',
      tag.count > 0
        ? `标签「${tag.name}」正被 ${tag.count} 条笔记使用。\n\n删除后这些笔记会失去该标签，笔记本身不会被删除。`
        : `确定要删除标签「${tag.name}」吗？`,
      [
        { text: '取消', style: 'cancel' },
        { text: '删除', style: 'destructive', onPress: run },
      ],
    );
  }, [deleteManagedTagRecord, removeTagFromNotes]);

  const renderTag = ({ item }) => (
    <TouchableOpacity
      style={[
        styles.tagRow,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
          paddingLeft: 12 + Math.min(item.depth || 0, 4) * 18,
        },
      ]}
      onPress={() => handleOpenTag(item)}
      accessibilityRole="button"
      accessibilityLabel={`查看标签 ${item.name} 的笔记，共 ${item.count} 条`}
      testID={`item.tags.${item.name}`}
    >
      <View style={[styles.tagColor, { backgroundColor: item.color || colors.primary }]}>
        <Icon name="label" size={18} color="#FFFFFF" />
      </View>
      <View style={styles.tagInfo}>
        <Text style={[styles.tagName, { color: colors.text }]} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={[styles.tagMeta, { color: colors.textSecondary }]}>
          {item.parentName ? `位于「${item.parentName}」 · ` : ''}
          {item.count > 0 ? `${item.count} 条笔记` : '尚未使用'}
        </Text>
      </View>
      {busyTagName === item.name ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={() => handleDelete(item)}
          accessibilityRole="button"
          accessibilityLabel={`删除标签 ${item.name}`}
          testID={`action.tags.delete.${item.name}`}
        >
          <Icon name="delete-outline" size={22} color={colors.error || '#DC2626'} />
        </TouchableOpacity>
      )}
      <Icon name="chevron-right" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      testID="screen.tags"
    >
      <View
        style={[styles.searchBar, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <Icon name="search" size={20} color={colors.textSecondary} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="搜索标签"
          placeholderTextColor={colors.textSecondary}
          testID="input.tags.search"
        />
        {searchQuery ? (
          <TouchableOpacity
            onPress={() => setSearchQuery('')}
            accessibilityRole="button"
            accessibilityLabel="清空搜索"
            testID="action.tags.clearSearch"
          >
            <Icon name="close" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.toolbar}>
        <Text style={[styles.countText, { color: colors.textSecondary }]}>
          {`${tags.length} 个标签`}
        </Text>
        <TouchableOpacity
          style={[styles.createButton, { backgroundColor: colors.primary }]}
          onPress={openCreate}
          accessibilityRole="button"
          accessibilityLabel="新建标签"
          testID="action.tags.create"
        >
          <Icon name="add" size={18} color="#FFFFFF" />
          <Text style={styles.createButtonText}>新建标签</Text>
        </TouchableOpacity>
      </View>

      {isLoading ? (
        /* NA-UX-11：标签目录是长列表，首屏用结构骨架代替居中转圈 */
        <ListSkeleton
          rows={6}
          colors={colors}
          accessibilityLabel="正在加载标签"
          testID="state.tags.loading"
        />
      ) : error ? (
        <View style={styles.center} testID="state.tags.error">
          <Icon name="error-outline" size={48} color={colors.error || '#DC2626'} />
          <Text style={[styles.stateText, { color: colors.textSecondary }]}>{error}</Text>
          <TouchableOpacity
            style={[styles.retryButton, { borderColor: colors.primary }]}
            onPress={() => setReloadToken(token => token + 1)}
            accessibilityRole="button"
            accessibilityLabel="重试加载标签"
            testID="action.tags.retry"
          >
            <Text style={[styles.retryText, { color: colors.primary }]}>重试</Text>
          </TouchableOpacity>
        </View>
      ) : filteredTags.length === 0 ? (
        <View style={styles.center} testID="state.tags.empty">
          <Icon name="label-off" size={48} color={colors.textSecondary} />
          <Text style={[styles.stateText, { color: colors.textSecondary }]}>
            {searchQuery ? '没有匹配的标签' : '还没有标签，创建后可在笔记编辑器里使用'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filteredTags}
          renderItem={renderTag}
          keyExtractor={item => String(item.id || item.name)}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
        />
      )}

      <Modal
        visible={showCreate}
        transparent
        animationType={modalAnimationType('fade')}
        onRequestClose={() => setShowCreate(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>新建标签</Text>
            <TextInput
              style={[
                styles.modalInput,
                { color: colors.text, borderColor: colors.border, backgroundColor: colors.background },
              ]}
              value={newTagName}
              onChangeText={setNewTagName}
              placeholder="例如：工作、灵感"
              placeholderTextColor={colors.textSecondary}
              autoFocus
              maxLength={50}
              testID="input.tags.name"
            />
            <Text style={[styles.parentLabel, { color: colors.textSecondary }]}>
              父标签（可选）
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.parentOptions}
              testID="input.tags.parent"
            >
              <TouchableOpacity
                style={[
                  styles.parentChip,
                  {
                    borderColor: parentTagId ? colors.border : colors.primary,
                    backgroundColor: parentTagId ? colors.background : colors.primary + '18',
                  },
                ]}
                onPress={() => setParentTagId(null)}
                accessibilityRole="button"
                accessibilityLabel="设为顶级标签"
                accessibilityState={{ selected: !parentTagId }}
                testID="action.tags.parent.none"
              >
                <Text
                  style={{
                    color: parentTagId ? colors.textSecondary : colors.primary,
                    fontSize: 13,
                  }}
                >
                  无（顶级）
                </Text>
              </TouchableOpacity>
              {parentOptions.map(option => {
                const selected = parentTagId === option.id;
                return (
                  <TouchableOpacity
                    key={`parent-${option.id}`}
                    style={[
                      styles.parentChip,
                      {
                        borderColor: selected ? colors.primary : colors.border,
                        backgroundColor: selected ? colors.primary + '18' : colors.background,
                      },
                    ]}
                    onPress={() => setParentTagId(option.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`父标签 ${option.name}`}
                    accessibilityState={{ selected }}
                    testID={`action.tags.parent.${option.id}`}
                  >
                    <Text
                      style={{
                        color: selected ? colors.primary : colors.text,
                        fontSize: 13,
                      }}
                    >
                      {option.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalButton, { borderColor: colors.border }]}
                onPress={() => {
                  setShowCreate(false);
                  setNewTagName('');
                  setParentTagId(null);
                }}
                disabled={isCreating}
                accessibilityRole="button"
                accessibilityLabel="取消新建标签"
                testID="action.tags.cancel"
              >
                <Text style={[styles.modalButtonText, { color: colors.textSecondary }]}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalButton, { backgroundColor: colors.primary, borderColor: colors.primary }]}
                onPress={handleCreate}
                disabled={isCreating}
                accessibilityRole="button"
                accessibilityLabel="确认新建标签"
                accessibilityState={{ disabled: isCreating, busy: isCreating }}
                testID="action.tags.submit"
              >
                {isCreating ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={[styles.modalButtonText, { color: '#FFFFFF' }]}>创建</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    container: { flex: 1 },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 16,
      marginTop: 12,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
    },
    searchInput: { flex: 1, paddingVertical: 10, marginLeft: 8 },
    toolbar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    countText: { fontSize: 13 },
    createButton: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 18,
    },
    createButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', marginLeft: 4 },
    listContent: { paddingHorizontal: 16, paddingBottom: 24 },
    tagRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      marginBottom: 8,
    },
    tagColor: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    tagInfo: { flex: 1 },
    tagName: { fontSize: 15, fontWeight: '600' },
    tagMeta: { fontSize: 12, marginTop: 2 },
    deleteButton: { padding: 8 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
    stateText: { marginTop: 12, fontSize: 14, textAlign: 'center' },
    retryButton: {
      marginTop: 16,
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 20,
      borderWidth: 1,
    },
    retryText: { fontSize: 14, fontWeight: '600' },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    modalCard: { width: '100%', maxWidth: 420, borderRadius: 14, padding: 20 },
    modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 16 },
    modalInput: {
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
    },
    parentLabel: {
      fontSize: 12,
      marginTop: 12,
      marginBottom: 6,
    },
    parentOptions: {
      paddingBottom: 4,
    },
    parentChip: {
      borderWidth: 1,
      borderRadius: 14,
      paddingHorizontal: 10,
      paddingVertical: 6,
      marginRight: 8,
    },
    modalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 16 },
    modalButton: {
      minWidth: 88,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 10,
      borderWidth: 1,
      marginLeft: 8,
    },
    modalButtonText: { fontSize: 14, fontWeight: '600' },
  });

export default TagScreen;
