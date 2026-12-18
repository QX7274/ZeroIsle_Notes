/**
 * 正文内远端协作光标/选区层（NA-EXT-10）。
 *
 * RN 多行 TextInput 不暴露每个字符的坐标，也没有原生内联光标 API。
 * 这里用一层与编辑器同样式（等宽字体、同字号/行高/内边距）的透明 Text
 * 覆盖在 TextInput 上，按远端 position/行列把对应字符/选区染色：
 * - 光标显示为覆盖一个字符的高亮块；
 * - 选区显示为同色半透明背景；
 * - 随 TextInput 的 onScroll 用 Animated 平移，不触发整层重渲染。
 *
 * 这是可视化近似，不是原生 I 形光标；行尾/空行光标会落在该行最后一个
 * 字符上。真实设备上的像素对齐仍需验证。
 */

import React, { useMemo } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import {
  buildCursorSegments,
  buildRemoteHighlights,
  hexToRgba,
} from '../../utils/collaborationCursor';

const CollaborativeCursorOverlay = ({
  content,
  cursors,
  selections,
  collaborators,
  selfName,
  textStyle,
  scrollY,
}) => {
  const highlights = useMemo(
    () =>
      buildRemoteHighlights({
        collaborators,
        cursors,
        selections,
        content,
        selfName,
      }),
    [collaborators, cursors, selections, content, selfName],
  );

  const segments = useMemo(
    () => buildCursorSegments(content, highlights),
    [content, highlights],
  );

  if (highlights.length === 0) {
    return null;
  }

  const translateY =
    scrollY && typeof Animated?.multiply === 'function'
      ? Animated.multiply(scrollY, -1)
      : 0;

  return (
    <View
      pointerEvents="none"
      style={styles.layer}
      testID="layer.markdownEditor.remoteCursor"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={{ transform: [{ translateY }] }}>
        <Text style={[textStyle, styles.text]}>
          {segments.map((segment, index) =>
            segment.highlighted ? (
              <Text
                key={`highlight-${segment.userId}-${index}`}
                style={[
                  segment.kind === 'cursor'
                    ? styles.cursorText
                    : styles.selectionText,
                  {
                    color: segment.color,
                    backgroundColor: hexToRgba(
                      segment.color,
                      segment.kind === 'cursor' ? 0.45 : 0.24,
                    ),
                  },
                ]}
              >
                {segment.text}
              </Text>
            ) : (
              <Text key={`plain-${index}`}>{segment.text}</Text>
            ),
          )}
        </Text>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  text: {
    flex: 0,
    color: 'transparent',
  },
  cursorText: {
    fontWeight: '700',
  },
  selectionText: {},
});

export default CollaborativeCursorOverlay;
