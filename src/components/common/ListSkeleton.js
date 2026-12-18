import React from 'react';
import { View, StyleSheet } from 'react-native';

/**
 * 列表加载骨架屏（NA-UX-11）。
 *
 * 首屏加载时用占位行替代居中转圈：用户能提前看到列表结构，减少「空白 + 转圈」
 * 带来的卡顿感。颜色全部从传入的 theme colors 取，经典主题缺键时回落到浅灰。
 *
 * 参数：
 * - rows：占位行数（默认 6）
 * - colors：主题色对象（background/card/border）
 * - accessibilityLabel：读屏播报文案
 */
export default function ListSkeleton({
  rows = 6,
  colors = {},
  accessibilityLabel = '正在加载列表',
  testID = 'skeleton.list',
  style,
}) {
  const card = colors.card || '#FFFFFF';
  const border = colors.border || '#E0E0E0';
  const placeholder = { backgroundColor: border, opacity: 0.45 };
  const rowCount = Math.max(1, Number(rows) || 1);

  return (
    <View
      style={[styles.container, style]}
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion="polite"
    >
      {Array.from({ length: rowCount }).map((_, index) => (
        <View
          key={String(index)}
          style={[styles.row, { backgroundColor: card, borderColor: border }]}
          testID={`${testID}.row.${index}`}
        >
          <View style={[styles.leading, placeholder]} />
          <View style={styles.lines}>
            <View style={[styles.lineWide, placeholder]} />
            <View style={[styles.lineNarrow, placeholder]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 14,
    marginBottom: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  leading: {
    width: 28,
    height: 28,
    borderRadius: 8,
    marginRight: 12,
  },
  lines: {
    flex: 1,
  },
  lineWide: {
    height: 12,
    borderRadius: 4,
    width: '68%',
    marginBottom: 8,
  },
  lineNarrow: {
    height: 10,
    borderRadius: 4,
    width: '42%',
  },
});
