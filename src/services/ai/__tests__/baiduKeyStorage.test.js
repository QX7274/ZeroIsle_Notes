/**
 * AUD-G-011：百度 AI Key/Secret 只进 Keychain，Realm 只存引用。
 */
jest.mock('../../../utils/secureStorage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

import secureStorage from '../../../utils/secureStorage';
import {
  BAIDU_CONFIG_REFERENCE,
  BAIDU_KEYCHAIN_KEYS,
  clearBaiduKeys,
  loadBaiduKeys,
  saveBaiduKeys,
} from '../baiduKeyStorage';

describe('百度 AI 密钥安全存储（AUD-G-011）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('保存时把 apiKey 与 secretKey 分别写入 Keychain 服务', async () => {
    await saveBaiduKeys('api-123', 'secret-456');

    expect(secureStorage.setItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.apiKey,
      'api-123',
    );
    expect(secureStorage.setItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.secretKey,
      'secret-456',
    );
  });

  test('读取时从 Keychain 取回两把密钥，缺省为空串', async () => {
    secureStorage.getItem
      .mockResolvedValueOnce('api-123')
      .mockResolvedValueOnce(null);

    await expect(loadBaiduKeys()).resolves.toEqual({
      apiKey: 'api-123',
      secretKey: '',
    });
    expect(secureStorage.getItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.apiKey,
    );
    expect(secureStorage.getItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.secretKey,
    );
  });

  test('Realm 引用标记不包含任何密钥字段', () => {
    expect(BAIDU_CONFIG_REFERENCE).toBe('{"storage":"keychain"}');
    expect(BAIDU_CONFIG_REFERENCE).not.toContain('apiKey');
    expect(BAIDU_CONFIG_REFERENCE).not.toContain('secretKey');
  });

  test('清除时同时删除两个 Keychain 服务', async () => {
    await clearBaiduKeys();

    expect(secureStorage.removeItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.apiKey,
    );
    expect(secureStorage.removeItem).toHaveBeenCalledWith(
      BAIDU_KEYCHAIN_KEYS.secretKey,
    );
  });
});
