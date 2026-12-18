/**
 * 笔记差异视图（NA-UX-07/08/09）：中文标签、主题化 diff 行、字体缩放上限。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');
const DiffView = require('../DiffView').default;
const {
  MAX_FONT_SIZE_MULTIPLIER,
} = require('../../../../utils/responsiveLayout');

const darkTheme = {
  colors: {
    card: '#1E1E1E',
    background: '#121212',
    text: '#F5F5F5',
    border: '#333333',
    primary: '#6A5ACD',
    success: '#22C55E',
    error: '#EF4444',
  },
};

describe('DiffView', () => {
  test('标签与空态为中文', () => {
    const { getByText } = render(<DiffView titleDiff={[]} contentDiff={[]} />);

    expect(getByText('标题')).toBeTruthy();
    expect(getByText('正文')).toBeTruthy();
    expect(getByText('没有差异')).toBeTruthy();
  });

  test('暗色主题下各种 diff 行使用主题化背景与文字色', () => {
    const { getByText } = render(
      <DiffView
        theme={darkTheme}
        contentDiff={['@@ -1 +1 @@', '-旧内容', '+新内容', ' 未变内容']}
      />,
    );

    const meta = getByText('@@ -1 +1 @@');
    expect(meta.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#6A5ACD22' }),
      ]),
    );
    expect(meta.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ color: '#F5F5F5' }),
      ]),
    );

    expect(getByText('-旧内容').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#EF444422' }),
      ]),
    );
    expect(getByText('+新内容').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#22C55E22' }),
      ]),
    );
    expect(getByText(' 未变内容').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#1E1E1E' }),
      ]),
    );
  });

  test('无主题时保留浅色行背景，所有文本限制字体缩放', () => {
    const { getByText } = render(
      <DiffView contentDiff={['+新内容']} />,
    );

    const line = getByText('+新内容');
    expect(line.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#E6FFED' }),
      ]),
    );
    expect(line.props.maxFontSizeMultiplier).toBe(MAX_FONT_SIZE_MULTIPLIER);
    expect(getByText('标题').props.maxFontSizeMultiplier).toBe(
      MAX_FONT_SIZE_MULTIPLIER,
    );
  });

  test('切换到标题页签后展示标题差异', () => {
    const { getByText, queryByText } = render(
      <DiffView titleDiff={['+新标题']} contentDiff={['+新正文']} />,
    );

    expect(queryByText('+新标题')).toBeNull();
    fireEvent.press(getByText('标题'));
    expect(getByText('+新标题')).toBeTruthy();
    expect(queryByText('+新正文')).toBeNull();
  });
});
