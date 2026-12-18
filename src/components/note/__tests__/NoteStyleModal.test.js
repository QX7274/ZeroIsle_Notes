/**
 * 笔记样式弹窗（NA-UX-09/10）：响应式宽度、主题色、创建回调与字体缩放上限。
 */
const React = require('react');
const { render, fireEvent } = require('@testing-library/react-native');
const mockRN = require('react-native');

// 样式预览的 svg 在测试里只验证结构，不进入 react-native-svg 的取色逻辑
// （jestSetup 的 processColor 桩会让它打印大量无效颜色告警）。
jest.mock('react-native-svg', () => {
  const ReactLocal = require('react');
  const host = name => props =>
    ReactLocal.createElement(name, props, props && props.children);
  return {
    __esModule: true,
    default: host('Svg'),
    Svg: host('Svg'),
    Rect: host('Rect'),
    Line: host('Line'),
    Circle: host('Circle'),
  };
});

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#6A5ACD',
      background: '#FFFFFF',
      card: '#FFFFFF',
      surface: '#FAFAFA',
      text: '#111111',
      textSecondary: '#666666',
      border: '#DDDDDD',
      onPrimary: '#F0F0F0',
    },
  }),
}));

const {
  MAX_FONT_SIZE_MULTIPLIER,
  TABLET_MODAL_MAX_WIDTH,
} = require('../../../utils/responsiveLayout');
const NoteStyleModal = require('../NoteStyleModal').default;

describe('NoteStyleModal', () => {
  const originalUseWindowDimensions = mockRN.useWindowDimensions;

  afterEach(() => {
    mockRN.useWindowDimensions = originalUseWindowDimensions;
  });

  test('窄屏弹窗宽度按比例收缩，平板上限 560', () => {
    mockRN.useWindowDimensions = () => ({
      width: 375,
      height: 812,
      scale: 1,
      fontScale: 1,
    });
    const narrow = render(
      <NoteStyleModal visible onClose={jest.fn()} onSelect={jest.fn()} />,
    );
    expect(narrow.getByTestId('modal.noteStyle').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ width: 345 })]),
    );
    narrow.unmount();

    mockRN.useWindowDimensions = () => ({
      width: 1024,
      height: 768,
      scale: 1,
      fontScale: 1,
    });
    const tablet = render(
      <NoteStyleModal visible onClose={jest.fn()} onSelect={jest.fn()} />,
    );
    expect(tablet.getByTestId('modal.noteStyle').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ width: TABLET_MODAL_MAX_WIDTH }),
      ]),
    );
  });

  test('选择样式并输入名称后回传 id 与名称', () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const { getByTestId } = render(
      <NoteStyleModal visible onClose={onClose} onSelect={onSelect} />,
    );

    fireEvent.press(getByTestId('option.noteStyle.grid'));
    fireEvent.changeText(getByTestId('input.noteStyle.name'), ' 周会记录 ');
    fireEvent.press(getByTestId('action.noteStyle.create'));

    expect(onSelect).toHaveBeenCalledWith('grid', '周会记录');
    expect(onClose).toHaveBeenCalled();
  });

  test('确认按钮文字使用 onPrimary，文本限制字体缩放', () => {
    const { getByText, getByTestId } = render(
      <NoteStyleModal visible onClose={jest.fn()} onSelect={jest.fn()} />,
    );

    const confirmText = getByText('创建笔记');
    expect(confirmText.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ color: '#F0F0F0' }),
      ]),
    );
    expect(confirmText.props.maxFontSizeMultiplier).toBe(
      MAX_FONT_SIZE_MULTIPLIER,
    );
    expect(getByTestId('modal.noteStyle').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: '#FAFAFA' }),
      ]),
    );
    expect(getByText('选择笔记样式').props.maxFontSizeMultiplier).toBe(
      MAX_FONT_SIZE_MULTIPLIER,
    );
    // NA-UX-15：弹窗外层是键盘避让容器，名称输入框不被键盘遮挡。
    expect(getByTestId('overlay.noteStyle').type).toBe('KeyboardAvoidingView');
  });
});
