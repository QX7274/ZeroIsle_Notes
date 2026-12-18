/**
 * NA-EXT-06 恢复设计：恢复码编码、HKDF-KEK、恢复 blob 与恢复流程。
 *
 * 原生模块在 Jest 中用 Node crypto 替身验证 JS 编排与已知向量；它不替代
 * Android/iOS 原生运行时证据。
 */
const nodeCrypto = require('crypto');

const mockNative = { NoteCrypto: null };
const mockKeychainStore = new Map();
const mockRecoveryApi = {
  fetchRecoveryRecord: jest.fn(),
  saveRecoveryRecord: jest.fn(),
};

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  get NativeModules() {
    return mockNative;
  },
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
  logService: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

jest.mock('../../api/noteRecoveryApi', () => ({
  fetchRecoveryRecord: (...args) => mockRecoveryApi.fetchRecoveryRecord(...args),
  saveRecoveryRecord: (...args) => mockRecoveryApi.saveRecoveryRecord(...args),
}));

const createNativeCrypto = () => ({
  randomBytes: length =>
    Promise.resolve(nodeCrypto.randomBytes(Number(length)).toString('base64')),
  sha256: data =>
    Promise.resolve(
      nodeCrypto
        .createHash('sha256')
        .update(Buffer.from(data || '', 'base64'))
        .digest('base64'),
    ),
  hkdfSha256: (ikmBase64, saltBase64, infoBase64, length) => {
    const derived = nodeCrypto.hkdfSync(
      'sha256',
      Buffer.from(ikmBase64 || '', 'base64'),
      Buffer.from(saltBase64 || '', 'base64'),
      Buffer.from(infoBase64 || '', 'base64'),
      Number(length),
    );
    return Promise.resolve(Buffer.from(derived).toString('base64'));
  },
  encrypt: (keyBase64, nonceBase64, plaintextBase64, aadBase64) => {
    const cipher = nodeCrypto.createCipheriv(
      'aes-256-gcm',
      Buffer.from(keyBase64, 'base64'),
      Buffer.from(nonceBase64, 'base64'),
    );
    if (aadBase64) {
      cipher.setAAD(Buffer.from(aadBase64, 'base64'));
    }
    const sealed = Buffer.concat([
      cipher.update(Buffer.from(plaintextBase64, 'base64')),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return Promise.resolve(sealed.toString('base64'));
  },
  decrypt: (keyBase64, nonceBase64, ciphertextBase64, aadBase64) => {
    const combined = Buffer.from(ciphertextBase64, 'base64');
    const tag = combined.subarray(combined.length - 16);
    const ciphertext = combined.subarray(0, combined.length - 16);
    const decipher = nodeCrypto.createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyBase64, 'base64'),
      Buffer.from(nonceBase64, 'base64'),
    );
    if (aadBase64) {
      decipher.setAAD(Buffer.from(aadBase64, 'base64'));
    }
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return Promise.resolve(plaintext.toString('base64'));
  },
});

const {
  clearMasterKeyCache,
  computeNoteKeyId,
  peekMasterKeyBase64,
  resetMasterKey,
} = require('../noteKeyService');
const {
  createRecoveryCode,
  decodeRecoveryBase32,
  encodeRecoveryBase32,
  formatRecoveryCode,
  normalizeRecoveryCode,
  parseRecoveryCode,
} = require('../recoveryCode');
const {
  buildRecoveryAad,
  deriveRecoveryKek,
  getRecoveryStatus,
  openRecoveryBlob,
  prepareRecovery,
  commitRecovery,
  restoreMasterKey,
  sealRecoveryBlob,
  validateRecoveryBlob,
} = require('../noteRecoveryService');

const b64 = buffer => Buffer.from(buffer).toString('base64');
const toHex = bytes => Buffer.from(bytes).toString('hex');

const USER_ID = 'user-123';
const MK_BYTES = Uint8Array.from({ length: 32 }, (_, index) => index);
const MK_BASE64 = b64(MK_BYTES);
const RK_BYTES = Uint8Array.from({ length: 30 }, (_, index) => index);
const SALT_BYTES = Uint8Array.from({ length: 16 }, (_, index) => index);
const NONCE_BYTES = Uint8Array.from({ length: 12 }, (_, index) => index);

