/**
 * 分页笔记页缩略图（NA-PAGED-09）。
 *
 * 用 react-native-svg 把 exportNote 得到的页面数据画成小预览：
 * 笔迹 → Path，文本 → SvgText，图片 → 真实位图（bitmapBase64）或灰色占位，
 * 纸张样式 → 淡色横线/网格/点阵。
 *
 * 图片覆盖层用 RN Image 绝对定位在 Svg 之上，避免把大 base64 塞进 SVG
 * 图像节点；缩略图条用 FlatList 虚拟化，200 页时只解码可见页。
 */
import React, { useMemo } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import {
  buildPageThumbnail,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_WIDTH,
} from '../../screens/note/pageThumbnail';

const PAPER_LINE_COLOR = '#E3E6EA';
const PAPER_STEP = 10;
const PAPER_START = 12;

const buildPaperMarks = (paperStyle, width, height) => {
  if (paperStyle !== 'lined' && paperStyle !== 'grid' && paperStyle !== 'dotted') {
    return [];
  }
  const marks = [];
  if (paperStyle === 'dotted') {
    for (let y = PAPER_START; y < height; y += 8) {
      for (let x = 6; x < width; x += 8) {
        marks.push({ kind: 'dot', x, y });
      }
    }
    return marks;
  }
  for (let y = PAPER_START; y < height; y += PAPER_STEP) {
    marks.push({ kind: 'line', x1: 0, y1: y, x2: width, y2: y });
  }
  if (paperStyle === 'grid') {
    for (let x = PAPER_START; x < width; x += PAPER_STEP) {
      marks.push({ kind: 'line', x1: x, y1: 0, x2: x, y2: height });
    }
  }
  return marks;
};

export default function PageThumbnail({
  page,
  width = THUMBNAIL_WIDTH,
  height = THUMBNAIL_HEIGHT,
  paperStyle = 'blank',
  testID,
}) {
  const model = useMemo(
    () => buildPageThumbnail(page, { width, height }),
    [page, width, height],
  );
  const paperMarks = useMemo(
    () => buildPaperMarks(paperStyle, width, height),
    [paperStyle, width, height],
  );
  const imageItems = model.items.filter(item => item.kind === 'image');
  const vectorItems = model.items.filter(item => item.kind !== 'image');

  return (
    <View
      style={[styles.container, { width, height }]}
      testID={testID}
      pointerEvents="none"
      accessible={false}
    >
      <Svg width={width} height={height}>
        <Rect x={0} y={0} width={width} height={height} fill="#FFFFFF" />
        {paperMarks.map((mark, index) => {
          if (mark.kind === 'dot') {
            return (
              <Circle
                key={`paper-dot-${index}`}
                cx={mark.x}
                cy={mark.y}
                r={0.7}
                fill={PAPER_LINE_COLOR}
              />
            );
          }
          return (
            <Line
              key={`paper-line-${index}`}
              x1={mark.x1}
              y1={mark.y1}
              x2={mark.x2}
              y2={mark.y2}
              stroke={PAPER_LINE_COLOR}
              strokeWidth={0.6}
            />
          );
        })}
        {vectorItems.map((item, index) => {
          if (item.kind === 'path') {
            return (
              <Path
                key={`path-${index}`}
                d={item.d}
                stroke={item.color}
                strokeWidth={item.strokeWidth}
                strokeOpacity={item.opacity}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            );
          }
          if (item.kind === 'rect') {
            return (
              <Rect
                key={`rect-${index}`}
                x={item.x}
                y={item.y}
                width={item.width}
                height={item.height}
                fill="#D8D8D8"
              />
            );
          }
          return (
            <SvgText
              key={`text-${index}`}
              x={item.x}
              y={item.y}
              fontSize={item.fontSize}
              fill={item.color}
            >
              {item.text}
            </SvgText>
          );
        })}
      </Svg>
      {imageItems.map((item, index) => (
        <Image
          key={`image-${index}`}
          source={{ uri: item.uri }}
          resizeMode="cover"
          accessible={false}
          style={[
            styles.image,
            {
              left: item.x,
              top: item.y,
              width: item.width,
              height: item.height,
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  image: {
    position: 'absolute',
  },
});
