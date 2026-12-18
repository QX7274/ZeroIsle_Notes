/**
 * NA-EXT-07：应用锁服务契约。
 *
 * 只验证服务层与 Keychain/bcrypt 的交互，不涉及真实钥匙串或传感器；
 * 生物识别在 Android 可能只支持指纹，必须保留 PIN 兜底。
 */
const Keychain = require('react-native-keychain');
const mockBcrypt = {
  genSaltSync: jest.fn(() => 'salt'),
  hashSync: jest.fn(pin => `hash:${pin}`),
  compareSync: jest.fn((pin, hash) => hash === `hash:${pin}`),
};
const securityService = require('../securityService').default;
const {
  isValidPin,
  normalizePin,
  setPin,
  hasPin,
  verifyPin,
  clearPin,
  isBiometricAvailable,
  enableBiometric,
  disableBiometric,
  authenticateBiometric,
  PIN_SERVICE,
  BIOMETRIC_SERVICE,
} = require('../securityService');

jest.mock('../../../utils/bcryptInit', () => ({
  getBcrypt: () => mockBcrypt,
}));

describe('securityService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Keychain.getGenericPassword.mockResolvedValue(null);
    Keychain.setGenericPassword.mockResolvedValue(true);
    Keychain.resetGenericPassword.mockResolvedValue(true);
  });

  test('PIN 只接受 4-6 位数字并截断非数字输入', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('12a4')).toBe(false);
    expect(normalizePin('12a3-4567')).toBe('123456');
  });

  test('setPin 写入 bcrypt 哈希而不是明文', async () => {
    await setPin('1234');

    expect(mockBcrypt.hashSync).toHaveBeenCalledWith('1234', 'salt');
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'app-lock',
      'hash:1234',
      expect.objectContaining({ service: PIN_SERVICE }),
    );
    const stored = Keychain.setGenericPassword.mock.calls[0][1];
    expect(stored).not.toBe('1234');
  });

  test('非法 PIN 拒绝写入，避免建立无法解锁的空锁', async () => {
    await expect(setPin('12')).rejects.toThrow('4-6 位数字');
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('hasPin/verifyPin 读取同一条 Keychain 记录', async () => {
    Keychain.getGenericPassword.mockResolvedValue({ password: 'hash:1234' });

    await expect(hasPin()).resolves.toBe(true);
    await expect(verifyPin('1234')).resolves.toBe(true);
    await expect(verifyPin('9999')).resolves.toBe(false);
    expect(Keychain.getGenericPassword).toHaveBeenCalledWith({ service: PIN_SERVICE });
  });

  test('没有 PIN 或读取失败时安全返回 false', async () => {
    await expect(hasPin()).resolves.toBe(false);
    await expect(verifyPin('1234')).resolves.toBe(false);

    Keychain.getGenericPassword.mockRejectedValue(new Error('keychain unavailable'));
    await expect(hasPin()).resolves.toBe(false);
    await expect(verifyPin('1234')).resolves.toBe(false);
  });

  test('clearPin 按 service 清理，失败不抛出', async () => {
    Keychain.resetGenericPassword.mockRejectedValueOnce(new Error('busy'));

    await expect(clearPin()).resolves.toBeUndefined();
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service: PIN_SERVICE });
  });

  test('生物识别可用性取决于系统返回的 BiometryType', async () => {
    Keychain.getSupportedBiometryType.mockResolvedValueOnce(null);
    await expect(isBiometricAvailable()).resolves.toBe(false);

    Keychain.getSupportedBiometryType.mockResolvedValueOnce('FaceID');
    await expect(isBiometricAvailable()).resolves.toBe(true);
  });

  test('启用生物识别用受保护访问控制写入解锁令牌', async () => {
    await enableBiometric();

    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'biometric-unlock',
      'zeroisle',
      expect.objectContaining({
        service: BIOMETRIC_SERVICE,
        accessControl: 'BIOMETRY_ANY_OR_DEVICE_PASSCODE',
      }),
    );
  });

  test('authenticateBiometric 把取消/失败都折算为 false', async () => {
    Keychain.getGenericPassword.mockResolvedValueOnce({ password: 'zeroisle' });
    await expect(authenticateBiometric()).resolves.toBe(true);

    Keychain.getGenericPassword.mockResolvedValueOnce(false);
    await expect(authenticateBiometric()).resolves.toBe(false);

    Keychain.getGenericPassword.mockRejectedValueOnce(new Error('user cancel'));
    await expect(authenticateBiometric()).resolves.toBe(false);
  });

  test('关闭生物识别清理独立 service，不影响 PIN', async () => {
    await disableBiometric();
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({
      service: BIOMETRIC_SERVICE,
    });
    expect(Keychain.resetGenericPassword).not.toHaveBeenCalledWith({
      service: PIN_SERVICE,
    });
  });

  test('默认配置保持全部关闭', () => {
    expect(securityService.DEFAULT_SECURITY_SETTINGS).toMatchObject({
      appLockEnabled: false,
      biometricEnabled: false,
      autoLockEnabled: false,
    });
  });
});
