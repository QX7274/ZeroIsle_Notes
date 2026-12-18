/**
 * 笔记操作面板（长按首页笔记卡片打开）。
 *
 * 用自绘 Modal 代替 Alert 按钮列表：Android Alert 最多三个按钮，
 * 收藏/归档/重命名/导出/删除无法同时放下；这里同时提供稳定的 testID。
 */
import { modalAnimationType } from '../../utils/motion';
import React from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';

const ActionRow = ({ testID, icon, label, color, onPress, disabled = false }) => (
  <TouchableOpacity
    style={[styles.actionRow, disabled && styles.actionRowDisabled]}
    onPress={onPress}
    disabled={disabled}
    testID={testID}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled }}
  >
    <Icon name={icon} size={21} color={color} />
    <Text style={[styles.actionLabel, { color }]}>{label}</Text>
  </TouchableOpacity>
);

const NoteActionsSheet = ({
  visible,
  note,
  colors,
  onClose,
  onToggleFavorite,
  onToggleArchive,
  onTogglePin,
  onOrganize,
  onDuplicate,
  onShowInfo,
  onRename,
  onExport,
  onPrint,
  onDelete,
  showManualOrder = false,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
}) => {
  if (!note) {
    return null;
  }

  const palette = colors || {};
  const noteId = note._id || note.id;
  const isFavorite = note.is_favorite === true;
  const isArchived = note.is_archived === true;
  const isPinned = note.is_pinned === true;
  const textColor = palette.text || '#111111';
  const mutedColor = palette.textSecondary || '#666666';
  const primaryColor = palette.primary || '#2563EB';
  const dangerColor = palette.error || '#DC2626';

  const runAndClose = handler => () => {
    onClose?.();
    handler?.(note);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onClose}
          testID="modal.noteActions.backdrop"
        />
        <View
          style={[styles.sheet, { backgroundColor: palette.card || '#FFFFFF' }]}
          testID="modal.noteActions"
        >
          <View testID={`state.noteActions.noteId.${noteId}`} />
          <View testID={`state.noteActions.favorite.${isFavorite}`} />
          <View testID={`state.noteActions.archived.${isArchived}`} />
          <View testID={`state.noteActions.pinned.${isPinned}`} />
          <Text style={[styles.title, { color: textColor }]} numberOfLines={1}>
            {note.title || note.name || '未命名笔记'}
          </Text>
          <Text style={[styles.subtitle, { color: mutedColor }]}>
            选择操作
          </Text>

          {onTogglePin ? (
            <ActionRow
              testID="action.noteActions.pin"
              icon={isPinned ? 'pin' : 'pin-outline'}
              label={isPinned ? '取消置顶' : '置顶'}
              color="#8B5CF6"
              onPress={runAndClose(onTogglePin)}
            />
          ) : null}
          {showManualOrder ? (
            <>
              <ActionRow
                testID="action.noteActions.moveUp"
                icon="arrow-up-outline"
                label="上移一位"
                color={textColor}
                disabled={!canMoveUp || !onMoveUp}
                onPress={runAndClose(onMoveUp)}
              />
              <ActionRow
                testID="action.noteActions.moveDown"
                icon="arrow-down-outline"
                label="下移一位"
                color={textColor}
                disabled={!canMoveDown || !onMoveDown}
                onPress={runAndClose(onMoveDown)}
              />
            </>
          ) : null}
          <ActionRow
            testID="action.noteActions.favorite"
            icon={isFavorite ? 'star' : 'star-outline'}
            label={isFavorite ? '取消收藏' : '收藏'}
            color="#F59E0B"
            onPress={runAndClose(onToggleFavorite)}
          />
          <ActionRow
            testID="action.noteActions.archive"
            icon={isArchived ? 'archive' : 'archive-outline'}
            label={isArchived ? '取消归档' : '归档'}
            color={primaryColor}
            onPress={runAndClose(onToggleArchive)}
          />
          {onOrganize ? (
            <ActionRow
              testID="action.noteActions.organize"
              icon="pricetags-outline"
              label="标签与分类"
              color="#0EA5E9"
              onPress={runAndClose(onOrganize)}
            />
          ) : null}
          {onRename ? (
            <ActionRow
              testID="action.noteActions.rename"
              icon="create-outline"
              label="重命名"
              color={textColor}
              onPress={runAndClose(onRename)}
            />
          ) : null}
          {onDuplicate ? (
            <ActionRow
              testID="action.noteActions.duplicate"
              icon="copy-outline"
              label="创建副本"
              color={textColor}
              onPress={runAndClose(onDuplicate)}
            />
          ) : null}
          {onShowInfo ? (
            <ActionRow
              testID="action.noteActions.info"
              icon="information-circle-outline"
              label="查看信息"
              color={mutedColor}
              onPress={runAndClose(onShowInfo)}
            />
          ) : null}
          {onPrint ? (
            <ActionRow
              testID="action.noteActions.print"
              icon="print-outline"
              label="打印"
              color={primaryColor}
              onPress={runAndClose(onPrint)}
            />
          ) : null}
          {onExport ? (
            <ActionRow
              testID="action.noteActions.export"
              icon="share-outline"
              label="导出/分享"
              color="#4CAF50"
              onPress={runAndClose(onExport)}
            />
          ) : null}
          {onDelete ? (
            <ActionRow
              testID="action.noteActions.delete"
              icon="trash-outline"
              label="删除"
              color={dangerColor}
              onPress={runAndClose(onDelete)}
            />
          ) : null}
          <ActionRow
            testID="action.noteActions.cancel"
            icon="close-outline"
            label="取消"
            color={mutedColor}
            onPress={onClose}
          />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
    marginBottom: 10,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: 10,
  },
  actionRowDisabled: {
    opacity: 0.4,
  },
  actionLabel: {
    fontSize: 16,
    marginLeft: 14,
  },
});

export default NoteActionsSheet;
