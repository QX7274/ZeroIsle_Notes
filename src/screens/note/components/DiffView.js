import React, { useState, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform } from 'react-native';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../utils/responsiveLayout';

// Simple unified diff renderer
// Props:
// - titleDiff: string[]
// - contentDiff: string[]
// - initialTab: 'title' | 'content'
export default function DiffView({ titleDiff = [], contentDiff = [], initialTab = 'content', theme }) {
  const [tab, setTab] = useState(initialTab);

  // NA-UX-08：diff 行背景跟随主题，暗色下不再使用浅色底；无主题时保留旧色。
  const palette = useMemo(() => {
    const fallback = {
      add: '#E6FFED',
      del: '#FFECEC',
      meta: '#F1F0FF',
      ctx: '#FFFFFF',
    };
    const colors = theme && theme.colors;
    if (!colors) {
      return fallback;
    }
    return {
      add: `${colors.success || '#16A34A'}22`,
      del: `${colors.error || '#DC2626'}22`,
      meta: `${colors.primary || '#6A5ACD'}22`,
      ctx: colors.card || colors.background || fallback.ctx,
    };
  }, [theme]);

  const textColor = (theme && theme.colors && theme.colors.text) || '#111111';

  const renderLine = (line, idx) => {
    const isAdd = line.startsWith('+') && !line.startsWith('+++');
    const isDel = line.startsWith('-') && !line.startsWith('---');
    const isMeta = line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++');

    const backgroundColor = isMeta
      ? palette.meta
      : isAdd
        ? palette.add
        : isDel
          ? palette.del
          : palette.ctx;

    return (
      <Text
        key={idx}
        style={[styles.line, { backgroundColor, color: textColor }, isMeta && styles.meta]}
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        selectable
      >
        {line}
      </Text>
    );
  };

  const themed = (base) => {
    if (!theme) {return base;}
    return {
      ...base,
      backgroundColor: base.backgroundColor || theme.colors?.card,
      color: base.color || theme.colors?.text,
      borderColor: theme.colors?.border,
    };
  };

  const current = tab === 'title' ? titleDiff : contentDiff;

  return (
    <View style={themed(styles.container)}>
      <View style={themed(styles.tabBar)}>
        <TouchableOpacity onPress={() => setTab('title')} style={[styles.tab, tab === 'title' && styles.tabActive]}>
          <Text
            style={themed(styles.tabText)}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            标题
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setTab('content')} style={[styles.tab, tab === 'content' && styles.tabActive]}>
          <Text
            style={themed(styles.tabText)}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            正文
          </Text>
        </TouchableOpacity>
      </View>
      <ScrollView style={themed(styles.diffArea)}>
        {current && current.length > 0 ? (
          current.map(renderLine)
        ) : (
          <Text
            style={themed(styles.empty)}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            没有差异
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: 8,
  },
  tab: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginRight: 8,
  },
  tabActive: {
    borderBottomWidth: 2,
  },
  tabText: {
    fontWeight: '600',
  },
  diffArea: {
    padding: 10,
    maxHeight: 320,
  },
  line: {
    fontFamily: Platform?.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 4,
    marginBottom: 2,
  },
  // 背景色由 palette 按主题注入；这里只保留排版样式，避免覆盖主题色。
  meta: { fontWeight: '700' },
  empty: { opacity: 0.6, fontStyle: 'italic' },
});
