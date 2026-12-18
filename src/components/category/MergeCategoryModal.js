/**
 * 合并分类弹窗（NA-ORG-17）
 *
 * 后端 merge 动作会把源分类的笔记与子分类迁移到目标分类，并软删除源分类。
 * 源分类排除系统分类；选定源分类后，目标列表不再显示它，避免合并到自身。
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

const getCategoryId = category => category?.id || category?._id;

const getCategoryName = category => category?.name || '未命名分类';

const MergeCategoryModal = ({
  visible,
  categories = [],
  busy = false,
  onCancel,
  onConfirm,
}) => {
  const {colors} = useTheme();
  const [sourceId, setSourceId] = useState(null);
  const [targetId, setTargetId] = useState(null);

  useEffect(() => {
    if (visible) {
      setSourceId(null);
      setTargetId(null);
    }
  }, [visible]);

  const validCategories = (Array.isArray(categories) ? categories : []).filter(
    category => getCategoryId(category),
  );
  const sourceOptions = validCategories.filter(category => !category.is_system);
  const targetOptions = validCategories.filter(
    category => getCategoryId(category) !== sourceId,
  );
  const canConfirm = Boolean(sourceId && targetId && !busy);

  const handleSelectSource = nextSourceId => {
    setSourceId(nextSourceId);
    if (targetId === nextSourceId) {
      setTargetId(null);
    }
  };

  const renderOption = (category, kind) => {
    const categoryId = getCategoryId(category);
    const selected = kind === 'source' ? sourceId === categoryId : targetId === categoryId;
    const label = `${kind === 'source' ? '源分类' : '目标分类'}：${getCategoryName(category)}`;

    return (
      <TouchableOpacity
        key={`${kind}-${categoryId}`}
        style={[
          styles.option,
          {backgroundColor: colors.card},
          selected && {borderColor: colors.primary},
        ]}
        onPress={() =>
          kind === 'source'
            ? handleSelectSource(categoryId)
            : setTargetId(categoryId)
        }
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{selected}}
        testID={`option.category.merge.${kind}.${categoryId}`}
      >
        <Icon
          name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
          size={20}
          color={selected ? colors.primary : colors.textSecondary}
        />
        <Text
          variant="body"
          style={[styles.optionText, {color: selected ? colors.primary : colors.text}]}
          numberOfLines={1}
        >
          {getCategoryName(category)}
        </Text>
        {category.is_system ? (
          <Text variant="caption" style={{color: colors.textSecondary}}>
            系统
          </Text>
        ) : null}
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
          testID="modal.category.merge"
        >
          <View style={styles.header}>
            <Text variant="h3">合并分类</Text>
            <TouchableOpacity
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="关闭合并分类"
              testID="action.category.merge.cancel"
            >
              <Icon name="close" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          <Text variant="caption" style={[styles.hint, {color: colors.textSecondary}]}>
            源分类下的笔记与子分类会迁移到目标分类，源分类随后被删除；系统分类不能作为源分类。
          </Text>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            <Text variant="body" style={styles.sectionTitle}>
              选择源分类
            </Text>
            {sourceOptions.length > 0 ? (
              sourceOptions.map(category => renderOption(category, 'source'))
            ) : (
              <Text variant="caption" style={{color: colors.textSecondary}}>
                没有可合并的分类
              </Text>
            )}

            <Text variant="body" style={[styles.sectionTitle, styles.sectionSpaced]}>
              选择目标分类
            </Text>
            {targetOptions.length > 0 ? (
              targetOptions.map(category => renderOption(category, 'target'))
            ) : (
              <Text variant="caption" style={{color: colors.textSecondary}}>
                请先选择源分类
              </Text>
            )}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.cancelButton, {borderColor: colors.border}]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="取消合并分类"
              testID="action.category.merge.dismiss"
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
                  onConfirm?.({sourceId, targetId});
                }
              }}
              disabled={!canConfirm}
              accessibilityRole="button"
              accessibilityLabel="确认合并分类"
              accessibilityState={{disabled: !canConfirm}}
              testID="action.category.merge.confirm"
            >
              <Text variant="body" style={{color: colors.onPrimary || '#FFFFFF'}}>
                {busy ? '合并中...' : '确认合并'}
              </Text>
            </TouchableOpacity>
          </View>

          <View testID={`state.category.merge.source.${sourceId || 'none'}`} />
          <View testID={`state.category.merge.target.${targetId || 'none'}`} />
          <View testID={`state.category.merge.ready.${canConfirm ? 'true' : 'false'}`} />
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
    maxHeight: '85%',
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
  list: {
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
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: 8,
  },
  optionText: {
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

export default MergeCategoryModal;
