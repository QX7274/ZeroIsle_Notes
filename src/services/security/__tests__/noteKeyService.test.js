/**
 * NA-EXT-06：设备主密钥生命周期。
 *
 * Keychain 用内存替身；断言「生成一次、持久化、按用户作用域隔离、缓存可清」。
 */
const nodeCrypto = require('crypto');

const mockKeychainStore = new Map();
const mockRandomBytes = jest.fn();
const mockSha256Bytes = jest.fn();

jest.mock('../noteCryptoService', () => ({
  __esModule: true,
  randomBytes: (...args) => mockRandomBytes(...args),
  sha256Bytes: (...args) => mockSha256Bytes(...args),
}));

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  NativeModules: {},
}));

jest.mock('react-native-keychain', () => ({
  getGenericPassword: jest.fn(async ({ service }) =>
    mockKeychainStore.has(service)
      ? { username: 'note_master_key', password: mockKeychainStore.get(service) }
      : false,
  ),
  setGenericPassword: jest.fn(async (username, password, { service }) => {
    mockKeychainStore.set(service, password);
    return true;
  }),
  resetGenericPassword: jest.fn(async ({ service }) => {
    mockKeychainStore.delete(service);
    return true;
  }),
}));

jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));

const Keychain = require('react-native-keychain');
const {
  clearMasterKeyCache,
  computeNoteKeyId,
  getMasterKeyBase64,
  masterKeyServiceName,
  normalizeEncryptionScope,
  peekMasterKeyBase64,
  resetMasterKey,
  setMasterKeyBase64,
} = require('../noteKeyService');

const decode = value => Buffer.from(value, 'base64');

describe('noteKeyService', () => {
  beforeEach(() => {
    mockKeychainStore.clear();
    clearMasterKeyCache();
    jest.clearAllMocks();
    mockRandomBytes.mockImplementation(length =>
      Promise.resolve(nodeCrypto.randomBytes(Number(length)).toString('base64')),
    );
    mockSha256Bytes.mockImplementation(bytes =>
      Promise.resolve(
        Uint8Array.from(
          nodeCrypto.createHash('sha256').update(Buffer.from(bytes)).digest(),
        ),
      ),
    );
  });

  test('首次调用生成 32 字节主密钥并写入 Keychain', async () => {
    const key = await getMasterKeyBase64('user-a');

    expect(decode(key)).toHaveLength(32);
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'note_master_key',
      key,
      { service: masterKeyServiceName('user-a') },
    );
    expect(mockKeychainStore.get(masterKeyServiceName('user-a'))).toBe(key);
  });

  test('同作用域第二次调用命中缓存，不再读 Keychain', async () => {
    const key = await getMasterKeyBase64('user-a');
    Keychain.getGenericPassword.mockClear();

    await expect(getMasterKeyBase64('user-a')).resolves.toBe(key);
    expect(Keychain.getGenericPassword).not.toHaveBeenCalled();
  });

  test('清缓存后从 Keychain 读回同一把密钥', async () => {
    const key = await getMasterKeyBase64('user-a');
    clearMasterKeyCache();

    await expect(getMasterKeyBase64('user-a')).resolves.toBe(key);
    expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1);
  });

  test('不同用户作用域得到不同密钥，Keychain service 隔离', async () => {
    const first = await getMasterKeyBase64('user-a');
    const second = await getMasterKeyBase64('user-b');

    expect(first).not.toBe(second);
    expect(masterKeyServiceName('user-a')).not.toBe(masterKeyServiceName('user-b'));
  });

  test('Keychain 中密钥长度非法时重新生成并覆盖', async () => {
    const service = masterKeyServiceName('user-a');
    mockKeychainStore.set(service, Buffer.alloc(16, 1).toString('base64'));

    const key = await getMasterKeyBase64('user-a');

    expect(decode(key)).toHaveLength(32);
    expect(mockKeychainStore.get(service)).toBe(key);
  });

  test('resetMasterKey 删除指定作用域的持久密钥', async () => {
    const service = masterKeyServiceName('user-a');
    await getMasterKeyBase64('user-a');
    expect(mockKeychainStore.has(service)).toBe(true);

    await resetMasterKey('user-a');

    expect(mockKeychainStore.has(service)).toBe(false);
    expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({ service });
  });

  test('作用域清洗不会产生空 service 名', () => {
    expect(normalizeEncryptionScope('')).toBe('device');
    expect(normalizeEncryptionScope('../../etc/passwd')).toBe('.._.._etc_passwd');
    expect(masterKeyServiceName('')).toContain('.device');
  });

  test('peekMasterKeyBase64 只读不生成；无密钥返回 null', async () => {
    await expect(peekMasterKeyBase64('user-a')).resolves.toBeNull();
    expect(mockRandomBytes).not.toHaveBeenCalled();
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('setMasterKeyBase64 写入指定密钥并校验 32 字节', async () => {
    const key = Buffer.alloc(32, 9).toString('base64');
    await expect(setMasterKeyBase64('user-a', key)).resolves.toBe(key);
    expect(mockKeychainStore.get(masterKeyServiceName('user-a'))).toBe(key);
    await expect(peekMasterKeyBase64('user-a')).resolves.toBe(key);

    await expect(
      setMasterKeyBase64('user-a', Buffer.alloc(16, 1).toString('base64')),
    ).rejects.toMatchObject({ code: 'NOTE_KEY_INVALID' });
  });

  test('computeNoteKeyId 与恢复设计参考向量一致', async () => {
    const mk = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
    await expect(computeNoteKeyId(mk)).resolves.toBe('+N9dmIUHmsY=');
    await expect(computeNoteKeyId('bad')).rejects.toMatchObject({
      code: 'NOTE_KEY_INVALID',
    });
  });
});
