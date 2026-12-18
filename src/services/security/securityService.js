/**
 * 应用锁与生物识别（NA-EXT-07）。
 *
 * PIN 只以 bcrypt 哈希存 Keychain（`com.zeroisle.applock.pin`），Redux 里仅保留
 * 开关与超时配置；生物识别用一条带 `BIOMETRY_ANY_OR_DEVICE_PASSCODE` 访问控制的
 * Keychain 记录，读取时由系统弹出验证框。
 *
 * 注意：`react-native-keychain` 在部分 Android 设备只支持指纹强生物识别，
 * 人脸/虹膜会失败；调用方必须保留 PIN 作为兜底，不能把生物识别当唯一解锁方式。
 */

import * as Keychain from 'react-native-keychain';
import { getBcrypt } from '../../utils/bcryptInit';

export const PIN_SERVICE = 'com.zeroisle.applock.pin';
export const BIOMETRIC_SERVICE = 'com.zeroisle.applock.biometric';
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 6;
export const PIN_HASH_ROUNDS = 8;

export const DEFAULT_SECURITY_SETTINGS = Object.freeze({
  appLockEnabled: false,
  biometricEnabled: false,
  autoLockEnabled: false,
  autoLockTimeout: 300000,
});

export const normalizePin = value =>
  String(value == null ? '' : value)
    .replace(/\D/g, '')
    .slice(0, PIN_MAX_LENGTH);

export const isValidPin = value => {
  const pin = String(value == null ? '' : value);
  return (
    pin.length >= PIN_MIN_LENGTH &&
    pin.length <= PIN_MAX_LENGTH &&
    /^\d+$/.test(pin)
  );
};

/** 保存 PIN（覆盖旧值）；非法 PIN 直接抛错，避免写入空锁。 */
export const setPin = async pin => {
  const value = String(pin == null ? '' : pin);
  if (!isValidPin(value)) {
    throw new Error(`PIN 需为 ${PIN_MIN_LENGTH}-${PIN_MAX_LENGTH} 位数字`);
  }
  const bcrypt = getBcrypt();
  if (!bcrypt) {
    throw new Error('本地加密组件不可用，无法保存 PIN');
  }
  const hash = bcrypt.hashSync(value, bcrypt.genSaltSync(PIN_HASH_ROUNDS));
  await Keychain.setGenericPassword('app-lock', hash, {
    service: PIN_SERVICE,
    accessible: Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return true;
};

/** 是否已经设置过 PIN。Keychain 读取失败按“没有 PIN”处理，避免把用户锁在门外。 */
export const hasPin = async () => {
  try {
    const credentials = await Keychain.getGenericPassword({ service: PIN_SERVICE });
    return Boolean(credentials && credentials.password);
  } catch {
    return false;
  }
};

export const verifyPin = async pin => {
  try {
    const credentials = await Keychain.getGenericPassword({ service: PIN_SERVICE });
    if (!credentials || !credentials.password) {
      return false;
    }
    const bcrypt = getBcrypt();
    if (!bcrypt) {
      return false;
    }
    return bcrypt.compareSync(String(pin == null ? '' : pin), credentials.password);
  } catch {
    return false;
  }
};

export const clearPin = async () => {
  try {
    await Keychain.resetGenericPassword({ service: PIN_SERVICE });
  } catch {
    // 清理失败不应阻断关闭应用锁；下次设置会覆盖旧记录。
  }
};

export const isBiometricAvailable = async () => {
  try {
    if (typeof Keychain.getSupportedBiometryType !== 'function') {
      return false;
    }
    return Boolean(await Keychain.getSupportedBiometryType());
  } catch {
    return false;
  }
};

/**
 * 写入受生物识别保护的解锁令牌。没有可用生物识别/未录入指纹时系统会拒绝，
 * 调用方应提示用户并保持开关关闭。
 */
export const enableBiometric = async () => {
  await Keychain.setGenericPassword('biometric-unlock', 'zeroisle', {
    service: BIOMETRIC_SERVICE,
    accessControl:
      Keychain.ACCESS_CONTROL?.BIOMETRY_ANY_OR_DEVICE_PASSCODE,
    accessible: Keychain.ACCESSIBLE?.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return true;
};

export const disableBiometric = async () => {
  try {
    await Keychain.resetGenericPassword({ service: BIOMETRIC_SERVICE });
  } catch {
    // 关闭开关时清理失败不阻断，旧记录下次启用会被覆盖。
  }
};

/** 调起系统生物识别；用户取消、验证失败或设备不支持都返回 false。 */
export const authenticateBiometric = async () => {
  try {
    const credentials = await Keychain.getGenericPassword({
      service: BIOMETRIC_SERVICE,
      authenticationPrompt: {
        title: '解锁零屿笔记',
        subtitle: '验证身份后继续使用',
        cancel: '使用 PIN',
      },
    });
    return Boolean(credentials && credentials.password);
  } catch {
    return false;
  }
};

export default {
  PIN_SERVICE,
  BIOMETRIC_SERVICE,
  DEFAULT_SECURITY_SETTINGS,
  normalizePin,
  isValidPin,
  setPin,
  hasPin,
  verifyPin,
  clearPin,
  isBiometricAvailable,
  enableBiometric,
  disableBiometric,
  authenticateBiometric,
};
