/**
 * 批量标签面板（NA-HOME-19）。
 *
 * 选中多条笔记后，可以统一追加或移除一组标签：
 * - 追加：保留每条笔记原有标签，只并入所选标签；
 * - 移除：从每条笔记中删掉所选标签。
 * 具体写库由首页逐条走 updateNote 完成，这里只负责收集选择。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import TagSelector from '../common/TagSelector';
import ModalKeyboardAvoider from '../common/ModalKeyboardAvoider';
import { loadTagFilterOptions } from './TagFilterModal';

const BatchTagModal = ({
  visible,
  selectedCount = 0,
  onCancel,
  onConfirm,
  loadOptions = loadTagFilterOptions,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const [mode, setMode] = useState('add');
  const [selectedTags, setSelectedTags] = useState([]);
  const [options, setOptions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    setMode('add');
    setSelectedTags([]);
    let cancelled = false;
    setIsLoading(true);
    Promise.resolve()
      .then(() => loadOptions())
      .then(list => {
        if (!cancelled) {
          setOptions(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOptions([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible, loadOptions]);

  const tagNames = selectedTags
    .map(tag => String(tag && (tag.name || tag.id) ? tag.name || tag.id : '').trim())
    .filter(Boolean);

  const confirm = () => {
    if (tagNames.length === 0) {
      return;
    }
    if (onConfirm) {
      onConfirm({ tagNames, mode });
    }
  };

  return (
    <Modal visible={visible} transparent animationType={modalAnimationType('fade')} onRequestClose={onCancel}>
      <ModalKeyboardAvoider style={styles.backdrop} testID="overlay.batchTag">
        <View style={styles.sheet} testID="modal.home.batchTag">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>批量标签</Text>
            <TouchableOpacity
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="关闭批量标签"
              testID="action.batchTag.close"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {`已选 ${selectedCount} 条笔记`}
          </Text>

          <View style={styles.modeRow}>
            {[
              { id: 'add', label: '添加标签', icon: 'add' },
              { id: 'remove', label: '移除标签', icon: 'remove' },
            ].map(item => {
              const active = mode === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={[
                    styles.modeButton,
                    {
                      backgroundColor: active ? `${colors.primary}18` : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                  onPress={() => setMode(item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={item.label}
                  testID={`action.batchTag.mode.${item.id}`}
                >
                  <Icon
                    name={item.icon}
                    size={16}
                    color={active ? colors.primary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.modeText,
                      { color: active ? colors.primary : colors.textSecondary },
                    ]}
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {isLoading ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <TagSelector
              selectedTags={selectedTags}
              onTagsChange={setSelectedTags}
              availableTags={options}
              canCreate={false}
            />
          )}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionButton, { borderColor: colors.border }]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="取消批量标签"
              testID="action.batchTag.cancel"
            >
              <Text style={[styles.actionText, { color: colors.textSecondary }]}>
                取消
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.actionButton,
                {
                  backgroundColor:
                    tagNames.length > 0 ? colors.primary : colors.disabled || colors.border,
                  borderColor: 'transparent',
                },
              ]}
              onPress={confirm}
              disabled={tagNames.length === 0}
              accessibilityRole="button"
              accessibilityLabel={mode === 'add' ? '确认添加标签' : '确认移除标签'}
              accessibilityState={{ disabled: tagNames.length === 0 }}
              testID="action.batchTag.confirm"
            >
              <Text style={[styles.actionText, { color: colors.onPrimary || '#FFFFFF' }]}>
                {mode === 'add' ? '添加' : '移除'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ModalKeyboardAvoider>
    </Modal>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.35)',
      paddingHorizontal: 20,
    },
    sheet: {
      maxHeight: '80%',
      backgroundColor: colors.background,
      borderRadius: 16,
      padding: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    title: {
      fontSize: 16,
      fontWeight: '600',
    },
    subtitle: {
      marginTop: 6,
      fontSize: 12,
    },
    modeRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 12,
    },
    modeButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
    },
    modeText: {
      fontSize: 13,
    },
    loading: {
      paddingVertical: 24,
      alignItems: 'center',
    },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 12,
    },
    actionButton: {
      minWidth: 88,
      alignItems: 'center',
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 8,
      borderWidth: 1,
    },
    actionText: {
      fontSize: 14,
      fontWeight: '500',
    },
  });

export default BatchTagModal;
