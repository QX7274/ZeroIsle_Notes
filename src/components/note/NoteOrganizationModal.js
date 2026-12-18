/**
 * 笔记组织面板（NA-ORG-02/07）
 *
 * 编辑器此前没有任何标签/分类 UI：`TagSelector` 全仓零引用，
 * `CategoryPicker` 只在 CategoryEditor 内部使用，`Note.category_id` 没有任何写入入口。
 *
 * 本面板负责：
 * - 标签：复用 TagSelector（本地标签名口径），保存时写 `Note.tags`；
 * - 分类：复用 CategoryPicker，保存时写 `Note.category_id`；
 * - 统一走 notesApi.updateNote，本地落库 + 入离线队列 + 尝试上行（noteUplink 会把
 *   标签名解析为服务端 UUID、把分类 UUID 发给服务端）。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal as RNModal,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  ScrollView,
  Switch,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useDispatch, useSelector } from 'react-redux';
import Button from '../common/Button';
import ModalKeyboardAvoider from '../common/ModalKeyboardAvoider';
import TagSelector from '../common/TagSelector';
import CategoryPicker from '../category/CategoryPicker';
import { useTheme } from '../../context/ThemeContext';
import realmService from '../../services/database/realmService';
import notesApi from '../../services/api/notesApi';
import tagApi from '../../services/api/tagApi';
import { resolveLocalOwnerId } from '../../services/offline/getNotes';
import { getRecoveryStatus } from '../../services/security/noteRecoveryService';
import { buildTagCatalog } from '../../services/notes/tagCatalog';
import { fetchCategories, selectCategories } from '../../redux/slices/categorySlice';

const toTagOption = tag => ({
  id: tag.id != null ? String(tag.id) : tag.name,
  name: tag.name,
  color: tag.color || '#2196F3',
});

const mergeCategories = (serverCategories, localCategories) => {
  const merged = new Map();
  const seenNames = new Set();
  const push = category => {
    if (!category) {
      return;
    }
    const id = category.id != null ? category.id : category._id;
    if (id == null || merged.has(String(id))) {
      return;
    }
    const name = String(category.name || '未命名分类').trim() || '未命名分类';
    // NA-ORG-08：本地旧分类与服务端分类可按名称映射成同一分类，列表里
    // 只保留一个；服务端先入，因此同名时优先展示/选择服务端 UUID。
    if (seenNames.has(name)) {
      return;
    }
    seenNames.add(name);
    merged.set(String(id), {
      ...category,
      id: String(id),
      name,
    });
  };
  (Array.isArray(serverCategories) ? serverCategories : []).forEach(push);
  (Array.isArray(localCategories) ? localCategories : []).forEach(push);
  return Array.from(merged.values()).sort((left, right) =>
    String(left.name).localeCompare(String(right.name), 'zh-CN'),
  );
};

const NoteOrganizationModal = ({
  visible,
  noteId,
  initialTags = [],
  initialCategoryId = null,
  initialIsPublic = false,
  initialIsEncrypted = false,
  onClose,
  onSaved,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const dispatch = useDispatch();
  const serverCategories = useSelector(selectCategories);

  const [selectedTags, setSelectedTags] = useState([]);
  const [availableTags, setAvailableTags] = useState([]);
  const [localCategories, setLocalCategories] = useState([]);
  const [categoryId, setCategoryId] = useState(initialCategoryId || null);
  const [isPublic, setIsPublic] = useState(Boolean(initialIsPublic));
  const [isEncrypted, setIsEncrypted] = useState(Boolean(initialIsEncrypted));
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [isLoadingTags, setIsLoadingTags] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const categories = useMemo(
    () => mergeCategories(serverCategories, localCategories),
    [serverCategories, localCategories],
  );

  const selectedCategory = useMemo(() => {
    const direct = categories.find(item => String(item.id) === String(categoryId));
    if (direct) {
      return direct;
    }
    // 旧笔记的分类 id 是本地 ObjectId；若服务端已有同名分类，合并列表会
    // 只保留服务端 UUID，此时按名称回退，避免把已有分类显示成「未分类」。
    const local = localCategories.find(
      item => String(item.id != null ? item.id : item._id) === String(categoryId),
    );
    if (!local) {
      return null;
    }
    const name = String(local.name || '').trim();
    return (
      categories.find(item => String(item.name || '').trim() === name) || local
    );
  }, [categories, localCategories, categoryId]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const names = (Array.isArray(initialTags) ? initialTags : [])
      .map(name => String(name == null ? '' : name).trim())
      .filter(Boolean);
    setSelectedTags(names.map(name => ({ id: name, name })));
    setCategoryId(initialCategoryId ? String(initialCategoryId) : null);
    setIsPublic(Boolean(initialIsPublic));
    setIsEncrypted(Boolean(initialIsEncrypted));
    setShowCategoryPicker(false);

    let cancelled = false;
    const load = async () => {
      try {
        setIsLoadingTags(true);
        const userId = String(await resolveLocalOwnerId());
        const realm = await realmService.getRealm();
        const catalog = buildTagCatalog(realm, userId);
        if (!cancelled) {
          setAvailableTags(catalog.map(toTagOption));
        }
      } catch (error) {
        console.warn('NoteOrganizationModal: 读取本地标签失败', error);
      } finally {
        if (!cancelled) {
          setIsLoadingTags(false);
        }
      }
    };
    load();

    dispatch(fetchCategories());
    notesApi
      .getNoteCategories()
      .then(response => {
        if (!cancelled) {
          setLocalCategories(Array.isArray(response?.data) ? response.data : []);
        }
      })
      .catch(error => {
        console.warn('NoteOrganizationModal: 读取本地分类失败', error);
      });

    return () => {
      cancelled = true;
    };
    // initialTags 由调用方在打开时传入快照，仅在打开/切换笔记时初始化。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, noteId, initialCategoryId, dispatch]);

  const handleCreateTag = useCallback(async name => {
    const created = await tagApi.createTag({ name });
    const payload = created && created.data ? created.data : created;
    const tag = toTagOption({
      id: payload && (payload.id != null ? payload.id : payload._id),
      name,
      color: payload && payload.color,
    });
    setAvailableTags(prev => {
      if (prev.some(item => item.name === tag.name)) {
        return prev;
      }
      return [...prev, tag].sort((left, right) =>
        left.name.localeCompare(right.name, 'zh-CN'),
      );
    });
    return tag;
  }, []);

  const handleEncryptionToggle = useCallback(
    async nextValue => {
      if (!nextValue) {
        if (initialIsEncrypted) {
          Alert.alert(
            '暂不支持关闭加密',
            '已加密的笔记不能在客户端改回明文，避免误操作把正文泄露到服务器；请等待后续的解密/密钥轮换功能。',
          );
          return;
        }
        setIsEncrypted(false);
        return;
      }
      if (isEncrypted) {
        return;
      }
      try {
        const ownerId = await resolveLocalOwnerId();
        if (!ownerId) {
          Alert.alert('需要先登录', '请先登录账号并准备好笔记密钥与恢复码，再加密笔记。');
          return;
        }
        const status = await getRecoveryStatus({
          userId: String(ownerId),
          scope: String(ownerId),
        });
        if (!status.localKeyPresent || !status.remotePresent || !status.keyMatchesRemote) {
          let message = '请先到「设置 → 安全与隐私 → 笔记加密」生成恢复码并确认保存；没有恢复码时设备丢失将无法恢复加密笔记。';
          if (status.localKeyPresent && status.remotePresent && !status.keyMatchesRemote) {
            message = '本机密钥与服务端恢复记录不一致，请先到「设置 → 安全与隐私 → 笔记加密」确认哪台设备持有正确密钥。';
          } else if (status.remotePresent && !status.localKeyPresent) {
            message = '本设备还没有笔记密钥，请先到「设置 → 安全与隐私 → 笔记加密」输入恢复码恢复密钥。';
          }
          Alert.alert('需要先准备好恢复码', message);
          return;
        }
        setIsEncrypted(true);
        // 加密笔记不能公开分享；服务端也会拒绝 is_public=true 的加密笔记。
        setIsPublic(false);
      } catch (error) {
        Alert.alert(
          '无法启用加密',
          error?.message || '确认本机密钥与恢复码状态失败，请检查网络后重试',
        );
      }
    },
    [initialIsEncrypted, isEncrypted],
  );

  const handleSave = useCallback(async () => {
    if (!noteId) {
      Alert.alert('保存失败', '笔记尚未创建，无法保存标签与分类');
      return;
    }
    const tagNames = selectedTags
      .map(tag => String(tag.name || '').trim())
      .filter(Boolean);

    try {
      setIsSaving(true);
      const encrypted = Boolean(isEncrypted);
      // 显式传 tags（空数组也会清空）；category_id 为 null 表示取消分类。
      await notesApi.updateNote(noteId, {
        tags: tagNames,
        category_id: categoryId ? String(categoryId) : null,
        is_public: encrypted ? false : Boolean(isPublic),
        is_encrypted: encrypted,
        is_synced: false,
      });
      if (onSaved) {
        onSaved({
          tags: tagNames,
          categoryId: categoryId ? String(categoryId) : null,
          isPublic: encrypted ? false : Boolean(isPublic),
          isEncrypted: encrypted,
        });
      }
      if (onClose) {
        onClose();
      }
    } catch (error) {
      console.warn('NoteOrganizationModal: 保存标签/分类失败', error);
      Alert.alert('保存失败', error?.message || '无法保存标签与分类，请稍后重试');
    } finally {
      setIsSaving(false);
    }
  }, [categoryId, isEncrypted, isPublic, noteId, onClose, onSaved, selectedTags]);

  return (
    <>
      <RNModal
        visible={Boolean(visible)}
        transparent
        animationType={modalAnimationType('slide')}
        onRequestClose={onClose}
      >
        <ModalKeyboardAvoider style={styles.overlay} testID="overlay.noteOrganization">
          <View style={[styles.card, { backgroundColor: colors.background }]}>
            <View style={styles.header}>
              <Text style={[styles.title, { color: colors.text }]}>标签与分类</Text>
              <TouchableOpacity
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭标签与分类面板"
                testID="action.noteOrganization.close"
              >
                <Icon name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.body}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={[styles.sectionLabel, { color: colors.text }]}>分类</Text>
              <TouchableOpacity
                style={[styles.categoryRow, { borderColor: colors.border, backgroundColor: colors.card }]}
                onPress={() => setShowCategoryPicker(true)}
                accessibilityRole="button"
                accessibilityLabel="选择笔记分类"
                testID="action.noteOrganization.pickCategory"
              >
                <Icon
                  name={selectedCategory ? selectedCategory.icon || 'folder' : 'folder-open'}
                  size={22}
                  color={selectedCategory ? selectedCategory.color || colors.primary : colors.textSecondary}
                />
                <Text style={[styles.categoryText, { color: colors.text }]} numberOfLines={1}>
                  {selectedCategory ? selectedCategory.name : '未分类'}
                </Text>
                {selectedCategory ? (
                  <TouchableOpacity
                    onPress={() => setCategoryId(null)}
                    accessibilityRole="button"
                    accessibilityLabel="清除笔记分类"
                    testID="action.noteOrganization.clearCategory"
                  >
                    <Icon name="close-circle" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                ) : null}
                <Icon name="chevron-right" size={20} color={colors.textSecondary} />
              </TouchableOpacity>

              <View style={styles.sectionHeader}>
                <Text style={[styles.sectionLabel, { color: colors.text, marginBottom: 0 }]}>加密</Text>
              </View>
              <View
                style={[
                  styles.publicRow,
                  { borderColor: colors.border, backgroundColor: colors.card },
                ]}
              >
                <View style={styles.publicTextWrap}>
                  <Text style={[styles.publicTitle, { color: colors.text }]}>
                    加密笔记
                  </Text>
                  <Text style={[styles.publicHint, { color: colors.textSecondary }]}>
                    保存后标题与正文以密文同步到服务器；需要先在设置中准备笔记密钥/恢复码，且加密笔记不能公开。
                  </Text>
                </View>
                <Switch
                  value={Boolean(isEncrypted)}
                  onValueChange={handleEncryptionToggle}
                  accessibilityRole="switch"
                  accessibilityLabel="加密笔记"
                  testID="switch.noteOrganization.isEncrypted"
                />
              </View>

              <View style={styles.sectionHeader}>
                <Text style={[styles.sectionLabel, { color: colors.text, marginBottom: 0 }]}>公开</Text>
              </View>
              <View
                style={[
                  styles.publicRow,
                  { borderColor: colors.border, backgroundColor: colors.card },
                ]}
              >
                <View style={styles.publicTextWrap}>
                  <Text style={[styles.publicTitle, { color: colors.text }]}>
                    公开笔记
                  </Text>
                  <Text style={[styles.publicHint, { color: colors.textSecondary }]}>
                    公开后任何获得链接的人可只读查看；关闭则仅自己可见。
                  </Text>
                </View>
                <Switch
                  value={Boolean(isPublic) && !isEncrypted}
                  onValueChange={setIsPublic}
                  disabled={Boolean(isEncrypted)}
                  accessibilityRole="switch"
                  accessibilityLabel="公开笔记"
                  testID="switch.noteOrganization.isPublic"
                />
              </View>

              <View style={styles.sectionHeader}>
                <Text style={[styles.sectionLabel, { color: colors.text, marginBottom: 0 }]}>标签</Text>
                {isLoadingTags ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : null}
              </View>
              <TagSelector
                selectedTags={selectedTags}
                availableTags={availableTags}
                onTagsChange={setSelectedTags}
                onCreateTag={handleCreateTag}
                canCreate
              />
            </ScrollView>

            <View style={[styles.footer, { borderTopColor: colors.border }]}>
              <Button
                title="取消"
                type="outline"
                onPress={onClose}
                disabled={isSaving}
                style={styles.footerButton}
              />
              <Button
                title="保存"
                onPress={handleSave}
                loading={isSaving}
                disabled={isSaving}
                style={styles.footerButton}
                testID="action.noteOrganization.save"
              />
            </View>
          </View>
        </ModalKeyboardAvoider>
      </RNModal>

      <CategoryPicker
        visible={showCategoryPicker}
        categories={categories}
        selectedId={categoryId}
        allowNone
        onSelect={id => {
          setCategoryId(id == null ? null : String(id));
          setShowCategoryPicker(false);
        }}
        onCancel={() => setShowCategoryPicker(false)}
      />
    </>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 520,
      maxHeight: '86%',
      borderRadius: 14,
      paddingTop: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      marginBottom: 8,
    },
    title: { fontSize: 18, fontWeight: '700' },
    body: { paddingHorizontal: 16 },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 20,
      marginBottom: 4,
    },
    sectionLabel: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
    categoryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderWidth: 1,
      borderRadius: 10,
    },
    categoryText: { flex: 1, fontSize: 15, marginLeft: 8 },
    publicRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderRadius: 10,
    },
    publicTextWrap: { flex: 1, marginRight: 12 },
    publicTitle: { fontSize: 15, fontWeight: '500' },
    publicHint: { fontSize: 12, marginTop: 2, lineHeight: 17 },
    footer: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      padding: 12,
      borderTopWidth: 1,
    },
    footerButton: { minWidth: 96, marginLeft: 8 },
  });

export default NoteOrganizationModal;
