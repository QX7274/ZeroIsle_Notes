/**
 * 分类编辑器组件（NA-ORG-03/04）
 *
 * 历史缺陷：
 * - 从 `../common` 导入的 `Modal` 是全局 Redux Modal（不接收 visible/children），
 *   表单永远不会出现在用户面前；
 * - `ColorPicker` 在 `components/common` 根本没有导出，渲染到颜色区会直接崩；
 * - CategoryScreen 还额外挂了一个 `onSave={() => setShowCreateDialog(false)}`
 *   的编辑器，即使弹窗能显示也会丢弃用户输入。
 *
 * 现在改为自管 RN Modal + 内置色板，保存回调把完整 categoryData 交给调用方。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Modal as RNModal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import Button from '../common/Button';
import { Text } from '../common/Typography';
import { useTheme } from '../../context/ThemeContext';
import CategoryPicker from './CategoryPicker';

// 预设图标列表
const PRESET_ICONS = [
  'folder',
  'work',
  'school',
  'book',
  'code',
  'brush',
  'music-note',
  'sports',
  'favorite',
  'star',
  'lightbulb',
  'palette',
  'games',
  'restaurant',
  'flight',
  'home',
];

// 预设色板（替代不存在的 ColorPicker）
const PRESET_COLORS = [
  '#2196F3',
  '#4CAF50',
  '#FF9800',
  '#F44336',
  '#9C27B0',
  '#009688',
  '#795548',
  '#607D8B',
  '#E91E63',
  '#3F51B5',
];

/**
 * 分类编辑器组件
 * @param {boolean} visible - 是否显示
 * @param {object} category - 要编辑的分类（创建时为null）
 * @param {Array} allCategories - 所有分类列表（用于选择父分类）
 * @param {Function} onSave - 保存回调，参数为完整分类数据
 * @param {Function} onCancel - 取消回调
 */
