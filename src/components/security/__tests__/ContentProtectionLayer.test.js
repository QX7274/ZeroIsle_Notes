/**
 * NA-EXT-07：内容保护全局层行为契约。
 *
 * 服务用注入桩，验证“设置真的被执行”：
 * - 水印只在开启时渲染且不拦截触摸；
 * - 应用进入后台清空剪贴板；
 * - iOS 进入非活跃状态显示隐私遮罩，回前台移除；
 * - 截屏/录屏事件转为用户提示。
 */
const React = require('react');
const {render, act} = require('@testing-library/react-native');
const {AppState, Text} = require('react-native');

const mockShowToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
};
const mockState = {settings: {security: {}}};

jest.mock('react-redux', () => ({
  useSelector: selector => selector(mockState),
}));
jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        text: '#111827',
        background: '#FFFFFF',
      },
    },
  }),
}));
jest.mock('../../common/ToastHelper', () => ({
  showToast: mockShowToast,
}));
jest.mock('react-native-vector-icons/MaterialIcons', () => {
  const ReactMock = require('react');
  const {Text: TextMock} = require('react-native');
  return function MockIcon({name}) {
    return ReactMock.createElement(TextMock, {testID: `icon.${name}`}, name);
  };
});

const ContentProtectionLayer = require('../ContentProtectionLayer').default;

const createService = () => ({
  applyScreenshotProtection: jest.fn(async () => ({
    supported: true,
    applied: true,
    mode: 'prevent',
  })),
  clearClipboard: jest.fn(async () => ({cleared: true, native: true})),
  subscribeScreenSecurityEvents: jest.fn(() => jest.fn()),
});

const renderLayer = (service, platform = 'android', children = null) =>
  render(
    <ContentProtectionLayer service={service} platform={platform}>
      {children || <Text>正文</Text>}
    </ContentProtectionLayer>,
  );

describe('ContentProtectionLayer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockState.settings.security = {};
  });

  test('关闭时不渲染水印，并下发关闭截屏保护', async () => {
    const service = createService();
    const {queryByTestId} = renderLayer(service);
    expect(queryByTestId('overlay.contentWatermark')).toBeNull();
    expect(service.applyScreenshotProtection).toHaveBeenCalledWith(false);
  });

  test('开启水印后按文案平铺，且不拦截触摸', () => {
    mockState.settings.security = {
      watermarkEnabled: true,
      watermarkText: '内部资料',
    };
    const service = createService();
    const {getByTestId, getAllByText} = renderLayer(service);
    const overlay = getByTestId('overlay.contentWatermark', {
      includeHiddenElements: true,
    });
    expect(overlay.props.pointerEvents).toBe('none');
    expect(
      getAllByText('内部资料', {includeHiddenElements: true}).length,
    ).toBeGreaterThan(0);
  });

  test('水印文案为空时不渲染空层', () => {
    mockState.settings.security = {
      watermarkEnabled: true,
      watermarkText: '   ',
    };
    const {queryByTestId} = renderLayer(createService());
    expect(queryByTestId('overlay.contentWatermark')).toBeNull();
  });

  test('剪贴板保护开启时，进入后台清空剪贴板', () => {
    mockState.settings.security = {clipboardProtection: true};
    let appStateHandler = null;
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      appStateHandler = handler;
      return {remove};
    });
    const service = createService();
    renderLayer(service);
    expect(appStateHandler).toBeTruthy();

    act(() => {
      appStateHandler('background');
    });
    expect(service.clearClipboard).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    AppState.addEventListener.mockRestore();
  });

  test('剪贴板保护关闭时进入后台不清空', () => {
    let appStateHandler = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      appStateHandler = handler;
      return {remove: jest.fn()};
    });
    const service = createService();
    renderLayer(service);
    act(() => {
      appStateHandler('background');
    });
    expect(service.clearClipboard).not.toHaveBeenCalled();
    AppState.addEventListener.mockRestore();
  });

  test('iOS 截屏保护开启后，非活跃状态隐藏内容，回前台恢复', () => {
    mockState.settings.security = {screenshotProtection: true};
    let appStateHandler = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      appStateHandler = handler;
      return {remove: jest.fn()};
    });
    const service = createService();
    const {queryByTestId} = renderLayer(service, 'ios');
    expect(queryByTestId('overlay.privacyCover')).toBeNull();

    act(() => {
      appStateHandler('inactive');
    });
    expect(queryByTestId('overlay.privacyCover')).toBeTruthy();

    act(() => {
      appStateHandler('active');
    });
    expect(queryByTestId('overlay.privacyCover')).toBeNull();
    AppState.addEventListener.mockRestore();
  });

  test('Android 进入后台不使用 JS 隐私遮罩（由 FLAG_SECURE 负责）', () => {
    mockState.settings.security = {screenshotProtection: true};
    let appStateHandler = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      appStateHandler = handler;
      return {remove: jest.fn()};
    });
    const service = createService();
    const {queryByTestId} = renderLayer(service, 'android');
    act(() => {
      appStateHandler('inactive');
    });
    expect(queryByTestId('overlay.privacyCover')).toBeNull();
    AppState.addEventListener.mockRestore();
  });

  test('截屏与录屏事件转为用户提示', () => {
    mockState.settings.security = {screenshotProtection: true};
    const service = createService();
    let handlers = null;
    service.subscribeScreenSecurityEvents.mockImplementation(nextHandlers => {
      handlers = nextHandlers;
      return jest.fn();
    });
    renderLayer(service, 'ios');

    expect(service.subscribeScreenSecurityEvents).toHaveBeenCalledWith(
      expect.any(Object),
      {platform: 'ios'},
    );
    act(() => {
      handlers.onScreenshot();
    });
    expect(mockShowToast.warning).toHaveBeenCalledWith(
      '检测到截屏，请注意保护敏感内容',
    );

    act(() => {
      handlers.onCaptureChange({captured: true});
    });
    expect(mockShowToast.warning).toHaveBeenCalledWith(
      '屏幕正在被录制，请注意内容安全',
    );

    act(() => {
      handlers.onCaptureChange({captured: false});
    });
    expect(mockShowToast.info).toHaveBeenCalledWith('屏幕录制已结束');
  });

  test('未开启截屏保护时不订阅系统事件', () => {
    const service = createService();
    renderLayer(service, 'ios');
    expect(service.subscribeScreenSecurityEvents).not.toHaveBeenCalled();
  });
});