const VECTOR_CODE =
  'ZR1-000G40-R40M30-E20918-5GR38E-1W8124-GK2GAH-C5RR34-D1P70X-8B';
const VECTOR_CIPHERTEXT_HEX =
  'e96ae960a0991ee5cda0012152438da2c984f707b48422de30a7b6e0dbeb30074162ecef4f18e0d913ba3155eb06cade';

const makeVectorBlob = () =>
  sealRecoveryBlob({
    masterKeyBase64: MK_BASE64,
    userId: USER_ID,
    version: 1,
    recoverySecretBytes: RK_BYTES,
    saltBase64: b64(SALT_BYTES),
    nonceBase64: b64(NONCE_BYTES),
  });

describe('recoveryCode', () => {
  beforeEach(() => {
    mockNative.NoteCrypto = createNativeCrypto();
  });

  test('Base32 编解码在 30 字节上互为逆运算', () => {
    const body = encodeRecoveryBase32(RK_BYTES);
    expect(body).toHaveLength(48);
    expect(Array.from(decodeRecoveryBase32(body))).toEqual(Array.from(RK_BYTES));
  });

  test('已知向量生成与解析完全一致', async () => {
    const result = await createRecoveryCode({ secretBase64: b64(RK_BYTES) });
    expect(result.code).toBe(VECTOR_CODE);
    const parsed = await parseRecoveryCode(result.code);
    expect(Array.from(parsed.bytes)).toEqual(Array.from(RK_BYTES));
  });

  test('输入归一化：大小写/空格/连字符/易混字符', async () => {
    const typed = VECTOR_CODE.toLowerCase().replace(/-/g, ' ');
    const normalized = normalizeRecoveryCode(`  ${typed}  `);
    expect(normalized.normalized).toBe(
      'ZR1000G40R40M30E209185GR38E1W8124GK2GAHC5RR34D1P70X8B',
    );
    // O->0, I/L->1 规则在 body/checksum 上生效
    const withConfusables = VECTOR_CODE.replace(/0/g, 'O').replace(/1/g, 'I');
    const parsed = await parseRecoveryCode(withConfusables);
    expect(Array.from(parsed.bytes)).toEqual(Array.from(RK_BYTES));
  });

  test('校验字符错误在本地拦截', async () => {
    const tampered = `${VECTOR_CODE.slice(0, -2)}00`;
    await expect(parseRecoveryCode(tampered)).rejects.toMatchObject({
      code: 'RECOVERY_CODE_CHECKSUM_MISMATCH',
    });
  });

  test('格式/前缀/长度/非法字符被拒绝', () => {
    expect(() => normalizeRecoveryCode('')).toThrow();
    expect(() => normalizeRecoveryCode('ABC')).toThrow();
    expect(() => normalizeRecoveryCode(VECTOR_CODE.slice(4))).toThrow();
    expect(() => normalizeRecoveryCode(`${VECTOR_CODE}XX`)).toThrow();
    expect(() =>
      normalizeRecoveryCode(VECTOR_CODE.replace('G', 'U')),
    ).toThrow();
  });

  test('格式化分组固定为 8x6 + 2 校验', () => {
    const body = encodeRecoveryBase32(RK_BYTES);
    expect(formatRecoveryCode(body, '8B')).toBe(VECTOR_CODE);
  });
});

