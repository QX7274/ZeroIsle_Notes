/**
 * noteCryptoService 原生桥：缺失方法失败关闭，sha256/hkdfSha256 透传与长度校验。
 */
const nodeCrypto = require('crypto');

const mockNative = { NoteCrypto: null };

jest.mock('react-native', () => ({
  get NativeModules() {
    return mockNative;
  },
}));

const {
  hkdfSha256Bytes,
  isRecoveryCryptoAvailable,
  sha256Bytes,
} = require('../noteCryptoService');

const baseMock = () => ({
  randomBytes: () => Promise.resolve(''),
  encrypt: () => Promise.resolve(''),
  decrypt: () => Promise.resolve(''),
  sha256: data =>
    Promise.resolve(
      nodeCrypto
        .createHash('sha256')
        .update(Buffer.from(data || '', 'base64'))
        .digest('base64'),
    ),
  hkdfSha256: (ikm, salt, info, length) =>
    Promise.resolve(
      Buffer.from(
        nodeCrypto.hkdfSync(
          'sha256',
          Buffer.from(ikm || '', 'base64'),
          Buffer.from(salt || '', 'base64'),
          Buffer.from(info || '', 'base64'),
          Number(length),
        ),
      ).toString('base64'),
    ),
});

describe('noteCryptoService recovery primitives', () => {
  afterEach(() => {
    mockNative.NoteCrypto = null;
  });

  test('缺少 sha256/hkdfSha256 时恢复能力不可用且明确失败', async () => {
    mockNative.NoteCrypto = {
      randomBytes: jest.fn(),
      encrypt: jest.fn(),
      decrypt: jest.fn(),
    };
    expect(isRecoveryCryptoAvailable()).toBe(false);
    await expect(sha256Bytes(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'NOTE_CRYPTO_UNAVAILABLE',
    });
    await expect(
      hkdfSha256Bytes({
        ikm: new Uint8Array([1]),
        salt: new Uint8Array(16),
        info: new Uint8Array(0),
        length: 32,
      }),
    ).rejects.toMatchObject({ code: 'NOTE_CRYPTO_UNAVAILABLE' });
  });

  test('完整原生模块可用：sha256 与 hkdf 返回正确字节', async () => {
    mockNative.NoteCrypto = baseMock();
    expect(isRecoveryCryptoAvailable()).toBe(true);
    const digest = await sha256Bytes(Uint8Array.from([0x61, 0x62, 0x63]));
    expect(Buffer.from(digest).toString('hex')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    const ikm = Uint8Array.from({ length: 30 }, (_, index) => index);
    const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
    const info = Uint8Array.from(Buffer.from('zeroisle-note:v1:recovery-kek:user-123'));
    const derived = await hkdfSha256Bytes({ ikm, salt, info, length: 32 });
    expect(Buffer.from(derived).toString('hex')).toBe(
      'e869f1570c130675bde1269575a8e31ed7d3287b964926655ed0462d53daadd1',
    );
  });

  test('HKDF 非法长度在调用原生前被拒绝', async () => {
    mockNative.NoteCrypto = baseMock();
    for (const length of [0, -1, 1.5, 255 * 32 + 1]) {
      await expect(
        hkdfSha256Bytes({
          ikm: new Uint8Array([1]),
          salt: new Uint8Array(0),
          info: new Uint8Array(0),
          length,
        }),
      ).rejects.toMatchObject({ code: 'CRYPTO_INVALID_INPUT' });
    }
  });
});
