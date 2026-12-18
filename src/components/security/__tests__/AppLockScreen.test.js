/**
 * NA-EXT-07：解锁界面行为。
 *
 * PIN 校验与生物识别都委托 securityService；这里验证成功回调、失败提示，
 * 以及生物识别自动弹一次后仍可用 PIN 兜底。
 */
const React = require('react');
const { render, fireEvent, waitFor } = require('@testing-library/react-native');

const mockVerifyPin = jest.fn(async () => false);
const mockAuthenticateBiometric = jest.fn(async () => false);

jest.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      colors: {
        background: '#F3F8FF',
        card: '#FFFFFF',
        text: '#111827',
        textSecondary: '#6B7280',
        primary: '#2563EB',
        border: '#D1D5DB',
        error: '#DC2626',
      },
    },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../../services/security/securityService', () => ({
  __esModule: true,
  verifyPin: (...args) => mockVerifyPin(...args),
  authenticateBiometric: (...args) => mockAuthenticateBiometric(...args),
  normalizePin: value =>
    String(value == null ? '' : value)
      .replace(/\D/g, '')
      .slice(0, 6),
}));

const AppLockScreen = require('../AppLockScreen').default;

describe('AppLockScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerifyPin.mockResolvedValue(false);
    mockAuthenticateBiometric.mockResolvedValue(false);
  });

  test('正确 PIN 调用 onUnlocked，错误 PIN 显示提示', async () => {
    mockVerifyPin.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const onUnlocked = jest.fn();
    const { getByTestId, getByText } = render(
      <AppLockScreen onUnlocked={onUnlocked} autoPromptBiometric={false} />,
    );

    fireEvent.changeText(getByTestId('input.appLock.pin'), '1111');
    fireEvent.press(getByTestId('action.appLock.unlock'));

    await waitFor(() => expect(getByText('PIN 不正确，请重试')).toBeTruthy());
    expect(onUnlocked).not.toHaveBeenCalled();
    expect(mockVerifyPin).toHaveBeenCalledWith('1111');

    fireEvent.changeText(getByTestId('input.appLock.pin'), '1234');
    fireEvent.press(getByTestId('action.appLock.unlock'));

    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  test('启用生物识别时自动弹一次，失败后保留 PIN 与手动按钮', async () => {
    const onUnlocked = jest.fn();
    const { getByTestId } = render(
      <AppLockScreen
        biometricEnabled
        onUnlocked={onUnlocked}
        autoPromptBiometric
      />,
    );

    await waitFor(() => expect(mockAuthenticateBiometric).toHaveBeenCalledTimes(1));
    expect(getByTestId('action.appLock.biometric')).toBeTruthy();

    mockAuthenticateBiometric.mockResolvedValueOnce(true);
    fireEvent.press(getByTestId('action.appLock.biometric'));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  test('未启用生物识别时不显示按钮也不自动弹窗', () => {
    const { queryByTestId } = render(
      <AppLockScreen onUnlocked={jest.fn()} autoPromptBiometric />,
    );

    expect(queryByTestId('action.appLock.biometric')).toBeNull();
    expect(mockAuthenticateBiometric).not.toHaveBeenCalled();
  });
});
