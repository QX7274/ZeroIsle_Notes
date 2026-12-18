/**
 * 分类选择器组件（NA-ORG-07）
 *
 * 历史缺陷：此前从 `../common` 导入的是「全局 Redux Modal」（只认 uiSlice 的
 * modal.visible，不接收 visible/title/children），所以这个选择器实际渲染的是
 * 一个与调用方无关的弹窗，分类项永远不可见。这里改为自管 RN Modal。
 */

import { modalAnimationType } from '../../utils/motion';
import React from 'react';
import {
  View,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Modal as RNModal,
  TouchableWithoutFeedback,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { Text } from '../common/Typography';
import { useTheme } from '../../context/ThemeContext';

/**
 * 分类选择器组件
 * @param {boolean} visible - 是否显示
 * @param {Array} categories - 分类列表
 * @param {string} selectedId - 选中的分类ID
 * @param {boolean} allowNone - 是否允许选择"无"
 * @param {Function} onSelect - 选择回调
 * @param {Function} onCancel - 取消回调
 */
const CategoryPicker = ({
  visible,
  categories = [],
  selectedId = null,
  allowNone = false,
  onSelect,
  onCancel,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);

  const renderCategoryItem = ({ item }) => {
    const itemId = item && (item.id || item._id);
    const isSelected = selectedId != null && String(selectedId) === String(itemId);

    return (
      <TouchableOpacity
        style={[styles.categoryItem, isSelected && styles.categoryItemSelected]}
        onPress={() => onSelect && onSelect(itemId)}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`选择分类 ${item.name || ''}`}
        testID={`item.categoryPicker.${itemId}`}
      >
        <View
          style={[
            styles.iconContainer,
            { backgroundColor: `${item.color || colors.primary}20` },
          ]}
        >
          <Icon name={item.icon || 'folder'} size={20} color={item.color || colors.primary} />
        </View>

        <View style={styles.infoContainer}>
          <Text style={styles.name} numberOfLines={1}>
            {item.name}
          </Text>
          {item.description ? (
            <Text style={styles.description} numberOfLines={1}>
              {item.description}
            </Text>
          ) : null}
        </View>

        {isSelected ? <Icon name="check-circle" size={24} color={colors.primary} /> : null}
      </TouchableOpacity>
    );
  };

  const renderNoneOption = () => {
    if (!allowNone) {
      return null;
    }

    const isSelected = selectedId == null;

    return (
      <TouchableOpacity
        style={[
          styles.categoryItem,
          isSelected && styles.categoryItemSelected,
          styles.noneOption,
        ]}
        onPress={() => onSelect && onSelect(null)}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel="选择无分类"
        testID="item.categoryPicker.none"
      >
        <View style={[styles.iconContainer, { backgroundColor: colors.border }]}>
          <Icon name="block" size={20} color={colors.textSecondary} />
        </View>

        <View style={styles.infoContainer}>
          <Text style={styles.name}>无</Text>
          <Text style={styles.description}>不选择任何分类</Text>
        </View>

        {isSelected ? <Icon name="check-circle" size={24} color={colors.primary} /> : null}
      </TouchableOpacity>
    );
  };

  return (
    <RNModal
      visible={Boolean(visible)}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onCancel}
    >
      <TouchableWithoutFeedback onPress={onCancel}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback onPress={event => event.stopPropagation()}>
            <View style={[styles.card, { backgroundColor: colors.card || colors.background }]}>
              <View style={styles.header}>
                <Text style={styles.title}>选择分类</Text>
                <TouchableOpacity
                  onPress={onCancel}
                  accessibilityRole="button"
                  accessibilityLabel="关闭分类选择"
                  testID="action.categoryPicker.close"
                >
                  <Icon name="close" size={24} color={colors.text} />
                </TouchableOpacity>
              </View>

              <FlatList
                data={Array.isArray(categories) ? categories : []}
                renderItem={renderCategoryItem}
                keyExtractor={item => String((item && (item.id || item._id)) || item?.name || '')}
                ListHeaderComponent={renderNoneOption}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <View style={styles.empty}>
                    <Text style={styles.description}>还没有分类</Text>
                  </View>
                }
              />
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </RNModal>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.45)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    card: {
      width: '100%',
      maxWidth: 460,
      maxHeight: '70%',
      borderRadius: 14,
      padding: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    title: { fontSize: 18, fontWeight: '700', color: colors.text },
    listContent: { paddingVertical: 4 },
    categoryItem: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      borderRadius: 8,
      marginVertical: 4,
      backgroundColor: colors.background,
    },
    categoryItemSelected: { backgroundColor: colors.primaryLight || `${colors.primary}18` },
    noneOption: {
      marginBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      paddingBottom: 12,
    },
    iconContainer: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12,
    },
    infoContainer: { flex: 1 },
    name: { fontSize: 15, fontWeight: '500', color: colors.text, marginBottom: 2 },
    description: { fontSize: 13, color: colors.textSecondary },
    empty: { paddingVertical: 24, alignItems: 'center' },
  });

export default CategoryPicker;