describe('noteRecoveryService 密码学与已知向量', () => {
  beforeEach(() => {
    mockNative.NoteCrypto = createNativeCrypto();
    mockKeychainStore.clear();
    clearMasterKeyCache();
    jest.clearAllMocks();
  });

  test('设计参考向量：KEK、key_id、密文逐字节一致', async () => {
    const kek = await deriveRecoveryKek({
      recoverySecretBytes: RK_BYTES,
      saltBytes: SALT_BYTES,
      userId: USER_ID,
    });
    expect(toHex(kek)).toBe(
      'e869f1570c130675bde1269575a8e31ed7d3287b964926655ed0462d53daadd1',
    );
    expect(await computeNoteKeyId(MK_BASE64)).toBe('+N9dmIUHmsY=');
    expect(buildRecoveryAad(USER_ID, 1)).toBe(
      'zeroisle-note:v1:recovery:user-123:1',
    );
    const blob = await makeVectorBlob();
    expect(toHex(Buffer.from(blob.ciphertext, 'base64'))).toBe(
      VECTOR_CIPHERTEXT_HEX,
    );
    expect(blob.key_id).toBe('+N9dmIUHmsY=');
    expect(blob.kdf).toEqual({
      name: 'hkdf-sha256',
      salt: b64(SALT_BYTES),
    });
    expect(validateRecoveryBlob(blob, { userId: USER_ID, version: 1 })).toEqual({
      valid: true,
    });
  });

  test('正确恢复码解开主密钥；错误恢复码/篡改/错 user/错 version 失败', async () => {
    const blob = await makeVectorBlob();
    const opened = await openRecoveryBlob({
      blob,
      userId: USER_ID,
      recoverySecretBytes: RK_BYTES,
    });
    expect(opened.masterKeyBase64).toBe(MK_BASE64);
    expect(opened.keyId).toBe('+N9dmIUHmsY=');

    const wrongSecret = Uint8Array.from(RK_BYTES);
    wrongSecret[0] ^= 0x01;
    await expect(
      openRecoveryBlob({ blob, userId: USER_ID, recoverySecretBytes: wrongSecret }),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_REJECTED' });

    const tampered = {
      ...blob,
      ciphertext: b64(
        Buffer.from(blob.ciphertext, 'base64').map((byte, index) =>
          index === 0 ? byte ^ 0x01 : byte,
        ),
      ),
    };
    await expect(
      openRecoveryBlob({ blob: tampered, userId: USER_ID, recoverySecretBytes: RK_BYTES }),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_REJECTED' });

    const wrongUserBlob = { ...blob, user_id: 'user-456' };
    await expect(
      openRecoveryBlob({
        blob: wrongUserBlob,
        userId: USER_ID,
        recoverySecretBytes: RK_BYTES,
      }),
    ).rejects.toMatchObject({ code: 'RECOVERY_BLOB_INVALID' });

    // 同密文换成 version=2：AAD 不匹配，原生解密失败
    const wrongVersion = { ...blob, version: 2 };
    await expect(
      openRecoveryBlob({
        blob: wrongVersion,
        userId: USER_ID,
        recoverySecretBytes: RK_BYTES,
      }),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_REJECTED' });

    const wrongKeyId = { ...blob, key_id: b64(Buffer.alloc(8, 1)) };
    await expect(
      openRecoveryBlob({
        blob: wrongKeyId,
        userId: USER_ID,
        recoverySecretBytes: RK_BYTES,
      }),
    ).rejects.toMatchObject({ code: 'RECOVERY_BLOB_INVALID' });
  });

  test('blob 结构拒绝未知字段与非法长度', () => {
    const base = {
      v: 1,
      alg: 'aes-256-gcm',
      user_id: USER_ID,
      key_id: b64(Buffer.alloc(8)),
      version: 1,
      kdf: { name: 'hkdf-sha256', salt: b64(Buffer.alloc(16)) },
      nonce: b64(Buffer.alloc(12)),
      ciphertext: b64(Buffer.alloc(48)),
    };
    expect(validateRecoveryBlob(base).valid).toBe(true);
    expect(validateRecoveryBlob({ ...base, extra: 1 }).valid).toBe(false);
    expect(validateRecoveryBlob({ ...base, v: 2 }).valid).toBe(false);
    expect(validateRecoveryBlob({ ...base, alg: 'aes-128-cbc' }).valid).toBe(false);
    expect(validateRecoveryBlob({ ...base, key_id: b64(Buffer.alloc(4)) }).valid).toBe(false);
    expect(validateRecoveryBlob({ ...base, nonce: b64(Buffer.alloc(8)) }).valid).toBe(false);
    expect(
      validateRecoveryBlob({ ...base, ciphertext: b64(Buffer.alloc(32)) }).valid,
    ).toBe(false);
    expect(
      validateRecoveryBlob({ ...base, kdf: { name: 'hkdf-sha512', salt: base.kdf.salt } })
        .valid,
    ).toBe(false);
    expect(
      validateRecoveryBlob({ ...base, kdf: { ...base.kdf, extra: 1 } }).valid,
    ).toBe(false);
    expect(validateRecoveryBlob(base, { userId: 'other' }).valid).toBe(false);
    expect(validateRecoveryBlob(base, { version: 2 }).valid).toBe(false);
  });
});

describe('noteRecoveryService 流程', () => {
  beforeEach(() => {
    mockNative.NoteCrypto = createNativeCrypto();
    mockKeychainStore.clear();
    clearMasterKeyCache();
    mockRecoveryApi.fetchRecoveryRecord.mockReset();
    mockRecoveryApi.saveRecoveryRecord.mockReset();
  });

  test('首次准备生成恢复码与 blob 但不上传；本机密钥已写入 Keychain 可恢复同一把', async () => {
    const prepared = await prepareRecovery({
      userId: USER_ID,
      scope: USER_ID,
      expectedVersion: 0,
    });
    expect(prepared.expectedVersion).toBe(0);
    expect(prepared.version).toBe(1);
    expect(prepared.recoveryCode).toMatch(/^ZR1-/);
    expect(mockRecoveryApi.saveRecoveryRecord).not.toHaveBeenCalled();
    expect(await peekMasterKeyBase64(USER_ID)).toBeTruthy();

    const opened = await openRecoveryBlob({
      blob: prepared.recovery,
      userId: USER_ID,
      recoverySecretBytes: (await parseRecoveryCode(prepared.recoveryCode)).bytes,
    });
    expect(opened.masterKeyBase64).toBe(await peekMasterKeyBase64(USER_ID));
    expect(opened.keyId).toBe(prepared.keyId);
  });

  test('确认后上传传递 expectedVersion 与 blob；版本冲突原样抛出', async () => {
    const prepared = await prepareRecovery({
      userId: USER_ID,
      scope: USER_ID,
      expectedVersion: 0,
    });
    mockRecoveryApi.saveRecoveryRecord.mockResolvedValue({
      recovery: prepared.recovery,
      version: 1,
    });
    const saved = await commitRecovery({
      recovery: prepared.recovery,
      expectedVersion: 0,
    });
    expect(saved.version).toBe(1);
    expect(mockRecoveryApi.saveRecoveryRecord).toHaveBeenCalledWith({
      recovery: prepared.recovery,
      expectedVersion: 0,
    });

    mockRecoveryApi.saveRecoveryRecord.mockRejectedValue(
      Object.assign(new Error('恢复记录版本已变化，请刷新后重试'), {
        code: 2002,
      }),
    );
    await expect(
      commitRecovery({ recovery: prepared.recovery, expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 2002 });
  });

  test('重新生成恢复码要求本机持有密钥，版本递增 1', async () => {
    await expect(
      prepareRecovery({ userId: USER_ID, scope: USER_ID, expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: 'NOTE_KEY_UNAVAILABLE' });

    const first = await prepareRecovery({
      userId: USER_ID,
      scope: USER_ID,
      expectedVersion: 0,
    });
    const second = await prepareRecovery({
      userId: USER_ID,
      scope: USER_ID,
      expectedVersion: 1,
    });
    expect(second.version).toBe(2);
    expect(second.recoveryCode).not.toBe(first.recoveryCode);
    // 同一把 MK 被新恢复码包裹
    const opened = await openRecoveryBlob({
      blob: second.recovery,
      userId: USER_ID,
      recoverySecretBytes: (await parseRecoveryCode(second.recoveryCode)).bytes,
    });
    expect(opened.masterKeyBase64).toBe(await peekMasterKeyBase64(USER_ID));
    expect(second.keyId).toBe(first.keyId);
  });

  test('恢复密钥：新设备写入 Keychain；相同密钥幂等；已有不同密钥拒绝覆盖', async () => {
    const blob = await makeVectorBlob();
    mockRecoveryApi.fetchRecoveryRecord.mockResolvedValue({
      recovery: blob,
      version: 1,
    });
    const restored = await restoreMasterKey({
      code: VECTOR_CODE,
      userId: USER_ID,
      scope: USER_ID,
    });
    expect(restored).toMatchObject({
      restored: true,
      alreadyPresent: false,
      keyId: '+N9dmIUHmsY=',
      version: 1,
    });
    expect(await peekMasterKeyBase64(USER_ID)).toBe(MK_BASE64);

    const again = await restoreMasterKey({
      code: VECTOR_CODE,
      userId: USER_ID,
      scope: USER_ID,
    });
    expect(again).toMatchObject({ restored: false, alreadyPresent: true });

    await resetMasterKey(USER_ID);
    // 写入另一把不同密钥模拟冲突设备
    const otherKey = b64(Buffer.alloc(32, 5));
    const { setMasterKeyBase64 } = require('../noteKeyService');
    await setMasterKeyBase64(USER_ID, otherKey);
    await expect(
      restoreMasterKey({ code: VECTOR_CODE, userId: USER_ID, scope: USER_ID }),
    ).rejects.toMatchObject({ code: 'RECOVERY_KEY_CONFLICT' });
    expect(await peekMasterKeyBase64(USER_ID)).toBe(otherKey);
  });

  test('无用/未设置/校验失败场景：未设置返回 RECOVERY_NOT_REGISTERED；校验错不请求网络', async () => {
    mockRecoveryApi.fetchRecoveryRecord.mockResolvedValue({
      recovery: null,
      version: 0,
    });
    await expect(
      restoreMasterKey({ code: VECTOR_CODE, userId: USER_ID, scope: USER_ID }),
    ).rejects.toMatchObject({ code: 'RECOVERY_NOT_REGISTERED' });

    mockRecoveryApi.fetchRecoveryRecord.mockClear();
    await expect(
      restoreMasterKey({
        code: `${VECTOR_CODE.slice(0, -2)}00`,
        userId: USER_ID,
        scope: USER_ID,
      }),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_CHECKSUM_MISMATCH' });
    expect(mockRecoveryApi.fetchRecoveryRecord).not.toHaveBeenCalled();

    const blob = await makeVectorBlob();
    mockRecoveryApi.fetchRecoveryRecord.mockResolvedValue({
      recovery: blob,
      version: 1,
    });
    const wrongCode = (await createRecoveryCode()).code;
    await expect(
      restoreMasterKey({ code: wrongCode, userId: USER_ID, scope: USER_ID }),
    ).rejects.toMatchObject({ code: 'RECOVERY_CODE_REJECTED' });
    expect(await peekMasterKeyBase64(USER_ID)).toBeNull();
  });

  test('状态汇总本地密钥/远端记录与 key_id 匹配', async () => {
    await prepareRecovery({ userId: USER_ID, scope: USER_ID, expectedVersion: 0 });
    const blob = await makeVectorBlob();
    mockRecoveryApi.fetchRecoveryRecord.mockResolvedValue({
      recovery: blob,
      version: 1,
    });
    const status = await getRecoveryStatus({ userId: USER_ID, scope: USER_ID });
    expect(status.localKeyPresent).toBe(true);
    expect(status.remotePresent).toBe(true);
    expect(status.remoteVersion).toBe(1);
    expect(status.keyMatchesRemote).toBe(false);

    mockRecoveryApi.fetchRecoveryRecord.mockResolvedValue({
      recovery: null,
      version: 0,
    });
    const empty = await getRecoveryStatus({ userId: USER_ID, scope: USER_ID });
    expect(empty.remotePresent).toBe(false);
    expect(empty.localKeyPresent).toBe(true);
    expect(empty.keyMatchesRemote).toBe(false);
  });
});
