import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Modal,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  Text,
} from 'react-native';
import Icon from 'react-native-vector-icons/Ionicons';
import { useTheme } from '../../context/ThemeContext';
import {
  BUILT_IN_COMMANDS,
  COMMAND_CATEGORIES,
  filterCommands,
} from '../../services/commands/commandRegistry';
import {
  loadRecentCommandIds,
  recordRecentCommandId,
} from '../../services/commands/commandHistory';

/**
 * 全局命令面板：类似桌面端 ⌘K / 移动端快捷入口。
 * - 空查询时最近使用置顶，其余按注册顺序；
 * - 输入即过滤，回车执行第一项；
 * - 选中后记录最近使用并回调 onExecute(command)。
 */
const CommandPalette = ({
  visible,
  onClose,
  commands = BUILT_IN_COMMANDS,
  onExecute,
  loadRecent = loadRecentCommandIds,
  recordRecent = recordRecentCommandId,
}) => {
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const [query, setQuery] = useState('');
  const [recentIds, setRecentIds] = useState([]);
  const inputRef = useRef(null);

  useEffect(() => {
    let active = true;
    if (!visible) {
      setQuery('');
      return undefined;
    }
    setQuery('');
    Promise.resolve()
      .then(() => loadRecent())
      .then(ids => {
        if (active) {
          setRecentIds(Array.isArray(ids) ? ids : []);
        }
      })
      .catch(() => {
        if (active) {
          setRecentIds([]);
        }
      });
    return () => {
      active = false;
    };
  }, [visible, loadRecent]);

  const filteredCommands = useMemo(
    () => filterCommands(commands, query),
    [commands, query],
  );

  const results = useMemo(() => {
    if (query.trim()) {
      return filteredCommands;
    }
    const recentSet = new Set(recentIds);
    const byId = new Map(commands.map(item => [item.id, item]));
    const recentCommands = recentIds
      .map(id => byId.get(id))
      .filter(Boolean)
      .map(item => ({ ...item, _recent: true }));
    const others = filteredCommands
      .filter(item => !recentSet.has(item.id))
      .map(item => ({ ...item, _recent: false }));
    return [...recentCommands, ...others];
  }, [commands, filteredCommands, query, recentIds]);

  const handleSelect = useCallback(
    command => {
      if (!command) {
        return;
      }
      Promise.resolve(recordRecent(command.id))
        .then(ids => {
          if (Array.isArray(ids)) {
            setRecentIds(ids);
          }
        })
        .catch(() => {});
      onExecute?.(command);
      onClose?.();
    },
    [onClose, onExecute, recordRecent],
  );

  const handleSubmit = useCallback(() => {
    if (results.length > 0) {
      handleSelect(results[0]);
    }
  }, [handleSelect, results]);

  const renderItem = ({ item }) => {
    const categoryLabel = COMMAND_CATEGORIES[item.category] || item.category || '';
    const isRecent = Boolean(item._recent) || (!query.trim() && recentIds.includes(item.id));
    return (
      <TouchableOpacity
        style={styles.itemRow}
        onPress={() => handleSelect(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}，${item.subtitle || ''}`}
        accessibilityHint="双击执行该命令"
        testID={`commandPalette.item.${item.id}`}
      >
        <View style={[styles.iconBadge, { backgroundColor: `${theme.colors.primary}18` }]}>
          <Icon name={item.icon || 'apps-outline'} size={18} color={theme.colors.primary} />
        </View>
        <View style={styles.itemTextGroup}>
          <View style={styles.itemTitleRow}>
            <Text style={styles.itemTitle} numberOfLines={1}>
              {item.title}
            </Text>
            {isRecent ? (
              <View style={[styles.recentBadge, { backgroundColor: `${theme.colors.primary}18` }]}>
                <Text style={[styles.recentBadgeText, { color: theme.colors.primary }]}>最近</Text>
              </View>
            ) : null}
          </View>
          {item.subtitle ? (
            <Text style={styles.itemSubtitle} numberOfLines={1}>
              {item.subtitle}
            </Text>
          ) : null}
        </View>
        <Text style={styles.categoryLabel}>{categoryLabel}</Text>
        <Icon name="chevron-forward" size={16} color={theme.colors.textSecondary || '#999'} />
      </TouchableOpacity>
    );
  };

  const countLabel = query.trim()
    ? `找到 ${results.length} 个命令`
    : `共 ${commands.length} 个命令`;

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.modalRoot}>
          <TouchableOpacity
            style={styles.backdrop}
            activeOpacity={1}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭命令面板"
            testID="action.commandPalette.closeBackdrop"
          />
          <View
            style={[styles.panel, { backgroundColor: theme.colors.card }]}
            testID="modal.commandPalette"
          >
            <View style={styles.searchRow}>
              <Icon name="search-outline" size={20} color={theme.colors.textSecondary} />
              <TextInput
                ref={inputRef}
                style={[styles.input, { color: theme.colors.text }]}
                value={query}
                onChangeText={setQuery}
                placeholder="搜索命令、页面或动作..."
                placeholderTextColor={theme.colors.textSecondary}
                autoFocus
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="go"
                onSubmitEditing={handleSubmit}
                accessibilityLabel="搜索命令"
                testID="input.commandPalette.search"
              />
              {query ? (
                <TouchableOpacity
                  onPress={() => {
                    setQuery('');
                    inputRef.current?.focus?.();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索"
                  testID="action.commandPalette.clear"
                >
                  <Icon name="close-circle" size={18} color={theme.colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭命令面板"
                testID="action.commandPalette.close"
              >
                <Text style={[styles.cancelText, { color: theme.colors.primary }]}>取消</Text>
              </TouchableOpacity>
            </View>

            <Text
              style={styles.countLabel}
              accessibilityLiveRegion="polite"
              testID="text.commandPalette.count"
            >
              {countLabel}
            </Text>

            <FlatList
              data={results}
              keyExtractor={item => item.id}
              renderItem={renderItem}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={12}
              windowSize={7}
              maxToRenderPerBatch={12}
              ListEmptyComponent={
                <View style={styles.emptyState} testID="state.commandPalette.empty">
                  <Icon name="search-outline" size={28} color={theme.colors.textSecondary} />
                  <Text style={styles.emptyText}>没有匹配的命令</Text>
                  <Text style={styles.emptyHint}>试试「新建」「模板」「主题」或「备份」</Text>
                </View>
              }
              testID="list.commandPalette"
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = theme =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    modalRoot: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'flex-start',
      paddingTop: 54,
      paddingHorizontal: 12,
      backgroundColor: 'rgba(0,0,0,0.45)',
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
    },
    panel: {
      width: '100%',
      maxWidth: 680,
      maxHeight: '82%',
      borderRadius: 16,
      paddingTop: 10,
      paddingHorizontal: 12,
      paddingBottom: 8,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.18,
      shadowRadius: 16,
      elevation: 8,
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 6,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    input: {
      flex: 1,
      fontSize: 16,
      paddingVertical: 6,
    },
    cancelText: {
      fontSize: 14,
      fontWeight: '500',
      paddingHorizontal: 4,
      paddingVertical: 4,
    },
    countLabel: {
      fontSize: 11,
      color: theme.colors.textSecondary,
      paddingVertical: 6,
      paddingHorizontal: 2,
    },
    itemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      paddingHorizontal: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    iconBadge: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
    },
    itemTextGroup: {
      flex: 1,
      minWidth: 0,
    },
    itemTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    itemTitle: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.colors.text,
      flexShrink: 1,
    },
    itemSubtitle: {
      fontSize: 12,
      color: theme.colors.textSecondary,
      marginTop: 2,
    },
    recentBadge: {
      borderRadius: 4,
      paddingHorizontal: 5,
      paddingVertical: 1,
    },
    recentBadgeText: {
      fontSize: 10,
      fontWeight: '600',
    },
    categoryLabel: {
      fontSize: 11,
      color: theme.colors.textSecondary,
      marginRight: 4,
    },
    emptyState: {
      alignItems: 'center',
      paddingVertical: 36,
      gap: 6,
    },
    emptyText: {
      fontSize: 15,
      color: theme.colors.text,
      fontWeight: '500',
    },
    emptyHint: {
      fontSize: 12,
      color: theme.colors.textSecondary,
    },
  });

export default CommandPalette;
