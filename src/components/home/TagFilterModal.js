/**
 * 标签筛选面板（NA-HOME-11）。
 *
 * 首页此前只能按「全部/收藏/归档」与分类筛选；这里补上标签这一维。
 * 面板自己读取本地标签目录（与标签管理页同一口径），选中后回传给首页，
 * 与视图、分类条件组合生效。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useState } from 'react';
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
import { useTheme } from '../../context/ThemeContext';
import realmService from '../../services/database/realmService';
import { resolveLocalOwnerId } from '../../services/offline/getNotes';
import { buildTagCatalog } from '../../services/notes/tagCatalog';

export const loadTagFilterOptions = async () => {
  const [userId, realm] = await Promise.all([
    resolveLocalOwnerId(),
    realmService.getRealm(),
  ]);
  return buildTagCatalog(realm, String(userId)).filter(tag => tag.count > 0);
};

const TagFilterModal = ({
  visible,
  selectedTag = null,
  onSelect,
  onClose,
  loadOptions = loadTagFilterOptions,
}) => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const [options, setOptions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }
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

  const pick = tagName => {
    if (onSelect) {
      onSelect(tagName);
    }
    if (onClose) {
      onClose();
    }
  };

  return (
    <Modal visible={visible} transparent animationType={modalAnimationType('fade')} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="modal.home.tagFilter">
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.text }]}>按标签筛选</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭标签筛选"
              testID="action.tagFilter.close"
            >
              <Icon name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {isLoading ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <ScrollView style={styles.list}>
              {selectedTag ? (
                <TouchableOpacity
                  style={styles.row}
                  onPress={() => pick(null)}
                  accessibilityRole="button"
                  accessibilityLabel="清除标签筛选"
                  testID="action.tagFilter.clear"
                >
                  <Icon name="filter-list" size={18} color={colors.primary} />
                  <Text style={[styles.rowText, { color: colors.primary }]}>
                    清除标签筛选
                  </Text>
                </TouchableOpacity>
              ) : null}

              {options.length === 0 ? (
                <Text style={[styles.empty, { color: colors.textSecondary }]}>
                  还没有可用标签，先在笔记里添加标签吧。
                </Text>
              ) : (
                options.map(tag => {
                  const active = String(tag.name) === String(selectedTag || '');
                  return (
                    <TouchableOpacity
                      key={tag.name}
                      style={[styles.row, active && styles.rowActive]}
                      onPress={() => pick(tag.name)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      accessibilityLabel={`标签筛选 ${tag.name}，${tag.count} 条笔记`}
                      testID={`item.tagFilter.${tag.name}`}
                    >
                      <Icon
                        name={active ? 'check-circle' : 'label-outline'}
                        size={18}
                        color={active ? colors.primary : tag.color || colors.primary}
                      />
                      <Text style={[styles.rowText, { color: colors.text }]}>
                        {tag.name}
                      </Text>
                      <Text style={[styles.count, { color: colors.textSecondary }]}>
                        {tag.count}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          )}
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
    loading: {
      padding: 32,
      alignItems: 'center',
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
    rowText: {
      flex: 1,
      fontSize: 14,
    },
    count: {
      fontSize: 12,
    },
    empty: {
      paddingVertical: 24,
      fontSize: 13,
      textAlign: 'center',
    },
  });

export default TagFilterModal;
