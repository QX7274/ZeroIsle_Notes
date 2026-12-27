/**
 * Markdown Editor Integration Component
 * Provides a complete markdown editing solution with real-time preview
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Text,
  Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import EnhancedMarkdownEditor from './EnhancedMarkdownEditor';

/**
 * Markdown Editor Integration Component
 * @param {string} value - Current markdown content
 * @param {function} onChange - Content change callback
 * @param {object} style - Custom styles
 * @param {boolean} readOnly - Whether editor is read-only
 * @param {string} placeholder - Placeholder text
 * @param {boolean} showPreview - Whether to show preview
 * @param {string} viewMode - Initial view mode ('split', 'editor', 'preview')
 * @param {boolean} enableFullscreen - Allow fullscreen editing
 * @param {function} onSave - Save callback
 * @param {function} onCancel - Cancel callback
 * @param {function} onSelectionChange - Selection callback (selection, text)，供协作光标上报
 */
const MarkdownEditorIntegration = ({
  value = '',
  onChange,
  style,
  readOnly = false,
  placeholder = '开始输入 Markdown 内容...',
  showPreview = true,
  viewMode = 'split',
  enableFullscreen = true,
  onSave,
  onCancel,
  onWikiLinkPress,
  onOpenWikiLinkSearch,
  onBlockReferencePress,
  onOpenBlockReferenceSearch,
  onSelectionChange,
  revealSelection,
  remoteCursors,
  remoteSelections,
  remoteCollaborators,
  selfName,
}) => {
  const { theme } = useTheme();
  const { colors, dimensions } = theme;
  const insets = useSafeAreaInsets();

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentContent, setCurrentContent] = useState(value);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // 最近一次“由本组件发出”的内容。父组件把同值回传时不算外部变化；
  // 只有父组件写入不同值（版本恢复/撤销/加载另一篇）才覆盖编辑器。
  const lastEmittedRef = useRef(value);

  useEffect(() => {
    if (value === lastEmittedRef.current) {
      return;
    }
    lastEmittedRef.current = value;
    setCurrentContent(value);
    setHasUnsavedChanges(false);
  }, [value]);

  // Handle content change
  const handleContentChange = useCallback((newContent) => {
    lastEmittedRef.current = newContent;
    setCurrentContent(newContent);
    setHasUnsavedChanges(newContent !== value);

    if (onChange) {
      onChange(newContent);
    }
  }, [value, onChange]);

  // Handle save
  // NA-EDIT-21：必须等待父组件的保存结果再清脏。父组件返回 false 或抛错时
  // 保留「未保存」状态，避免界面显示已保存、实际写入失败。
  const handleSave = useCallback(async () => {
    if (!onSave || isSaving) {
      return;
    }
    const snapshot = currentContent;
    setIsSaving(true);
    try {
      const result = await onSave(snapshot);
      if (result === false) {
        return;
      }
      setHasUnsavedChanges(false);
    } catch (error) {
      // 保存失败由父组件展示错误；这里只保留脏状态，等待重试。
    } finally {
      setIsSaving(false);
    }
  }, [currentContent, isSaving, onSave]);

  // Handle cancel
  const handleCancel = useCallback(() => {
    if (hasUnsavedChanges) {
      Alert.alert(
        '未保存的更改',
        '您有未保存的更改，确定要取消吗？',
        [
          { text: '继续编辑', style: 'cancel' },
          {
            text: '放弃更改',
            style: 'destructive',
            onPress: () => {
              setCurrentContent(value);
              setHasUnsavedChanges(false);
              if (onCancel) {
                onCancel();
              }
            },
          },
        ]
      );
    } else {
      if (onCancel) {
        onCancel();
      }
    }
  }, [hasUnsavedChanges, value, onCancel]);

  // Toggle fullscreen mode
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(!isFullscreen);
  }, [isFullscreen]);

  // Choose editor component based on performance mode
  const styles = getStyles(colors, dimensions);

  // Render action buttons
  const ActionButtons = useMemo(() => (
    <View style={styles.actionButtons}>
      {enableFullscreen && (
        <TouchableOpacity
          style={styles.actionButton}
          onPress={toggleFullscreen}
          accessibilityRole="button"
          accessibilityLabel={isFullscreen ? '退出全屏编辑' : '进入全屏编辑'}
          testID="action.markdownEditor.fullscreen"
        >
          <Icon
            name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'}
            size={20}
            color={colors.text}
          />
        </TouchableOpacity>
      )}

      {onSave && (
        <TouchableOpacity
          style={[styles.actionButton, hasUnsavedChanges && styles.saveButton]}
          onPress={handleSave}
          disabled={!hasUnsavedChanges || isSaving}
          accessibilityRole="button"
          accessibilityLabel="保存 Markdown 编辑内容"
          accessibilityState={{
            disabled: !hasUnsavedChanges || isSaving,
            busy: isSaving,
          }}
          testID="action.markdownEditor.save"
        >
          <Icon
            name="save"
            size={20}
            color={hasUnsavedChanges ? '#FFFFFF' : colors.textSecondary}
          />
        </TouchableOpacity>
      )}

      {onCancel && (
        <TouchableOpacity
          style={styles.actionButton}
          onPress={handleCancel}
          accessibilityRole="button"
          accessibilityLabel="取消 Markdown 编辑"
          testID="action.markdownEditor.cancel"
        >
          <Icon name="close" size={20} color={colors.text} />
        </TouchableOpacity>
      )}
    </View>
  ), [
    enableFullscreen, isFullscreen, toggleFullscreen, colors,
    onSave, handleSave, hasUnsavedChanges, isSaving,
    onCancel, handleCancel, styles,
  ]);

  // Render editor content
  // NA-EDIT-10/12：统一使用 EnhancedMarkdownEditor（单个 multiline TextInput +
  // MarkdownToolbar）。此前的分块编辑器忽略只读/预览等 props，且逐行输入在
  // 中文输入法、粘贴多行与跨行光标下体验差，已删除，避免两条编辑器分叉。
  const EditorContent = useMemo(() => {
    return (
      <View style={styles.editorContainer}>
        <EnhancedMarkdownEditor
          value={currentContent}
          onChange={handleContentChange}
          readOnly={readOnly}
          placeholder={placeholder}
          showPreview={showPreview}
          viewMode={viewMode}
          style={styles.editor}
          onWikiLinkPress={onWikiLinkPress}
          onOpenWikiLinkSearch={onOpenWikiLinkSearch}
          onBlockReferencePress={onBlockReferencePress}
          onOpenBlockReferenceSearch={onOpenBlockReferenceSearch}
          onSelectionChange={onSelectionChange}
          revealSelection={revealSelection}
          remoteCursors={remoteCursors}
          remoteSelections={remoteSelections}
          remoteCollaborators={remoteCollaborators}
          selfName={selfName}
        />
      </View>
    );
  }, [
    currentContent, handleContentChange, readOnly,
    placeholder, showPreview, viewMode, styles, onWikiLinkPress, onOpenWikiLinkSearch, onBlockReferencePress, onOpenBlockReferenceSearch,
    onSelectionChange, revealSelection, remoteCursors, remoteSelections, remoteCollaborators, selfName,
  ]);

  // Render in fullscreen modal if enabled
  if (isFullscreen) {
    return (
      <Modal
        visible={true}
        animationType={modalAnimationType('slide')}
        presentationStyle="fullScreen"
        onRequestClose={toggleFullscreen}
      >
        <View style={styles.fullscreenContainer}>
          <View
            style={[
              styles.fullscreenHeader,
              // 刘海屏用真实状态栏高度；测试/无 Provider（insets=0）回落旧 50。
              { paddingTop: Math.max(insets?.top || 0, 50) },
            ]}
            testID="state.markdownEditor.fullscreen"
          >
            <Text style={styles.fullscreenTitle}>Markdown 编辑器</Text>
            {ActionButtons}
          </View>
          {EditorContent}
        </View>
      </Modal>
    );
  }

  // Render inline editor
  return (
    <View style={[styles.container, style]}>
      {(enableFullscreen || onSave || onCancel) && (
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            {hasUnsavedChanges && (
              <View style={styles.unsavedIndicator}>
                <Icon name="fiber-manual-record" size={8} color={colors.warning || '#FF9500'} />
                <Text style={styles.unsavedText}>未保存</Text>
              </View>
            )}
          </View>
          {ActionButtons}
        </View>
      )}
      {EditorContent}
    </View>
  );
};

// Styles
const getStyles = (colors, dimensions) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: 8,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headerLeft: {
    flex: 1,
  },
  unsavedIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  unsavedText: {
    marginLeft: 4,
    fontSize: 12,
    color: colors.warning || '#FF9500',
    fontWeight: '500',
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    padding: 8,
    marginLeft: 4,
    borderRadius: 6,
    backgroundColor: colors.background,
  },
  saveButton: {
    backgroundColor: colors.primary,
  },
  editorContainer: {
    flex: 1,
  },
  editor: {
    flex: 1,
  },
  fullscreenContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  fullscreenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
    paddingTop: 50, // Account for status bar
  },
  fullscreenTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
  },
});

export default MarkdownEditorIntegration;
