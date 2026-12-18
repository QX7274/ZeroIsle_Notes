/**
 * 列表骨架屏（NA-UX-11）：行数、主题占位色与读屏播报。
 */
const React = require('react');
const { render } = require('@testing-library/react-native');

const ListSkeleton = require('../ListSkeleton').default;

// jestSetup 把 StyleSheet.flatten 桩成恒等函数，这里自己摊平数组样式。
const flattenStyle = (style) =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flattenStyle))
    : style || {};

describe('ListSkeleton', () => {
  test('按 rows 渲染占位行并使用主题卡片色', () => {
    const { getByTestId, queryByTestId } = render(
      <ListSkeleton
        rows={3}
        colors={{ card: '#181818', border: '#333333' }}
        testID="skeleton.demo"
      />,
    );
    expect(getByTestId('skeleton.demo')).toBeTruthy();
    expect(getByTestId('skeleton.demo.row.0')).toBeTruthy();
    expect(getByTestId('skeleton.demo.row.2')).toBeTruthy();
    expect(queryByTestId('skeleton.demo.row.3')).toBeNull();

    const rowStyle = flattenStyle(
      getByTestId('skeleton.demo.row.0').props.style,
    );
    expect(rowStyle.backgroundColor).toBe('#181818');
    expect(rowStyle.borderColor).toBe('#333333');
  });

  test('带有进度条语义与可播报标签', () => {
    const { getByTestId } = render(
      <ListSkeleton rows={2} accessibilityLabel="正在加载笔记列表" testID="skeleton.demo" />,
    );
    const container = getByTestId('skeleton.demo');
    expect(container.props.accessibilityRole).toBe('progressbar');
    expect(container.props.accessibilityLabel).toBe('正在加载笔记列表');
    expect(container.props.accessibilityLiveRegion).toBe('polite');
  });
});
