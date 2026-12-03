/**
 * 填充开关只在原生真正支持的 surface 上出现。
 * iOS PDF 由 PDFKit 墨迹承载，无法填充；不能给用户一个拨了没反应的按钮。
 */
const React = require('react');
const { render } = require('@testing-library/react-native');

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      primary: '#2563EB',
      text: '#111111',
      card: '#FFFFFF',
      border: '#DDDDDD',
      surface: '#FFFFFF',
    },
    dark: false,
  }),
}));

jest.mock('../../common/Typography', () => {
  const RN = require('react-native');
  const ReactModule = require('react');
  return {
    Text: props => ReactModule.createElement(RN.Text, props, props.children),
  };
});

const ShapeToolSelector = require('../ShapeToolSelector').default;

const baseProps = {
  visible: true,
  onClose: () => {},
  selectedShape: null,
  onSelectShape: () => {},
  strokeWidth: 2,
  onStrokeWidthChange: () => {},
  fillEnabled: false,
  onFillToggle: () => {},
  color: '#000000',
};

describe('ShapeToolSelector fill support', () => {
  test('renders the fill toggle when the surface supports fill', () => {
    const { getByTestId } = render(<ShapeToolSelector {...baseProps} />);
    expect(getByTestId('action.shape.fillToggle')).toBeTruthy();
  });

  test('hides the fill toggle on surfaces without fill support', () => {
    const { queryByTestId } = render(
      <ShapeToolSelector {...baseProps} supportsFill={false} />,
    );
    expect(queryByTestId('action.shape.fillToggle')).toBeNull();
  });
});
