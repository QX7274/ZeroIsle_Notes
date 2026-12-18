/**
 * 移动笔记到分类弹窗（NA-ORG-17）
 *
 * 先选源分类并加载其笔记，再勾选笔记与目标分类；确认后由上层调用
 * categoryApi.moveNotesToCategory。源分类不能作为目标。
 */

import { modalAnimationType } from '../../utils/motion';
import React, {useEffect, useState} from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {Text} from '../common/Typography';
import {useTheme} from '../../context/ThemeContext';

const getId = item => item?.id || item?._id;

const getName = item => item?.name || item?.title || '未命名';

const MoveNotesModal = ({
  visible,
  categories = [],
  busy = false,
  onCancel,
  onLoadNotes,
  onConfirm,
}) => {
  const {colors} = useTheme();
  const [sourceId, setSourceId] = useState(null);
  const [targetId, setTargetId] = useState(null);
  const [notes, setNotes] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    if (visible) {
      setSourceId(null);
      setTargetId(null);
      setNotes([]);
      setSelectedIds([]);
      setLoadError(null);
    }
  }, [visible]);

  const validCategories = (Array.isArray(categories) ? categories : []).filter(
    category => getId(category),
  );
  const targetOptions = validCategories.filter(
    category => getId(category) !== sourceId,
  );
  const canConfirm = Boolean(
    sourceId && targetId && selectedIds.length > 0 && !busy && !loadingNotes,
  );

  const handleSelectSource = async nextSourceId => {
    setSourceId(nextSourceId);
    setTargetId(null);
    setNotes([]);
    setSelectedIds([]);
    setLoadError(null);
    setLoadingNotes(true);
    try {
      const loaded = await onLoadNotes?.(nextSourceId);
      setNotes(Array.isArray(loaded) ? loaded : []);
    } catch (loadNotesError) {
      setLoadError(loadNotesError?.message || '加载分类笔记失败');
    } finally {
      setLoadingNotes(false);
    }
  };

  const toggleNote = noteId => {
    setSelectedIds(prev =>
      prev.includes(noteId)
        ? prev.filter(id => id !== noteId)
        : [...prev, noteId],
    );
  };

  const renderCategoryChip = (category, kind) => {
    const categoryId = getId(category);
    const selected = kind === 'source' ? sourceId === categoryId : targetId === categoryId;
    return (
      <TouchableOpacity
        key={`${kind}-${categoryId}`}
        style={[
          styles.chip,
          {backgroundColor: colors.card, borderColor: colors.border},
          selected && {borderColor: colors.primary},
        ]}
        onPress={() =>
          kind === 'source'
            ? handleSelectSource(categoryId)
            : setTargetId(categoryId)
        }
        accessibilityRole="button"
        accessibilityLabel={`${kind === 'source' ? '源分类' : '目标分类'}：${getName(category)}`}
        accessibilityState={{selected}}
        testID={`option.category.moveNotes.${kind}.${categoryId}`}
      >
        <Text
          variant="caption"
          numberOfLines={1}
          style={{color: selected ? colors.primary : colors.text}}
        >
          {getName(category)}
        </Text>
      </TouchableOpacity>
    );
  };

  const renderNoteRow = note => {
    const noteId = getId(note);
    const selected = selectedIds.includes(noteId);
    return (
      <TouchableOpacity
        key={noteId}
        style={[styles.noteRow, {backgroundColor: colors.card}]}
        onPress={() => toggleNote(noteId)}
        accessibilityRole="checkbox"
        accessibilityLabel={`笔记：${getName(note)}`}
        accessibilityState={{checked: selected}}
        testID={`item.category.moveNotes.note.${noteId}`}
      >
        <Icon
          name={selected ? 'check-box' : 'check-box-outline-blank'}
          size={22}
          color={selected ? colors.primary : colors.textSecondary}
        />
        <Text variant="body" numberOfLines={1} style={styles.noteTitle}>
          {getName(note)}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType={modalAnimationType('slide')}
      onRequestClose={onCancel}
    >
      <View style={styles.backdrop}>
        <View
          style={[styles.sheet, {backgroundColor: colors.background}]}
          testID="modal.category.moveNotes"
        >
          <View style={styles.header}>
            <Text variant="h3">移动笔记</Text>
            <TouchableOpacity
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="关闭移动笔记"
              testID="action.category.moveNotes.cancel"
            >
              <Icon name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          <Text variant="caption" style={[styles.hint, {color: colors.textSecondary}]}>
            先选择源分类并勾选要移动的笔记，再选择目标分类。
          </Text>

          <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
            <Text variant="body" style={styles.sectionTitle}>源分类</Text>
            <View style={styles.chipRow}>
              {validCategories.map(category =>
                renderCategoryChip(category, 'source'),
              )}
            </View>

            <Text variant="body" style={[styles.sectionTitle, styles.sectionSpaced]}>
              选择笔记
            </Text>
            {loadingNotes ? (
              <Text variant="caption" style={{color: colors.textSecondary}}>
                正在加载笔记...
              </Text>
            ) : loadError ? (
              <Text variant="caption" style={{color: colors.error}}>
                {loadError}
              </Text>
            ) : !sourceId ? (
              <Text variant="caption" style={{color: colors.textSecondary}}>
                请先选择源分类
              </Text>
            ) : notes.length === 0 ? (
              <Text variant="caption" style={{color: colors.textSecondary}}>
                该分类下暂无笔记
              </Text>
            ) : (
              notes.map(renderNoteRow)
            )}

            <Text variant="body" style={[styles.sectionTitle, styles.sectionSpaced]}>
              目标分类
            </Text>
            <View style={styles.chipRow}>
              {targetOptions.length > 0 ? (
                targetOptions.map(category =>
                  renderCategoryChip(category, 'target'),
                )
              ) : (
                <Text variant="caption" style={{color: colors.textSecondary}}>
                  请先选择源分类
                </Text>
              )}
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.cancelButton, {borderColor: colors.border}]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="取消移动笔记"
              testID="action.category.moveNotes.dismiss"
            >
              <Text variant="body" style={{color: colors.textSecondary}}>
                取消
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.confirmButton,
                {backgroundColor: canConfirm ? colors.primary : colors.border},
              ]}
              onPress={() => {
                if (canConfirm) {
                  onConfirm?.({targetId, noteIds: selectedIds});
                }
              }}
              disabled={!canConfirm}
              accessibilityRole="button"
              accessibilityLabel="确认移动笔记"
              accessibilityState={{disabled: !canConfirm}}
              testID="action.category.moveNotes.confirm"
            >
              <Text variant="body" style={{color: colors.onPrimary || '#FFFFFF'}}>
                {busy ? '移动中...' : `移动 ${selectedIds.length} 条`}
              </Text>
            </TouchableOpacity>
          </View>

          <View testID={`state.category.moveNotes.source.${sourceId || 'none'}`} />
          <View testID={`state.category.moveNotes.target.${targetId || 'none'}`} />
          <View testID={`state.category.moveNotes.notes.${notes.length}`} />
          <View testID={`state.category.moveNotes.selected.${selectedIds.length}`} />
          <View testID={`state.category.moveNotes.ready.${canConfirm ? 'true' : 'false'}`} />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    maxHeight: '88%',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  hint: {
    paddingHorizontal: 20,
    marginTop: 8,
  },
  content: {
    paddingHorizontal: 20,
    marginTop: 12,
  },
  sectionTitle: {
    fontWeight: '600',
    marginBottom: 8,
  },
  sectionSpaced: {
    marginTop: 20,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    marginRight: 8,
    marginBottom: 8,
    maxWidth: '45%',
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 10,
    marginBottom: 8,
  },
  noteTitle: {
    flex: 1,
    marginLeft: 10,
  },
  footer: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  cancelButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginRight: 12,
  },
  confirmButton: {
    flex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 10,
  },
});

export default MoveNotesModal;
