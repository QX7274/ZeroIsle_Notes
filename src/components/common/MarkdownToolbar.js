/**
 * Advanced Markdown Toolbar Component
 * Provides comprehensive formatting tools for markdown editing
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Text,
  ScrollView,
  Modal,
  TextInput,
  Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { getActiveFormats } from '../../utils/editorUtils';

/**
 * Markdown Toolbar Component
 * @param {function} onInsert - Callback for inserting markdown
 * @param {object} selection - Current text selection
 * @param {string} content - Current editor content
 * @param {boolean} disabled - Whether toolbar is disabled
 */
const MarkdownToolbar = ({
  onInsert,
  onReplaceContent,
  selection = { start: 0, end: 0 },
  content = '',
  disabled = false,
}) => {
  const { theme } = useTheme();
  const { colors, dimensions } = theme;

  const [showLinkModal, setShowLinkModal] = useState(false);
  const [showImageModal, setShowImageModal] = useState(false);
  const [showTableModal, setShowTableModal] = useState(false);
  const [linkText, setLinkText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [imageAlt, setImageAlt] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [showHeaderOptions, setShowHeaderOptions] = useState(false);
  // NA-EDIT-17：查找/替换条。命中次数实时显示，替换一次后按原位置继续查找。
  const [showFindBar, setShowFindBar] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [findCursor, setFindCursor] = useState(0);

  // Get selected text
  const getSelectedText = useCallback(() => {
    return content.substring(selection.start, selection.end);
  }, [content, selection]);

  // Basic formatting actions
  const activeFormats = getActiveFormats(content, selection);

  // Basic formatting actions
  const formatActions = [
    {
      icon: 'format-bold',
      title: '粗体',
      action: () => onInsert('**', '**'),
      shortcut: 'Ctrl+B',
      key: 'bold',
    },
    {
      icon: 'format-italic',
      title: '斜体',
      action: () => onInsert('*', '*'),
      shortcut: 'Ctrl+I',
      key: 'italic',
    },
    {
      icon: 'format-strikethrough',
      title: '删除线',
      action: () => onInsert('~~', '~~'),
      shortcut: 'Ctrl+Shift+X',
      key: 'strikethrough',
    },
    {
      icon: 'format-underlined',
      title: '下划线',
      action: () => onInsert('__', '__'),
      shortcut: 'Ctrl+U',
      key: 'underline',
    },
  ];

  // Header actions
  const headerActions = [
    {
      icon: 'title',
      title: 'H1',
      action: () => onInsert('# ', ''),
      level: 1,
    },
    {
      icon: 'title',
      title: 'H2',
      action: () => onInsert('## ', ''),
      level: 2,
    },
    {
      icon: 'title',
      title: 'H3',
      action: () => onInsert('### ', ''),
      level: 3,
    },
    {
      icon: 'title',
      title: 'H4',
      action: () => onInsert('#### ', ''),
      level: 4,
    },
  ];

  // List and structure actions
  const structureActions = [
    {
      icon: 'format-list-bulleted',
      title: '无序列表',
      action: () => insertList('- '),
      key: 'bullet',
    },
    {
      icon: 'format-list-numbered',
      title: '有序列表',
      action: () => insertList('1. '),
      key: 'number',
    },
    {
      icon: 'checklist',
      title: '任务列表',
      action: () => insertList('- [ ] '),
      key: 'task',
    },
    {
      icon: 'format-quote',
      title: '引用',
      action: () => onInsert('> ', ''),
      key: 'quote',
    },
  ];

  // Media and advanced actions
  const advancedActions = [
    {
      icon: 'code',
      title: '行内代码',
      action: () => onInsert('`', '`'),
      key: 'code',
    },
    {
      icon: 'code-block',
      title: '代码块',
      action: () => insertCodeBlock(),
    },
    {
      icon: 'link',
      title: '链接',
      action: () => handleLinkInsert(),
    },
    {
      icon: 'image',
      title: '图片',
      action: () => handleImageInsert(),
    },
    {
      icon: 'table-chart',
      title: '表格',
      action: () => setShowTableModal(true),
    },
    {
      icon: 'horizontal-rule',
      title: '分割线',
      action: () => onInsert('\n---\n', ''),
    },
  ];

  // NA-EDIT-17：统计命中次数（不区分大小写）。
  const findMatches = useCallback((source, needle) => {
    if (!needle) {
      return [];
    }
    const haystack = source.toLowerCase();
    const target = needle.toLowerCase();
    const positions = [];
    let from = 0;
    while (from <= haystack.length) {
      const index = haystack.indexOf(target, from);
      if (index === -1) {
        break;
      }
      positions.push(index);
      from = index + target.length;
    }
    return positions;
  }, []);

  const findPositions = useMemo(
    () => findMatches(content, findText),
    [findMatches, content, findText],
  );

  // 定位到第 n 个命中并把选区交给编辑器（onInsert('', '') 不插入，
  // 仅通过 selection 回调让 EnhancedMarkdownEditor 移动光标）。
  const jumpToMatch = useCallback((index) => {
    if (findPositions.length === 0) {
      return;
    }
    const safeIndex = ((index % findPositions.length) + findPositions.length) % findPositions.length;
    setFindCursor(safeIndex);
    const start = findPositions[safeIndex];
    if (typeof selection.onRequestSelection === 'function') {
      selection.onRequestSelection({ start, end: start + findText.length });
    }
  }, [findPositions, findText, selection]);

  // 替换整篇正文：优先使用显式的 onReplaceContent；旧调用方没有该回调时保留
  // onInsert('', fullContent) 的兼容回退（新编辑器一律走 onReplaceContent，
  // 否则 onInsert 的「按选区插入包裹」语义会把整篇正文重复插入到选区里）。
  const replaceContent = useCallback((nextContent) => {
    if (typeof onReplaceContent === 'function') {
      onReplaceContent(nextContent);
      return;
    }
    onInsert('', nextContent);
  }, [onInsert, onReplaceContent]);

  const replaceCurrent = useCallback(() => {
    if (findPositions.length === 0) {
      return;
    }
    const safeIndex = ((findCursor % findPositions.length) + findPositions.length) % findPositions.length;
    const start = findPositions[safeIndex];
    const nextContent =
      content.slice(0, start) + replaceText + content.slice(start + findText.length);
    // 用替换项长度推进光标，避免替换文本包含查找词时死循环。
    setFindCursor(safeIndex);
    replaceContent(nextContent);
  }, [content, findCursor, findPositions, findText, replaceContent, replaceText]);

  const replaceAll = useCallback(() => {
    if (!findText || findPositions.length === 0) {
      return;
    }
    const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 用函数 replacer 而非字符串：替换文本里的 $&、$1 等不能被当成捕获组展开。
    const nextContent = content.replace(
      new RegExp(escaped, 'gi'),
      () => replaceText,
    );
    setFindCursor(0);
    replaceContent(nextContent);
  }, [content, findPositions.length, findText, replaceContent, replaceText]);

  // 用替换文本替换当前选区（无选区时等价于在光标处插入）。
  // 编辑器优先走 onReplaceContent；旧调用方没有该回调时退回 onInsert 兼容行为。
  const replaceSelectionWith = useCallback((replacementText) => {
    const rawStart = Number(selection && selection.start);
    const rawEnd = Number(selection && selection.end);
    const start = Number.isFinite(rawStart)
      ? Math.max(0, Math.min(content.length, rawStart))
      : 0;
    const end = Number.isFinite(rawEnd)
      ? Math.max(start, Math.min(content.length, rawEnd))
      : start;
    const nextContent =
      content.slice(0, start) + replacementText + content.slice(end);
    if (typeof onReplaceContent === 'function') {
      onReplaceContent(nextContent);
      return;
    }
    onInsert(replacementText, '');
  }, [content, onInsert, onReplaceContent, selection]);

  // Insert list with proper formatting
  const insertList = useCallback((prefix) => {
    const selectedText = getSelectedText();
    if (selectedText) {
      const lines = selectedText.split('\n');
      const formattedLines = lines.map(line => line.trim() ? `${prefix}${line.trim()}` : '');
      replaceSelectionWith(formattedLines.join('\n'));
    } else {
      onInsert(prefix, '');
    }
  }, [getSelectedText, onInsert, replaceSelectionWith]);

  // Insert code block
  const insertCodeBlock = useCallback(() => {
    const selectedText = getSelectedText();
    if (selectedText) {
      onInsert('```\n', '\n```');
    } else {
      onInsert('```javascript\n', '\n```');
    }
  }, [getSelectedText, onInsert]);

  // Handle link insertion
  const handleLinkInsert = useCallback(() => {
    const selectedText = getSelectedText();
    if (selectedText) {
      setLinkText(selectedText);
    }
    setShowLinkModal(true);
  }, [getSelectedText]);

  // Handle image insertion
  const handleImageInsert = useCallback(() => {
    const selectedText = getSelectedText();
    if (selectedText) {
      setImageAlt(selectedText);
    }
    setShowImageModal(true);
  }, [getSelectedText]);

  // Insert link
  const insertLink = useCallback(() => {
    if (!linkUrl.trim()) {
      Alert.alert('错误', '请输入链接地址');
      return;
    }

    const text = linkText.trim() || '链接文本';
    replaceSelectionWith(`[${text}](${linkUrl.trim()})`);

    // Reset modal state
    setLinkText('');
    setLinkUrl('');
    setShowLinkModal(false);
  }, [linkText, linkUrl, replaceSelectionWith]);

  // Insert image
  const insertImage = useCallback(() => {
    if (!imageUrl.trim()) {
      Alert.alert('错误', '请输入图片地址');
      return;
    }

    const alt = imageAlt.trim() || '图片';
    replaceSelectionWith(`![${alt}](${imageUrl.trim()})`);

    // Reset modal state
    setImageAlt('');
    setImageUrl('');
    setShowImageModal(false);
  }, [imageAlt, imageUrl, replaceSelectionWith]);

  // Insert table
  const insertTable = useCallback(() => {
    if (tableRows < 1 || tableCols < 1) {
      Alert.alert('错误', '表格行数和列数必须大于0');
      return;
    }

    let table = '';

    // Header row
    const headerCells = Array(tableCols).fill('标题').map((cell, i) => `${cell}${i + 1}`);
    table += `| ${headerCells.join(' | ')} |\n`;

    // Separator row
    const separators = Array(tableCols).fill('---');
    table += `| ${separators.join(' | ')} |\n`;

    // Data rows
    for (let i = 0; i < tableRows - 1; i++) {
      const dataCells = Array(tableCols).fill('内容');
      table += `| ${dataCells.join(' | ')} |\n`;
    }

    replaceSelectionWith(`\n${table}`);
    setShowTableModal(false);
  }, [tableRows, tableCols, replaceSelectionWith]);

  // Render toolbar button
  const renderToolbarButton = useCallback((action, index) => {
    const isActive = activeFormats.has(action.key);
    return (
      <TouchableOpacity
        key={index}
        style={[styles.toolbarButton, isActive && styles.activeButton, disabled && styles.disabledButton]}
        onPress={action.action}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={action.title}
        accessibilityState={{ selected: isActive, disabled }}
      >
        <Icon
          name={action.icon}
          size={22}
          color={isActive ? colors.primary : (disabled ? colors.textSecondary : colors.text)}
        />
      </TouchableOpacity>
    );
  }, [colors, disabled, styles, activeFormats]);



  const styles = getStyles(colors, dimensions);

  return (
    <View style={styles.container}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Basic formatting */}
        <View style={styles.buttonGroup}>
          {formatActions.map(renderToolbarButton)}
        </View>

        <View style={styles.divider} />

        {/* Headers */}
        <View style={styles.buttonGroup}>
          <TouchableOpacity
            style={[styles.toolbarButton, disabled && styles.disabledButton]}
            onPress={() => setShowHeaderOptions(true)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel="选择标题级别"
            accessibilityState={{ disabled }}
          >
            <Icon name="title" size={22} color={disabled ? colors.textSecondary : colors.text} />
          </TouchableOpacity>
        </View>

        <View style={styles.divider} />

        {/* Lists and structure */}
        <View style={styles.buttonGroup}>
          {structureActions.map(renderToolbarButton)}
        </View>

        <View style={styles.divider} />

        {/* Advanced features */}
        <View style={styles.buttonGroup}>
          {advancedActions.map(renderToolbarButton)}
        </View>

        <View style={styles.divider} />

        {/* NA-EDIT-17：查找/替换入口 */}
        <View style={styles.buttonGroup}>
          <TouchableOpacity
            style={[styles.toolbarButton, showFindBar && styles.activeButton, disabled && styles.disabledButton]}
            onPress={() => setShowFindBar(prev => !prev)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel="查找与替换"
            testID="action.markdownToolbar.find"
          >
            <Icon name="search" size={22} color={showFindBar ? colors.primary : (disabled ? colors.textSecondary : colors.text)} />
          </TouchableOpacity>
        </View>
      </ScrollView>

      {showFindBar ? (
        <View style={styles.findBar} testID="bar.markdownToolbar.find">
          <TextInput
            style={styles.findInput}
            placeholder="查找"
            placeholderTextColor={colors.textSecondary}
            value={findText}
            onChangeText={text => {
              setFindText(text);
              setFindCursor(0);
            }}
            accessibilityLabel="查找内容"
            testID="input.markdownToolbar.find"
          />
          <Text style={styles.findCount} testID="text.markdownToolbar.findCount">
            {findText ? `${findPositions.length > 0 ? findCursor % findPositions.length + 1 : 0}/${findPositions.length}` : '0/0'}
          </Text>
          <TouchableOpacity
            style={styles.findButton}
            onPress={() => jumpToMatch(findCursor - 1)}
            accessibilityRole="button"
            accessibilityLabel="上一个命中"
            testID="action.markdownToolbar.findPrev"
          >
            <Icon name="keyboard-arrow-up" size={20} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.findButton}
            onPress={() => jumpToMatch(findCursor + 1)}
            accessibilityRole="button"
            accessibilityLabel="下一个命中"
            testID="action.markdownToolbar.findNext"
          >
            <Icon name="keyboard-arrow-down" size={20} color={colors.text} />
          </TouchableOpacity>
          <TextInput
            style={styles.findInput}
            placeholder="替换为"
            placeholderTextColor={colors.textSecondary}
            value={replaceText}
            onChangeText={setReplaceText}
            accessibilityLabel="替换内容"
            testID="input.markdownToolbar.replace"
          />
          <TouchableOpacity
            style={styles.findButton}
            onPress={replaceCurrent}
            accessibilityRole="button"
            accessibilityLabel="替换当前命中"
            testID="action.markdownToolbar.replace"
          >
            <Text style={[styles.findActionText, { color: colors.primary }]}>替换</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.findButton}
            onPress={replaceAll}
            accessibilityRole="button"
            accessibilityLabel="替换全部命中"
            testID="action.markdownToolbar.replaceAll"
          >
            <Text style={[styles.findActionText, { color: colors.primary }]}>全部</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.findButton}
            onPress={() => {
              setShowFindBar(false);
              setFindText('');
              setReplaceText('');
              setFindCursor(0);
            }}
            accessibilityRole="button"
            accessibilityLabel="关闭查找条"
            testID="action.markdownToolbar.findClose"
          >
            <Icon name="close" size={20} color={colors.text} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Link Modal */}
      <Modal
        visible={showLinkModal}
        transparent={true}
        animationType={modalAnimationType('fade')}
        onRequestClose={() => setShowLinkModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>插入链接</Text>

            <TextInput
              style={styles.modalInput}
              placeholder="链接文本"
              placeholderTextColor={colors.textSecondary}
              value={linkText}
              onChangeText={setLinkText}
            />

            <TextInput
              style={styles.modalInput}
              placeholder="链接地址 (https://...)"
              placeholderTextColor={colors.textSecondary}
              value={linkUrl}
              onChangeText={setLinkUrl}
              keyboardType="url"
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setShowLinkModal(false)}
              >
                <Text style={styles.cancelButtonText}>取消</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalButton, styles.confirmButton]}
                onPress={insertLink}
                accessibilityRole="button"
                accessibilityLabel="插入链接"
                testID="action.markdownToolbar.linkConfirm"
              >
                <Text style={styles.confirmButtonText}>插入</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Image Modal */}
      <Modal
        visible={showImageModal}
        transparent={true}
        animationType={modalAnimationType('fade')}
        onRequestClose={() => setShowImageModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>插入图片</Text>

            <TextInput
              style={styles.modalInput}
              placeholder="图片描述"
              placeholderTextColor={colors.textSecondary}
              value={imageAlt}
              onChangeText={setImageAlt}
            />

            <TextInput
              style={styles.modalInput}
              placeholder="图片地址 (https://...)"
              placeholderTextColor={colors.textSecondary}
              value={imageUrl}
              onChangeText={setImageUrl}
              keyboardType="url"
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setShowImageModal(false)}
              >
                <Text style={styles.cancelButtonText}>取消</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalButton, styles.confirmButton]}
                onPress={insertImage}
                accessibilityRole="button"
                accessibilityLabel="插入图片"
                testID="action.markdownToolbar.imageConfirm"
              >
                <Text style={styles.confirmButtonText}>插入</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Table Modal */}
      <Modal
        visible={showTableModal}
        transparent={true}
        animationType={modalAnimationType('fade')}
        onRequestClose={() => setShowTableModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>插入表格</Text>

            <View style={styles.tableInputRow}>
              <Text style={styles.tableInputLabel}>行数:</Text>
              <TextInput
                style={styles.tableInput}
                value={tableRows.toString()}
                    onChangeText={(text) => setTableRows(parseInt(text, 10) || 1)}
                keyboardType="numeric"
              />
            </View>

            <View style={styles.tableInputRow}>
              <Text style={styles.tableInputLabel}>列数:</Text>
              <TextInput
                style={styles.tableInput}
                value={tableCols.toString()}
                    onChangeText={(text) => setTableCols(parseInt(text, 10) || 1)}
                keyboardType="numeric"
              />
            </View>

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setShowTableModal(false)}
              >
                <Text style={styles.cancelButtonText}>取消</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalButton, styles.confirmButton]}
                onPress={insertTable}
                accessibilityRole="button"
                accessibilityLabel="插入表格"
                testID="action.markdownToolbar.tableConfirm"
              >
                <Text style={styles.confirmButtonText}>插入</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Header Options Modal */}
      <Modal
        visible={showHeaderOptions}
        transparent={true}
        animationType={modalAnimationType('fade')}
        onRequestClose={() => setShowHeaderOptions(false)}
      >
        <TouchableOpacity style={styles.modalOverlay} onPress={() => setShowHeaderOptions(false)}>
          <View style={styles.headerOptionsContent}>
            {headerActions.map((action, index) => (
              <TouchableOpacity
                key={index}
                style={styles.headerOptionButton}
                onPress={() => {
                  action.action();
                  setShowHeaderOptions(false);
                }}
              >
                <Text style={[styles.headerOptionText, { fontSize: 20 - action.level * 2 }]}>{action.title}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
};

// Styles
const getStyles = (colors, dimensions) => StyleSheet.create({
  container: {
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  scrollContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  // NA-EDIT-17：查找/替换条样式
  findBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 8,
    gap: 6,
  },
  findInput: {
    flex: 1,
    minWidth: 80,
    height: 34,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: 13,
  },
  findCount: {
    fontSize: 12,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  findButton: {
    minWidth: 34,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    backgroundColor: colors.background,
  },
  findActionText: {
    fontSize: 13,
    fontWeight: '600',
  },
  buttonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toolbarButton: {
    padding: 10,
    marginHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  activeButton: {
    backgroundColor: colors.primary + '20',
  },
  disabledButton: {
    opacity: 0.5,
  },
  disabledText: {
    color: colors.textSecondary,
  },
  divider: {
    width: 1,
    height: 20, // Make divider slightly smaller than button height
    backgroundColor: colors.border,
    marginHorizontal: 6,
    alignSelf: 'center',
  },

  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 20,
    width: '80%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 16,
    textAlign: 'center',
  },
  modalInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.card,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  modalButton: {
    flex: 1,
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginHorizontal: 6,
  },
  cancelButton: {
    backgroundColor: colors.border,
  },
  confirmButton: {
    backgroundColor: colors.primary,
  },
  cancelButtonText: {
    color: colors.text,
    fontWeight: '500',
  },
  confirmButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },

  // Table input styles
  tableInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  tableInputLabel: {
    flex: 1,
    fontSize: 16,
    color: colors.text,
  },
  tableInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    padding: 8,
    width: 80,
    textAlign: 'center',
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.card,
  },
  headerOptionsContent: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 10,
    width: '80%',
    maxWidth: 400,
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  headerOptionButton: {
    padding: 12,
    alignItems: 'center',
  },
  headerOptionText: {
    fontWeight: 'bold',
    color: colors.text,
  },
});

export default MarkdownToolbar;
