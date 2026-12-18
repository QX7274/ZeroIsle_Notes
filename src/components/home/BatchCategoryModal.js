/**
 * 批量分类面板（NA-ORG-13）。
 *
 * 选中多条笔记后统一移动到一个分类，或移出当前分类（category_id = null）：
 * - 分类来源：Redux 中的服务端分类 + Realm 本地分类，按 id 去重后按名称排序；
 * - 具体写库由首页逐条走 updateNote 完成，这里只负责收集选择。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from '../../context/ThemeContext';
import ModalKeyboardAvoider from '../common/ModalKeyboardAvoider';
import notesApi from '../../services/api/notesApi';
import {
  fetchCategories,
  selectCategories,
} from '../../redux/slices/categorySlice';

const toCategoryOption = category => {
  if (!category) {
    return null;
  }
  const rawId = category.id != null ? category.id : category._id;
  if (rawId == null || String(rawId) === '') {
    return null;
  }
  return {
    id: String(rawId),
    name: category.name ? String(category.name) : '未命名分类',
    color: category.color || null,
  };
};

export const mergeCategoryOptions = (serverCategories, localCategories) => {
  const merged = new Map();
  const push = category => {
    const option = toCategoryOption(category);
    if (!option || merged.has(option.id)) {
      return;
    }
    merged.set(option.id, option);
  };
  (Array.isArray(serverCategories) ? serverCategories : []).forEach(push);
  (Array.isArray(localCategories) ? localCategories : []).forEach(push);
  return Array.from(merged.values()).sort((left, right) =>
    left.name.localeCompare(right.name, 'zh-CN'),
  );
};

// 离线优先：本地 Realm 分类始终可读，不被网络状态阻断。
export const loadLocalCategoryOptions = async () => {
  const response = await notesApi.getNoteCategories();
  if (response && response.success === false) {
    return [];
  }
  return Array.isArray(response && response.data) ? response.data : [];
};

const BatchCategoryModal = ({
  visible,
  selectedCount = 0,
  onCancel,
  onConfirm,
  loadOptions = loadLocalCategoryOptions,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const dispatch = useDispatch();
  const serverCategories = useSelector(selectCategories);
  // undefined = 尚未选择；null = 选「无分类」，确认后清空 category_id。
  const [selection, setSelection] = useState(undefined);
  const [localOptions, setLocalOptions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  const options = useMemo(
    () => mergeCategoryOptions(serverCategories, localOptions),
    [serverCategories, localOptions],
  );

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
    setSelection(undefined);
    let cancelled = false;
    setIsLoading(true);
    Promise.resolve()
      .then(() => loadOptions())
      .then(list => {
        if (!cancelled) {
          setLocalOptions(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLocalOptions([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    // 打开时刷新服务端分类；失败由 slice 记录，不影响本地列表。
    dispatch(fetchCategories());
    return () => {
      cancelled = true;
    };
  }, [visible, loadOptions, dispatch]);

  const selectedCategory =
    selection == null
      ? null
      : options.find(option => option.id === selection) || null;
  const canConfirm = selection === null || selectedCategory !== null;

  const confirm = () => {
    if (!canConfirm) {
      return;
    }
    if (onConfirm) {
      onConfirm({
        categoryId: selectedCategory ? selectedCategory.id : null,
        categoryName: selectedCategory ? selectedCategory.name : '',
      });
    }
  };

  const renderOption = (key, label, selected, onPress, testID, color) => (
    <TouchableOpacity
      key={key}
      style={[
        styles.option,
        {
          backgroundColor: selected ? `${colors.primary}14` : colors.card,
          borderColor: selected ? colors.primary : colors.border,
        },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      testID={testID}
    >
      <View style={styles.optionLabel}>
        {color ? (
          <View style={[styles.colorDot, { backgroundColor: color }]} />
        ) : (
          <Icon name="folder-off" size={18} color={colors.textSecondary} />
        )}
        <Text style={[styles.optionText, { color: colors.text }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {selected ? (
        <Icon name="check" size={18} color={colors.primary} />
      ) : null}
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} transparent animationType={modalAnimationType('fade')} onRequestClose={onCancel}>
      <ModalKeyboardAvoider style={styles.backdrop} testID="overlay.batchCategory">
        <View style={styles.sheet} testID="modal.home.batchCategory">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>批量分类</Text>
            <TouchableOpacity
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="关闭批量分类"
              testID="action.batchCategory.close"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {`已选 ${selectedCount} 条笔记`}
          </Text>

          {isLoading ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <ScrollView style={styles.optionList} keyboardShouldPersistTaps="handled">
              {renderOption(
                '__none__',
                '无分类（移出当前分类）',
                selection === null,
                () => setSelection(null),
                'action.batchCategory.select.none',
                null,
              )}
              {options.map(option =>
                renderOption(
                  option.id,
                  option.name,
                  selection === option.id,
                  () => setSelection(option.id),
                  `action.batchCategory.select.${option.id}`,
                  option.color || colors.primary,
                ),
              )}
              {options.length === 0 ? (
                <Text style={[styles.empty, { color: colors.textSecondary }]}>
                  还没有分类，可在「分类管理」中创建
                </Text>
              ) : null}
            </ScrollView>
          )}

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionButton, { borderColor: colors.border }]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="取消批量分类"
              testID="action.batchCategory.cancel"
            >
              <Text style={[styles.actionText, { color: colors.textSecondary }]}>
                取消
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.actionButton,
                {
                  backgroundColor: canConfirm
                    ? colors.primary
                    : colors.disabled || colors.border,
                  borderColor: 'transparent',
                },
              ]}
              onPress={confirm}
              disabled={!canConfirm}
              accessibilityRole="button"
              accessibilityLabel={
                selection === null ? '确认移出分类' : '确认移动分类'
              }
              accessibilityState={{ disabled: !canConfirm }}
              testID="action.batchCategory.confirm"
            >
              <Text style={[styles.actionText, { color: colors.onPrimary || '#FFFFFF' }]}>
                确认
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
    loading: {
      paddingVertical: 24,
      alignItems: 'center',
    },
    optionList: {
      marginTop: 12,
      maxHeight: 280,
    },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 8,
      borderRadius: 10,
      borderWidth: 1,
    },
    optionLabel: {
      flexDirection: 'row',
      alignItems: 'center',
      flex: 1,
      marginRight: 8,
      gap: 8,
    },
    colorDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
    },
    optionText: {
      flex: 1,
      fontSize: 14,
    },
    empty: {
      fontSize: 12,
      textAlign: 'center',
      paddingVertical: 12,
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

export default BatchCategoryModal;
