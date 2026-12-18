/**
 * NA-EXT-07：Realm 本地数据库加密编排契约。
 *
 * 真实 Realm 文件迁移需要设备；这里用注入的 Realm/Keychain/FS 桩验证：
 * - 请求只写 pending，不在当前进程换库；
 * - 冷启动迁移写到新文件，原明文库不删除；
 * - 解密写新明文文件并移除密钥；
 * - 失败保留 pending 并继续使用原库；
 * - Keychain/标记异常时拒绝回退到旧明文库。
 */
const {
  REALM_ENCRYPTION_SERVICE,
  REALM_ENCRYPTION_MARKER_KEY,
  REALM_ACTIVE_PATH_KEY,
  REALM_KEY_BYTES,
  getRealmEncryptionStatus,
  requestRealmEncryption,
  requestRealmDecryption,
  cancelRealmEncryptionRequest,
  prepareRealmConfig,
} = require('../realmEncryptionService');

const KEY = Array.from({length: REALM_KEY_BYTES}, (_, index) => index);

const createHarness = () => {
  const secureStore = new Map();
  const asyncStore = new Map();
  const files = new Set();

  const keychain = {
    ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'mock-accessible'},
    getGenericPassword: jest.fn(async ({service}) => {
      if (!secureStore.has(service)) {
        return false;
      }
      return {username: 'realm-encryption', password: secureStore.get(service)};
    }),
    setGenericPassword: jest.fn(async (username, password, options) => {
      secureStore.set(options.service, password);
      return {service: options.service, storage: 'mock'};
    }),
    resetGenericPassword: jest.fn(async ({service}) => {
      secureStore.delete(service);
      return true;
    }),
  };

  const storage = {
    getItem: jest.fn(async key => (asyncStore.has(key) ? asyncStore.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      asyncStore.set(key, value);
    }),
    removeItem: jest.fn(async key => {
      asyncStore.delete(key);
    }),
  };

  const fileSystem = {
    exists: jest.fn(async path => files.has(path)),
    unlink: jest.fn(async path => {
      files.delete(path);
    }),
  };

  const sources = [];
  const Realm = {
    open: jest.fn(async config => {
      const source = {
        path:
          config.path && config.path.startsWith('/')
            ? config.path
            : `/docs/${config.path || 'zeroislenotes_local.realm'}`,
        schema: [{name: 'Note'}],
        schemaVersion: 24,
        isClosed: false,
        close: jest.fn(function close() {
          this.isClosed = true;
        }),
        writeCopyTo: jest.fn(),
      };
      sources.push(source);
      return source;
    }),
  };

  const deps = {
    keychain,
    storage,
    fileSystem,
    Realm,
    generateKeyBytes: jest.fn(() => KEY.slice()),
  };

  const readRecord = () => {
    const raw = secureStore.get(REALM_ENCRYPTION_SERVICE);
    return raw ? JSON.parse(raw) : null;
  };
  const writeRawRecord = record => {
    secureStore.set(
      REALM_ENCRYPTION_SERVICE,
      JSON.stringify({version: 1, updatedAt: new Date().toISOString(), ...record}),
    );
  };
  return {
    deps,
    keychain,
    storage,
    fileSystem,
    Realm,
    sources,
    secureStore,
    asyncStore,
    files,
    readRecord,
    writeRawRecord,
  };
};

const BASE_CONFIG = {path: 'zeroislenotes_local.realm', schema: [{name: 'Note'}], schemaVersion: 24};

