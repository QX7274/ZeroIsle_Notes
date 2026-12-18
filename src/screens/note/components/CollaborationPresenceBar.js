/**
 * 远端协作者光标/选区条（NA-EXT-10）。
 *
 * RN 多行 TextInput 没有内联光标/选区绘制层，无法像 Web 一样把他人光标放进
 * 正文；这里在编辑器上方展示每位协作者的行列与选中字数，明确「谁在哪」，
 * 不伪造一个位置不准确的浮动光标。
 */

import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../../context/ThemeContext';
import { buildRemotePresence } from '../../../utils/collaborationCursor';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../utils/responsiveLayout';

export const CollaborationPresenceBar = ({
  visible,
  collaborators,
  cursors,
  selections,
  content,
  selfName,
}) => {
  const { theme } = useTheme();
  if (!visible) {
    return null;
  }

  const entries = buildRemotePresence({
    collaborators,
    cursors,
    selections,
    content,
    selfName,
  });
  if (entries.length === 0) {
    return null;
  }

  const styles = getStyles(theme);

  return (
    <View
      style={styles.container}
      testID="state.noteEditor.collaboration.presence"
    >
      <Icon
        name="people"
        size={15}
        color={theme.colors.textSecondary}
        style={styles.icon}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
      >
        {entries.map(entry => (
          <View
            key={entry.userId}
            style={[styles.chip, { borderColor: entry.color }]}
            testID={`item.collaborationPresence.${entry.userId}`}
            accessible
            accessibilityLabel={`协作者 ${entry.username}，${entry.label}`}
          >
            <View style={[styles.dot, { backgroundColor: entry.color }]} />
            <Text style={styles.username} numberOfLines={1}>
              {entry.username}
            </Text>
            <Text style={styles.detail} numberOfLines={1}>
              {entry.label}
            </Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
};

const getStyles = theme =>
  StyleSheet.create({
    container: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 34,
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
      backgroundColor: theme.colors.card || theme.colors.surface,
    },
    icon: {
      marginRight: 6,
    },
    list: {
      alignItems: 'center',
      paddingRight: 8,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      maxWidth: 240,
      marginRight: 8,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.background,
    },
    dot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      marginRight: 5,
    },
    username: {
      maxWidth: 80,
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.text,
      maxFontSizeMultiplier: MAX_FONT_SIZE_MULTIPLIER,
    },
    detail: {
      marginLeft: 5,
      fontSize: 11,
      color: theme.colors.textSecondary,
      maxFontSizeMultiplier: MAX_FONT_SIZE_MULTIPLIER,
    },
  });

export default CollaborationPresenceBar;
