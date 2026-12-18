/**
 * 智能视图面板（NA-ORG-12）。
 *
 * 首页在「全部/收藏/归档/未同步」之外，再提供按内容状态筛选的维度：
 * 本周新建、未分类、待整理。选项是固定的纯客户端条件，与分类、标签
 * 条件叠加生效；文件夹与手动排序仍未提供，面板底部如实说明。
 */

import { modalAnimationType } from '../../utils/motion';
import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { NOTE_SMART_VIEWS } from '../../services/notes/noteListFilter';

const SmartViewModal = ({ visible, selected = null, onSelect, onClose }) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);

  const pick = smartView => {
    if (onSelect) {
      onSelect(smartView);
    }
    if (onClose) {
      onClose();
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="modal.home.smartView">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>智能视图</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭智能视图"
              testID="action.smartView.close"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.list}>
            <TouchableOpacity
              style={[styles.row, selected == null && styles.rowActive]}
              onPress={() => pick(null)}
              accessibilityRole="button"
              accessibilityState={{ selected: selected == null }}
              accessibilityLabel="清除智能视图"
              testID="action.smartView.clear"
            >
              <Icon
                name="filter-list"
                size={18}
                color={selected == null ? colors.primary : colors.textSecondary}
              />
              <Text
                style={[
                  styles.rowText,
                  { color: selected == null ? colors.primary : colors.text },
                ]}
              >
                清除智能视图
              </Text>
              {selected == null ? (
                <Icon name="check" size={18} color={colors.primary} />
              ) : null}
            </TouchableOpacity>

            {NOTE_SMART_VIEWS.map(view => {
              const active = selected === view.id;
              return (
                <TouchableOpacity
                  key={view.id}
                  style={[styles.row, active && styles.rowActive]}
                  onPress={() => pick(view.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${view.label}：${view.description}`}
                  testID={`item.smartView.${view.id}`}
                >
                  <Icon
                    name={view.icon}
                    size={18}
                    color={active ? colors.primary : colors.textSecondary}
                  />
                  <View style={styles.rowBody}>
                    <Text style={[styles.rowText, { color: colors.text }]}>
                      {view.label}
                    </Text>
                    <Text
                      style={[
                        styles.rowDescription,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {view.description}
                    </Text>
                  </View>
                  {active ? (
                    <Icon name="check" size={18} color={colors.primary} />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <Text style={[styles.footnote, { color: colors.textSecondary }]}>
            智能视图只作用于当前已加载的笔记；文件夹与手动排序尚未提供。
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.35)',
    },
    sheet: {
      maxHeight: '70%',
      backgroundColor: colors.background,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      paddingBottom: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    title: {
      fontSize: 16,
      fontWeight: '600',
    },
    list: {
      paddingHorizontal: 16,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    rowActive: {
      backgroundColor: `${colors.primary}10`,
    },
    rowBody: {
      flex: 1,
    },
    rowText: {
      fontSize: 14,
    },
    rowDescription: {
      marginTop: 2,
      fontSize: 12,
    },
    footnote: {
      paddingHorizontal: 16,
      paddingTop: 12,
      fontSize: 12,
      lineHeight: 17,
    },
  });

export default SmartViewModal;
