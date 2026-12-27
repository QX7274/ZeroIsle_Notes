/**
 * Enhanced Markdown Editor with Real-time Preview
 * Features:
 * - Split-pane view (editor + preview)
 * - Real-time rendering on input changes
 * - Complete markdown support
 * - Syntax highlighting
 * - Performance optimized with debouncing
 */

import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import {
  Alert,
  Animated,
  View,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Text,
  Dimensions,
  KeyboardAvoidingView,
  Linking,
  Platform,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import AdvancedMarkdownPreview from './AdvancedMarkdownPreview';
import MarkdownToolbar from './MarkdownToolbar';
import useMarkdownPreview from '../../hooks/useMarkdownPreview';
import CollaborativeCursorOverlay from './CollaborativeCursorOverlay';
import {
  applyMarkdownListContinuation,
  normalizeOpenableMarkdownLink,
  toggleMarkdownTask,
} from '../../utils/markdownEditing';

const { width: screenWidth } = Dimensions.get('window');

/**
 * Enhanced Markdown Editor Component
 * @param {string} value - Current markdown content
 * @param {function} onChange - Callback when content changes
 * @param {object} style - Custom styles
 * @param {boolean} readOnly - Whether editor is read-only
 * @param {string} placeholder - Placeholder text
 * @param {boolean} showPreview - Whether to show preview pane
 * @param {string} viewMode - 'split', 'editor', 'preview'
 */
const EnhancedMarkdownEditor = ({
  value = '',
  onChange,
  style,
  readOnly = false,
  placeholder = '开始输入 Markdown 内容...',
  showPreview = true,
  viewMode = 'split',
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

  const [content, setContent] = useState(value);
  const contentRef = useRef(value);
  const [currentViewMode, setCurrentViewMode] = useState(viewMode);
  const [selection, setSelection] = useState({ start: 0, end: 0 });

  const {
    previewContent,
    isUpdating,
    validation,
  } = useMarkdownPreview(content);

  const editorRef = useRef(null);
  // NA-EXT-10：远端光标层跟随 TextInput 滚动，用原生驱动避免滚动时重渲染正文。
  const editorScrollY = useRef(new Animated.Value(0)).current;
  const handleEditorScroll = useMemo(
    () => {
      // 测试环境/某些轻量渲染器只 mock 了 Animated.Value，没有 event；
      // 缺失时退回不处理滚动，不影响正文输入。
      if (typeof Animated?.event !== 'function') {
        return undefined;
      }
      return Animated.event(
        [{nativeEvent: {contentOffset: {y: editorScrollY}}}],
        {useNativeDriver: true},
      );
    },
    [editorScrollY],
  );

  // Handle content change
  const handleContentChange = useCallback((text) => {
    contentRef.current = text;
    setContent(text);
    if (onChange) {
      onChange(text);
    }

    // NA-EDIT-14：只有「在空行/新行输入 ((」才算块引用触发；
    // 正文任意位置以 (( 结尾（如写代码或括号）不再弹搜索框。
    const activeLine = text.slice(text.lastIndexOf('\n') + 1);
    if (activeLine === '((' && onOpenBlockReferenceSearch) {
      onOpenBlockReferenceSearch();
    } else if (activeLine === '[[' && onOpenWikiLinkSearch) {
      // 输入 [[ 触发双链笔记选择器（与块引用一致的触发规则）。
      onOpenWikiLinkSearch();
    }
  }, [onChange, onOpenBlockReferenceSearch, onOpenWikiLinkSearch]);

  const moveSelection = useCallback(nextSelection => {
    setSelection(nextSelection);
    if (editorRef.current && typeof editorRef.current.setNativeProps === 'function') {
      editorRef.current.setNativeProps({selection: nextSelection});
    }
  }, []);

  /**
   * 正文输入优化：回车落在列表/任务/引用行时自动续写标记，
   * 空列表项回车退出列表；非单字符换行（粘贴/删除）保持原样。
   */
  const handleEditorChange = useCallback((text) => {
    const continuation = applyMarkdownListContinuation(contentRef.current, text);
    if (!continuation) {
      handleContentChange(text);
      return;
    }
    handleContentChange(continuation.content);
    const nextSelection = {
      start: continuation.selection,
      end: continuation.selection,
    };
    setSelection(nextSelection);
    setTimeout(() => {
      if (editorRef.current && typeof editorRef.current.setNativeProps === 'function') {
        editorRef.current.setNativeProps({selection: nextSelection});
      }
    }, 0);
  }, [handleContentChange]);

  // Handle markdown insertion from toolbar
  const handleMarkdownInsert = useCallback((before, after = '') => {
    const { start, end } = selection;
    const selectedText = content.substring(start, end);
    const replacement = before + selectedText + after;
    const newContent = content.substring(0, start) + replacement + content.substring(end);

    handleContentChange(newContent);

    // Update selection
    setTimeout(() => {
      const newStart = start + before.length;
      const newEnd = newStart + selectedText.length;
      moveSelection({ start: newStart, end: newEnd });
    }, 100);
  }, [content, selection, handleContentChange, moveSelection]);

  // Handle link press in preview：只允许 http/https/mailto，其余协议明确提示。
  const handleLinkPress = useCallback(url => {
    const safeUrl = normalizeOpenableMarkdownLink(url);
    if (!safeUrl) {
      Alert.alert('无法打开链接', '仅支持打开 http、https 或 mailto 链接。');
      return;
    }
    Promise.resolve(Linking.openURL(safeUrl)).catch(() => {
      Alert.alert('无法打开链接', '系统无法处理该链接，请检查地址是否正确。');
    });
  }, []);

  // Handle task toggle in preview：把勾选结果写回对应任务行并触发保存。
  const handleTaskToggle = useCallback((taskId, checked) => {
    const nextContent = toggleMarkdownTask(contentRef.current, taskId, checked);
    if (nextContent !== contentRef.current) {
      handleContentChange(nextContent);
    }
  }, [handleContentChange]);

  // Handle selection change
  const handleSelectionChange = useCallback((event) => {
    const next = event.nativeEvent.selection;
    setSelection(next);
    // NA-EXT-10：把选区连同当时的正文一起上报，父层不必等下一次渲染
    // 才拿到正确偏移对应的行号/列号。
    if (onSelectionChange) {
      onSelectionChange(next, content);
    }
  }, [content, onSelectionChange]);

  // NA-EDIT-17：查找条请求定位到某个命中时移动光标/选区。
  const handleRequestSelection = useCallback((nextSelection) => {
    setSelection(nextSelection);
    if (editorRef.current && typeof editorRef.current.setNativeProps === 'function') {
      editorRef.current.setNativeProps({selection: nextSelection});
    }
  }, []);

  // 传给工具栏的选区对象附带定位回调，查找/替换共用同一套选区模型。
  const toolbarSelection = useMemo(
    () => ({...selection, onRequestSelection: handleRequestSelection}),
    [selection, handleRequestSelection],
  );

  // Update content when value prop changes
  useEffect(() => {
    if (value !== content) {
      contentRef.current = value;
      setContent(value);
    }
  }, [content, value]);

  // 双链锚点定位：父级传入新的 revealSelection 时移动光标/选区并聚焦，
  // 原生 TextInput 聚焦后会滚动到光标所在行（让 [[笔记#小节]] 能定位到小节）。
  useEffect(() => {
    if (!revealSelection || typeof revealSelection.start !== 'number') {
      return undefined;
    }
    const max = contentRef.current.length;
    const start = Math.max(0, Math.min(max, Math.floor(revealSelection.start)));
    const rawEnd =
      typeof revealSelection.end === 'number' ? Math.floor(revealSelection.end) : start;
    const end = Math.max(start, Math.min(max, rawEnd));
    const nextSelection = { start, end };
    setSelection(nextSelection);
    const applySelection = () => {
      if (!editorRef.current) {
        return;
      }
      if (typeof editorRef.current.focus === 'function') {
        editorRef.current.focus();
      }
      if (typeof editorRef.current.setNativeProps === 'function') {
        editorRef.current.setNativeProps({ selection: nextSelection });
      }
    };
    applySelection();
    const timer = setTimeout(applySelection, 120);
    return () => clearTimeout(timer);
  }, [revealSelection]);

  // NA-EDIT-16：底部字数状态栏。正文规模不大时直接同步计算，
  // 避免依赖预览 hook 的防抖（预览比字数慢 300ms+）。
  const stats = useMemo(() => {
    const characters = content.length;
    const lines = content ? content.split('\n').length : 0;
    // 中文按字计、英文按词计：先去掉空白与纯标点，再按 CJK 字符与拉丁词分段。
    const trimmed = content.trim();
    const cjkCount = (trimmed.match(/[一-鿿㐀-䶿]/g) || []).length;
    const latinWords = trimmed
      .replace(/[一-鿿㐀-䶿]/g, ' ')
      .split(/\s+/)
      .filter(word => /[A-Za-z0-9]/.test(word)).length;
    const words = cjkCount + latinWords;
    // 中文阅读速度约 300 字/分钟，下限 1 分钟；空内容不显示时长。
    const readingMinutes = words > 0 ? Math.max(1, Math.round(words / 300)) : 0;
    return {characters, lines, words, readingMinutes};
  }, [content]);

  const styles = getStyles(colors, dimensions);

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, style]}
    >
      {/* Enhanced Toolbar */}
      {!readOnly && (
        <View testID="toolbar.markdownEditor.format">
          <MarkdownToolbar
            onInsert={handleMarkdownInsert}
            onReplaceContent={handleContentChange}
            selection={toolbarSelection}
            content={content}
            disabled={readOnly}
          />
        </View>
      )}

      {/* View Mode Toggle */}
      {showPreview && (
        <View style={styles.viewModeContainer}>
          <View style={styles.viewModeToggle}>
            <TouchableOpacity
              style={[styles.toggleButton, currentViewMode === 'editor' && styles.activeToggle]}
              onPress={() => setCurrentViewMode('editor')}
            >
              <Icon name="edit" size={16} color={currentViewMode === 'editor' ? colors.primary : colors.text} />
              <Text style={[styles.toggleText, currentViewMode === 'editor' && styles.activeToggleText]}>编辑</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toggleButton, currentViewMode === 'split' && styles.activeToggle]}
              onPress={() => setCurrentViewMode('split')}
            >
              <Icon name="view-column" size={16} color={currentViewMode === 'split' ? colors.primary : colors.text} />
              <Text style={[styles.toggleText, currentViewMode === 'split' && styles.activeToggleText]}>分屏</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.toggleButton, currentViewMode === 'preview' && styles.activeToggle]}
              onPress={() => setCurrentViewMode('preview')}
            >
              <Icon name="visibility" size={16} color={currentViewMode === 'preview' ? colors.primary : colors.text} />
              <Text style={[styles.toggleText, currentViewMode === 'preview' && styles.activeToggleText]}>预览</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Content Area */}
      <View style={styles.contentContainer}>
        {/* Editor Pane */}
        {(currentViewMode === 'editor' || currentViewMode === 'split') && (
          <View style={[
            styles.editorPane,
            currentViewMode === 'split' && styles.splitPane,
          ]}>
            <TextInput
              ref={editorRef}
              style={styles.editor}
              value={content}
              onChangeText={handleEditorChange}
              onSelectionChange={handleSelectionChange}
              multiline
              textAlignVertical="top"
              placeholder={placeholder}
              placeholderTextColor={colors.textSecondary}
              editable={!readOnly}
              scrollEnabled={true}
              onScroll={handleEditorScroll}
              scrollEventThrottle={16}
              accessibilityLabel="Markdown 正文"
              testID="input.markdownEditor.content"
            />
            <CollaborativeCursorOverlay
              content={content}
              cursors={remoteCursors}
              selections={remoteSelections}
              collaborators={remoteCollaborators}
              selfName={selfName}
              textStyle={styles.editor}
              scrollY={editorScrollY}
            />
          </View>
        )}

        {/* Preview Pane */}
        {(currentViewMode === 'preview' || currentViewMode === 'split') && showPreview && (
          <View style={[
            styles.previewPane,
            currentViewMode === 'split' && styles.splitPane,
          ]}>
            <AdvancedMarkdownPreview
              content={content}
              style={styles.preview}
              scrollEnabled={true}
              onLinkPress={handleLinkPress}
              onTaskToggle={handleTaskToggle}
              onWikiLinkPress={onWikiLinkPress}
              onBlockReferencePress={onBlockReferencePress}
              enableMath={true}
              enableSyntaxHighlighting={true}
            />
          </View>
        )}
      </View>

      {/* NA-EDIT-16：字数 / 阅读时长状态栏 */}
      {!readOnly && (
        <View style={styles.statusBar} testID="state.markdownEditor.stats">
          <Text style={styles.statusText} testID="state.markdownEditor.stats.text">
            {stats.characters} 字符 · {stats.lines} 行 · {stats.words} 字
            {stats.readingMinutes > 0 ? ` · 约 ${stats.readingMinutes} 分钟` : ''}
          </Text>
          {isUpdating ? (
            <Text style={styles.statusHint}>预览更新中…</Text>
          ) : null}
        </View>
      )}
    </KeyboardAvoidingView>
  );
};

// Styles function
const getStyles = (colors, dimensions) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  viewModeContainer: {
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  viewModeToggle: {
    flexDirection: 'row',
    backgroundColor: colors.background,
    borderRadius: 8,
    padding: 2,
  },
  toggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 6,
    marginHorizontal: 2,
  },
  activeToggle: {
    backgroundColor: colors.primary,
  },
  toggleText: {
    marginLeft: 4,
    fontSize: 12,
    color: colors.text,
    fontWeight: '500',
  },
  activeToggleText: {
    color: '#FFFFFF',
  },
  contentContainer: {
    flex: 1,
    flexDirection: 'row',
  },
  editorPane: {
    flex: 1,
    backgroundColor: colors.background,
  },
  previewPane: {
    flex: 1,
    backgroundColor: colors.background,
  },
  splitPane: {
    borderRightWidth: 0.5,
    borderRightColor: colors.border,
  },
  editor: {
    flex: 1,
    padding: 16,
    fontSize: 16,
    color: colors.text,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    lineHeight: 24,
  },
  preview: {
    flex: 1,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  statusText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  statusHint: {
    fontSize: 12,
    color: colors.textSecondary,
  },
});

export default EnhancedMarkdownEditor;
