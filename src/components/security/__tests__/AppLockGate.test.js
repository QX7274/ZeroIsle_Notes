/**
 * NA-EXT-07：应用锁门禁。
 *
 * 验证冷启动锁定、无 PIN 自动放行（避免锁死）、后台超时重新锁定，
 * 以及解锁后遮罩消失。锁屏界面本身用桩替代。
 */
const React = require('react');
const { render, fireEvent, waitFor, act } = require('@testing-library/react-native');
const { AppState } = require('react-native');

jest.mock('../AppLockScreen', () => {
  const ReactInner = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return function MockAppLockScreen({ onUnlocked }) {
    return ReactInner.createElement(
      TouchableOpacity,
      { testID: 'mock.appLock.unlock', onPress: onUnlocked },
      ReactInner.createElement(Text, null, 'locked'),
    );
  };
});

const { AppLockGateView } = require('../AppLockGate');

const mockService = {
  hasPin: jest.fn(async () => true),
};

const renderGate = (props = {}) =>
  render(
    <AppLockGateView service={mockService} {...props}>
      <></>
    </AppLockGateView>,
  );

describe('AppLockGateView', () => {
  let appStateHandler;
  beforeEach(() => {
    jest.clearAllMocks();
    mockService.hasPin.mockResolvedValue(true);
    appStateHandler = null;
    AppState.currentState = 'active';
    AppState.addEventListener = jest.fn((event, handler) => {
      appStateHandler = handler;
      return { remove: jest.fn() };
    });
  });

  test('开启应用锁且已设置 PIN 时立即显示遮罩，解锁后消失', async () => {
    const { getByTestId, queryByTestId } = renderGate({ enabled: true });

    await waitFor(() => expect(getByTestId('overlay.appLock')).toBeTruthy());
    fireEvent.press(getByTestId('mock.appLock.unlock'));
    expect(queryByTestId('overlay.appLock')).toBeNull();
  });

  test('未开启应用锁时不渲染遮罩', () => {
    const { queryByTestId } = renderGate({ enabled: false });
    expect(queryByTestId('overlay.appLock')).toBeNull();
  });

  test('开关开启但 Keychain 没有 PIN 时自动放行，避免锁死', async () => {
    mockService.hasPin.mockResolvedValue(false);
    const { queryByTestId } = renderGate({ enabled: true });

    await waitFor(() => expect(queryByTestId('overlay.appLock')).toBeNull());
  });

  test('后台停留超过阈值后回到前台重新锁定', async () => {
    const { getByTestId, queryByTestId } = renderGate({
      enabled: true,
      autoLockEnabled: true,
      autoLockTimeout: 60000,
    });

    await waitFor(() => expect(getByTestId('overlay.appLock')).toBeTruthy());
    fireEvent.press(getByTestId('mock.appLock.unlock'));
    expect(queryByTestId('overlay.appLock')).toBeNull();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1000);
    act(() => appStateHandler('background'));
    nowSpy.mockReturnValue(62000);
    act(() => appStateHandler('active'));

    expect(getByTestId('overlay.appLock')).toBeTruthy();
    nowSpy.mockRestore();
  });

  test('未开启自动锁屏时后台返回不重新锁定', async () => {
    const { getByTestId, queryByTestId } = renderGate({
      enabled: true,
      autoLockEnabled: false,
      autoLockTimeout: 1,
    });

    await waitFor(() => expect(getByTestId('overlay.appLock')).toBeTruthy());
    fireEvent.press(getByTestId('mock.appLock.unlock'));

    act(() => appStateHandler('background'));
    act(() => appStateHandler('active'));

    expect(queryByTestId('overlay.appLock')).toBeNull();
  });
});
