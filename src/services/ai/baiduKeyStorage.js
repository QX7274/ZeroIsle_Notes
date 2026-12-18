/**
 * 百度 AI 密钥安全存储（AUD-G-011）。
 *
 * 旧实现把 API Key / Secret Key 序列化成 JSON 直接写进 Realm 的
 * `StorageItem`，设备取证、Realm 文件拷贝或备份都能直接读到明文。
 * 现在真实密钥只进 Keychain，Realm 仅保留「storage: keychain」引用标记；
 * 读取时会把旧版本的明文配置迁移进 Keychain 并覆盖掉 Realm 明文。
 */
import secureStorage from '../../utils/secureStorage';

export const BAIDU_KEYCHAIN_KEYS = {
  apiKey: 'zeroisle.ai.baidu.apiKey',
  secretKey: 'zeroisle.ai.baidu.secretKey',
};

// 写入 Realm 的引用标记。不包含任何密钥内容。
export const BAIDU_CONFIG_REFERENCE = JSON.stringify({storage: 'keychain'});

export const saveBaiduKeys = async (apiKey, secretKey) => {
  await secureStorage.setItem(BAIDU_KEYCHAIN_KEYS.apiKey, apiKey || '');
  await secureStorage.setItem(BAIDU_KEYCHAIN_KEYS.secretKey, secretKey || '');
};

export const loadBaiduKeys = async () => {
  const [apiKey, secretKey] = await Promise.all([
    secureStorage.getItem(BAIDU_KEYCHAIN_KEYS.apiKey),
    secureStorage.getItem(BAIDU_KEYCHAIN_KEYS.secretKey),
  ]);
  return {
    apiKey: apiKey || '',
    secretKey: secretKey || '',
  };
};

export const clearBaiduKeys = async () => {
  await Promise.all([
    secureStorage.removeItem(BAIDU_KEYCHAIN_KEYS.apiKey),
    secureStorage.removeItem(BAIDU_KEYCHAIN_KEYS.secretKey),
  ]);
};