const CategoryEditor = ({
  visible,
  category = null,
  allCategories = [],
  onSave,
  onCancel,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const isEditing = !!category;

  const validCategories = Array.isArray(allCategories) ? allCategories : [];

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(colors.primary);
  const [icon, setIcon] = useState('folder');
  const [parentId, setParentId] = useState(null);

  const [showIconPicker, setShowIconPicker] = useState(false);
  const [showParentPicker, setShowParentPicker] = useState(false);

  const resetForm = useCallback(() => {
    setName('');
    setDescription('');
    setColor(colors.primary);
    setIcon('folder');
    setParentId(null);
    setShowIconPicker(false);
    setShowParentPicker(false);
  }, [colors.primary]);

  useEffect(() => {
    if (category) {
      setName(category.name || '');
      setDescription(category.description || '');
      setColor(category.color || colors.primary);
      setIcon(category.icon || 'folder');
      setParentId(category.parent || category.parent_id || null);
    } else {
      resetForm();
    }
    // visible 变化时重新初始化：避免上次取消后残留输入。
  }, [category, colors.primary, resetForm, visible]);

  const validateForm = () => {
    if (!name.trim()) {
      Alert.alert('提示', '请输入分类名称');
      return false;
    }
    const duplicate = validCategories.find(
      cat => cat.name === name.trim() && (!isEditing || String(cat.id) !== String(category.id)),
    );
    if (duplicate) {
      Alert.alert('提示', '该分类名称已存在');
      return false;
    }
    return true;
  };

  const handleSave = () => {
    if (!validateForm()) {
      return;
    }

    const categoryData = {
      name: name.trim(),
      description: description.trim(),
      color,
      icon,
      parent: parentId,
    };

    if (isEditing) {
      categoryData.id = category.id;
    }

    if (onSave) {
      onSave(categoryData);
    }
    resetForm();
  };

  const handleCancel = () => {
    resetForm();
    if (onCancel) {
      onCancel();
    }
  };

  const getParentName = () => {
    if (!parentId) {
      return '无';
    }
    const parent = validCategories.find(c => String(c.id) === String(parentId));
    return parent ? parent.name : '未知';
  };

  const getAvailableParents = () => {
    if (!isEditing) {
      return validCategories;
    }

    const excludeIds = new Set([String(category.id)]);
    const findChildren = id => {
      validCategories.forEach(cat => {
        if (String(cat.parent || cat.parent_id || '') === String(id)) {
          excludeIds.add(String(cat.id));
          findChildren(cat.id);
        }
      });
    };
    findChildren(category.id);

    return validCategories.filter(cat => !excludeIds.has(String(cat.id)));
  };

  return (
    <>
      <RNModal
      visible={Boolean(visible)}
      transparent
      animationType={modalAnimationType('slide')}
      onRequestClose={handleCancel}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.card, { backgroundColor: colors.background }]}>
          <View style={styles.header}>
            <Text style={styles.title}>{isEditing ? '编辑分类' : '新建分类'}</Text>
            <TouchableOpacity
              onPress={handleCancel}
              accessibilityRole="button"
              accessibilityLabel="关闭分类编辑器"
              testID="action.categoryEditor.cancel"
            >
              <Icon name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.container}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formGroup}>
              <Text style={styles.label}>分类名称 *</Text>
              <TextInput
                style={styles.input}
                placeholder="请输入分类名称"
                placeholderTextColor={colors.textSecondary}
                value={name}
                onChangeText={setName}
                maxLength={100}
                testID="input.categoryEditor.name"
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>分类描述</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                placeholder="请输入分类描述（可选）"
                placeholderTextColor={colors.textSecondary}
                value={description}
                onChangeText={setDescription}
                multiline
                numberOfLines={3}
                maxLength={500}
                testID="input.categoryEditor.description"
              />
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>分类图标</Text>
              <TouchableOpacity
                style={styles.pickerButton}
                onPress={() => setShowIconPicker(!showIconPicker)}
                accessibilityRole="button"
                accessibilityLabel="选择分类图标"
                testID="action.categoryEditor.pickIcon"
              >
                <Icon name={icon} size={24} color={color} />
                <Text style={styles.pickerButtonText}>选择图标</Text>
                <Icon name="chevron-right" size={20} color={colors.textSecondary} />
              </TouchableOpacity>

              {showIconPicker ? (
                <View style={styles.iconPicker}>
                  {PRESET_ICONS.map(iconName => (
                    <TouchableOpacity
                      key={iconName}
                      style={[
                        styles.iconOption,
                        icon === iconName && styles.iconOptionSelected,
                      ]}
                      onPress={() => {
                        setIcon(iconName);
                        setShowIconPicker(false);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`使用图标 ${iconName}`}
                      testID={`action.categoryEditor.icon.${iconName}`}
                    >
                      <Icon name={iconName} size={24} color={color} />
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>分类颜色</Text>
              <View style={styles.colorRow}>
                {PRESET_COLORS.map(presetColor => (
                  <TouchableOpacity
                    key={presetColor}
                    style={[
                      styles.colorOption,
                      { backgroundColor: presetColor },
                      color === presetColor && styles.colorOptionSelected,
                    ]}
                    onPress={() => setColor(presetColor)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: color === presetColor }}
                    accessibilityLabel={`使用颜色 ${presetColor}`}
                    testID={`action.categoryEditor.color.${presetColor.replace('#', '')}`}
                  />
                ))}
              </View>
            </View>

            <View style={styles.formGroup}>
              <Text style={styles.label}>父分类</Text>
              <TouchableOpacity
                style={styles.pickerButton}
                onPress={() => setShowParentPicker(true)}
                accessibilityRole="button"
                accessibilityLabel="选择父分类"
                testID="action.categoryEditor.pickParent"
              >
                <Text style={styles.pickerButtonText}>{getParentName()}</Text>
                <Icon name="chevron-right" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.actions}>
              <Button
                title="取消"
                onPress={handleCancel}
                type="outline"
                style={styles.actionButton}
              />
              <Button
                title={isEditing ? '保存' : '创建'}
                onPress={handleSave}
                style={styles.actionButton}
              />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      </RNModal>

      <CategoryPicker
        visible={showParentPicker}
        categories={getAvailableParents()}
        selectedId={parentId}
        allowNone
        onSelect={id => {
          setParentId(id);
          setShowParentPicker(false);
        }}
        onCancel={() => setShowParentPicker(false)}
      />
    </>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 520,
      maxHeight: '88%',
      borderRadius: 14,
      paddingHorizontal: 16,
      paddingTop: 16,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    title: { fontSize: 18, fontWeight: '700', color: colors.text },
    container: { flexGrow: 0 },
    formGroup: { marginBottom: 18 },
    label: { fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 8 },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      padding: 12,
      fontSize: 15,
      color: colors.text,
      backgroundColor: colors.card || colors.background,
    },
    textArea: { height: 80, textAlignVertical: 'top' },
    pickerButton: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      backgroundColor: colors.card || colors.background,
    },
    pickerButtonText: { flex: 1, fontSize: 15, color: colors.text, marginLeft: 8 },
    colorRow: { flexDirection: 'row', flexWrap: 'wrap' },
    colorOption: {
      width: 36,
      height: 36,
      borderRadius: 18,
      marginRight: 10,
      marginBottom: 10,
      borderWidth: 1,
      borderColor: colors.border,
    },
    colorOptionSelected: { borderWidth: 3, borderColor: colors.text },
    iconPicker: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: 12,
      padding: 8,
      backgroundColor: colors.card || colors.background,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
    },
    iconOption: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      margin: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    iconOptionSelected: {
      borderColor: colors.primary,
      backgroundColor: `${colors.primary}20`,
    },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      marginTop: 12,
      marginBottom: 16,
    },
    actionButton: { flex: 1, marginHorizontal: 4 },
  });

export default CategoryEditor;
