/**
 * Toast 展示行为（UX-02）：
 * - 尊重调用方时长并做上下限夹取；
 * - 通过 live region 让读屏播报，错误使用 assertive；
 * - 噪音消息仍被抑制。
 */
const React = require('react');
const { render } = require('@testing-library/react-native');

let mockReduceMotion = false;

jest.mock('../../../context/AccessibilityContext', () => ({
  useAccessibility: () => ({ isReduceMotionEnabled: mockReduceMotion }),
}));

let mockToast = {
  visible: true,
  message: '已保存',
  type: 'success',
  duration: 4500,
};
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
  useSelector: () => mockToast,
  useDispatch: () => mockDispatch,
}));

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colors: {
      text: '#111111',
      info: '#0EA5E9',
      success: '#16A34A',
      error: '#DC2626',
      warning: '#D97706',
    },
  }),
}));

jest.mock('../../../redux/slices/uiSlice', () => ({
  selectToast: jest.fn(),
  hideToast: jest.fn(() => ({ type: 'ui/hideToast' })),
}));

const Toast = require('../Toast').default;

const toast = (overrides = {}) => {
  mockToast = {
    visible: true,
    message: '已保存',
    type: 'success',
    duration: 4500,
    ...overrides,
  };
  return render(React.createElement(Toast));
};

describe('Toast（UX-02）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReduceMotion = false;
    jest.useFakeTimers();
    jest.spyOn(global, 'setTimeout');
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('按调用方时长设置自动隐藏，并暴露读屏 live region', () => {
    const { getByTestId } = toast({ duration: 4500 });
    const container = getByTestId('toast.container');

    expect(global.setTimeout).toHaveBeenCalledWith(expect.any(Function), 4500);
    expect(container.props.accessibilityLiveRegion).toBe('polite');
    expect(container.props.accessibilityRole).toBe('alert');
    expect(getByTestId('toast.message').props.accessibilityLabel).toBe('已保存');
  });

  test('错误提示使用 assertive 播报', () => {
    const { getByTestId } = toast({ type: 'error', message: '保存失败' });

    expect(getByTestId('toast.container').props.accessibilityLiveRegion).toBe(
      'assertive',
    );
  });

  test('过短/过长/非法时长被夹取到安全区间', () => {
    toast({ duration: 100 });
    expect(global.setTimeout).toHaveBeenLastCalledWith(
      expect.any(Function),
      1500,
    );

    toast({ duration: 999999 });
    expect(global.setTimeout).toHaveBeenLastCalledWith(
      expect.any(Function),
      10000,
    );

    toast({ duration: undefined });
    expect(global.setTimeout).toHaveBeenLastCalledWith(
      expect.any(Function),
      3000,
    );
  });

  test('噪音消息不渲染', () => {
    const { toJSON } = toast({ message: '网络连接失败' });

    expect(toJSON()).toBeNull();
  });

  test('NA-UX-22：系统减弱动态开启时淡入时长为 0', () => {
    mockReduceMotion = true;
    const Animated = require('react-native').Animated;
    const timingSpy = jest.spyOn(Animated, 'timing');

    toast();

    expect(timingSpy).toHaveBeenCalled();
    expect(timingSpy.mock.calls[0][1]).toMatchObject({ duration: 0 });
  });
});