describe('realmEncryptionService', () => {
  test('无记录时为明文状态，不触发 Realm 迁移', async () => {
    const h = createHarness();
    await expect(getRealmEncryptionStatus(h.deps)).resolves.toMatchObject({
      state: 'plaintext',
      enabled: false,
      pending: false,
    });
    await expect(prepareRealmConfig(BASE_CONFIG, h.deps)).resolves.toEqual(BASE_CONFIG);
    expect(h.Realm.open).not.toHaveBeenCalled();
  });

  test('开启请求只写 pending 与标记，不复制数据库', async () => {
    const h = createHarness();
    const status = await requestRealmEncryption(h.deps);

    expect(status).toMatchObject({
      state: 'pending-enable',
      enabled: false,
      pending: true,
      target: 'encrypted',
    });
    expect(h.readRecord()).toMatchObject({
      status: 'pending-enable',
      key: KEY,
      previous: null,
    });
    expect(h.asyncStore.get(REALM_ENCRYPTION_MARKER_KEY)).toBe('1');
    expect(h.Realm.open).not.toHaveBeenCalled();
    expect(h.sources).toHaveLength(0);
  });

  test('冷启动把明文库复制到新的加密文件，原库保留', async () => {
    const h = createHarness();
    await requestRealmEncryption(h.deps);
    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);

    const source = h.sources[0];
    const encryptedPath = '/docs/zeroislenotes_local.encrypted.realm';
    expect(h.Realm.open).toHaveBeenCalledWith(BASE_CONFIG);
    expect(source.writeCopyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        path: encryptedPath,
        schemaVersion: 24,
      }),
    );
    const copyConfig = source.writeCopyTo.mock.calls[0][0];
    expect(Array.from(copyConfig.encryptionKey)).toEqual(KEY);
    expect(source.close).toHaveBeenCalled();
    expect(config.path).toBe(encryptedPath);
    expect(Array.from(config.encryptionKey)).toEqual(KEY);
    expect(h.readRecord()).toMatchObject({
      status: 'active',
      mode: 'encrypted',
      path: encryptedPath,
      plaintextPath: '/docs/zeroislenotes_local.realm',
    });
    expect(h.fileSystem.unlink).not.toHaveBeenCalled();
    expect(h.asyncStore.get(REALM_ENCRYPTION_MARKER_KEY)).toBe('1');
    expect(h.asyncStore.get(REALM_ACTIVE_PATH_KEY)).toBe(encryptedPath);
  });

  test('已加密时启动直接返回加密路径与密钥', async () => {
    const h = createHarness();
    h.writeRawRecord({
      status: 'active',
      mode: 'encrypted',
      key: KEY,
      path: '/docs/zeroislenotes_local.encrypted.realm',
    });
    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);
    expect(config.path).toBe('/docs/zeroislenotes_local.encrypted.realm');
    expect(Array.from(config.encryptionKey)).toEqual(KEY);
    expect(h.Realm.open).not.toHaveBeenCalled();
    await expect(getRealmEncryptionStatus(h.deps)).resolves.toMatchObject({
      state: 'encrypted',
      enabled: true,
      pending: false,
    });
  });

  test('解密请求与冷启动写新明文文件并移除密钥', async () => {
    const h = createHarness();
    h.writeRawRecord({
      status: 'active',
      mode: 'encrypted',
      key: KEY,
      path: '/docs/zeroislenotes_local.encrypted.realm',
    });

    const pending = await requestRealmDecryption(h.deps);
    expect(pending).toMatchObject({
      state: 'pending-disable',
      enabled: true,
      pending: true,
      target: 'plaintext',
    });

    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);
    const source = h.sources[0];
    expect(h.Realm.open).toHaveBeenCalledWith(
      expect.objectContaining({
        path: '/docs/zeroislenotes_local.encrypted.realm',
        encryptionKey: expect.anything(),
      }),
    );
    const copyConfig = source.writeCopyTo.mock.calls[0][0];
    expect(copyConfig.path).toBe('/docs/zeroislenotes_local.plaintext.realm');
    expect(copyConfig.encryptionKey).toBeUndefined();
    expect(config.path).toBe('/docs/zeroislenotes_local.plaintext.realm');
    expect(config.encryptionKey).toBeUndefined();
    expect(h.readRecord()).toMatchObject({
      status: 'active',
      mode: 'plaintext',
      path: '/docs/zeroislenotes_local.plaintext.realm',
    });
    expect(h.readRecord().key).toBeUndefined();
    expect(h.asyncStore.has(REALM_ENCRYPTION_MARKER_KEY)).toBe(false);
    expect(h.asyncStore.get(REALM_ACTIVE_PATH_KEY)).toBe(
      '/docs/zeroislenotes_local.plaintext.realm',
    );
  });

  test('取消 pending-enable 恢复无记录状态并清标记', async () => {
    const h = createHarness();
    await requestRealmEncryption(h.deps);
    const status = await cancelRealmEncryptionRequest(h.deps);
    expect(status).toMatchObject({state: 'plaintext', pending: false});
    expect(h.readRecord()).toBeNull();
    expect(h.asyncStore.has(REALM_ENCRYPTION_MARKER_KEY)).toBe(false);
  });

  test('取消 pending-disable 恢复加密记录并保留标记', async () => {
    const h = createHarness();
    h.writeRawRecord({
      status: 'active',
      mode: 'encrypted',
      key: KEY,
      path: '/docs/encrypted.realm',
    });
    await requestRealmDecryption(h.deps);
    const status = await cancelRealmEncryptionRequest(h.deps);
    expect(status).toMatchObject({state: 'encrypted', enabled: true});
    expect(h.readRecord()).toMatchObject({
      status: 'active',
      mode: 'encrypted',
      path: '/docs/encrypted.realm',
    });
    expect(h.asyncStore.get(REALM_ENCRYPTION_MARKER_KEY)).toBe('1');
  });

  test('迁移失败保留 pending 与错误，并继续返回原库', async () => {
    const h = createHarness();
    await requestRealmEncryption(h.deps);
    h.Realm.open.mockRejectedValueOnce(new Error('磁盘空间不足'));

    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);
    expect(config.path).toBe(BASE_CONFIG.path);
    expect(h.readRecord()).toMatchObject({
      status: 'pending-enable',
      lastError: '磁盘空间不足',
    });
    const status = await getRealmEncryptionStatus(h.deps);
    expect(status).toMatchObject({
      state: 'pending-enable',
      lastError: '磁盘空间不足',
    });
  });

  test('加密副本打开校验失败时保留 pending，不写 active 记录', async () => {
    const h = createHarness();
    await requestRealmEncryption(h.deps);
    const openSource = h.Realm.open.getMockImplementation();
    h.Realm.open
      .mockImplementationOnce(openSource)
      .mockRejectedValueOnce(new Error('副本损坏'));

    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);

    expect(config.path).toBe(BASE_CONFIG.path);
    expect(config.encryptionKey).toBeUndefined();
    expect(h.readRecord()).toMatchObject({
      status: 'pending-enable',
      lastError: '副本损坏',
    });
    expect(h.asyncStore.has(REALM_ACTIVE_PATH_KEY)).toBe(false);
  });

  test('解密后 Keychain 不可用时使用当前明文库路径，不回退旧默认库', async () => {
    const h = createHarness();
    h.writeRawRecord({
      status: 'active',
      mode: 'plaintext',
      path: '/docs/zeroislenotes_local.plaintext.realm',
    });
    h.asyncStore.set(
      REALM_ACTIVE_PATH_KEY,
      '/docs/zeroislenotes_local.plaintext.realm',
    );
    h.keychain.getGenericPassword.mockRejectedValue(new Error('keychain locked'));

    const config = await prepareRealmConfig(BASE_CONFIG, h.deps);

    expect(config.path).toBe('/docs/zeroislenotes_local.plaintext.realm');
    await expect(getRealmEncryptionStatus(h.deps)).resolves.toMatchObject({
      state: 'unavailable',
    });
  });

  test('已加密但状态记录丢失时拒绝回退到旧明文库', async () => {
    const h = createHarness();
    h.asyncStore.set(REALM_ENCRYPTION_MARKER_KEY, '1');
    await expect(prepareRealmConfig(BASE_CONFIG, h.deps)).rejects.toThrow(
      'Realm 加密状态记录丢失',
    );
  });

  test('Keychain 不可用且存在加密标记时拒绝启动明文库', async () => {
    const h = createHarness();
    h.asyncStore.set(REALM_ENCRYPTION_MARKER_KEY, '1');
    h.keychain.getGenericPassword.mockRejectedValueOnce(new Error('keychain locked'));
    await expect(prepareRealmConfig(BASE_CONFIG, h.deps)).rejects.toThrow(
      '本地数据库已加密，但无法读取系统密钥库',
    );
  });

  test('Keychain 不可用且从未加密时允许明文启动', async () => {
    const h = createHarness();
    h.keychain.getGenericPassword.mockRejectedValue(new Error('keychain locked'));
    await expect(prepareRealmConfig(BASE_CONFIG, h.deps)).resolves.toEqual(BASE_CONFIG);
    await expect(getRealmEncryptionStatus(h.deps)).resolves.toMatchObject({
      state: 'unavailable',
      available: false,
    });
  });

  test('明文状态请求解密会拒绝', async () => {
    const h = createHarness();
    await expect(requestRealmDecryption(h.deps)).rejects.toThrow(
      '当前本地数据库未加密',
    );
  });

  test('重复开启请求保持同一条 pending，不重新生成密钥', async () => {
    const h = createHarness();
    await requestRealmEncryption(h.deps);
    const firstKey = h.readRecord().key;
    const status = await requestRealmEncryption(h.deps);
    expect(status.state).toBe('pending-enable');
    expect(h.readRecord().key).toEqual(firstKey);
    expect(h.deps.generateKeyBytes).toHaveBeenCalledTimes(1);
  });
});
