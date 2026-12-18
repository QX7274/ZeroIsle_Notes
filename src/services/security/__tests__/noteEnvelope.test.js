/**
 * NA-EXT-06：AES-256-GCM 信封。
 *
 * Jest 里没有原生模块，这里用 Node crypto 实现一个同语义的测试替身：
 * 只用于验证 JS 信封编排（AAD、DEK 包裹、nonce 唯一性、篡改/错钥失败）。
 * 它不能替代 Android/iOS 原生模块的真机证据。
 */
const nodeCrypto = require('crypto');

const nativeModules = {};

jest.mock('react-native', () => ({
  get NativeModules() {
    return nativeModules;
  },
}));

const createNativeCrypto = () => ({
  randomBytes: length =>
    Promise.resolve(nodeCrypto.randomBytes(Number(length)).toString('base64')),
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
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return Promise.resolve(plaintext.toString('base64'));
  },
});

const {
  NOTE_ENCRYPTION_VERSION,
  openEnvelope,
  sealEnvelope,
  validateEnvelope,
} = require('../noteEnvelope');

const NOTE_ID = '11111111-1111-5111-8111-111111111111';
const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

describe('noteEnvelope', () => {
  beforeEach(() => {
    nativeModules.NoteCrypto = createNativeCrypto();
  });

  test('加密后可在另一侧解开，且信封不含明文', async () => {
    const payload = {
      title: '机密标题',
      content: '正文😀',
      tags: ['工作'],
      pages: '{"pages":[]}',
    };
    const envelope = await sealEnvelope({
      noteId: NOTE_ID,
      payload,
      masterKeyBase64: MASTER_KEY,
    });

    expect(envelope.v).toBe(NOTE_ENCRYPTION_VERSION);
    expect(envelope.alg).toBe('aes-256-gcm');
    expect(envelope.note_id).toBe(NOTE_ID);
    expect(validateEnvelope(envelope, NOTE_ID)).toEqual({ valid: true });
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('机密标题');
    expect(serialized).not.toContain('正文');

    await expect(
      openEnvelope({ envelope, noteId: NOTE_ID, masterKeyBase64: MASTER_KEY }),
    ).resolves.toEqual(payload);
  });

  test('同一明文两次加密使用不同 nonce/DEK，密文不相同', async () => {
    const first = await sealEnvelope({
      noteId: NOTE_ID,
      payload: { title: 't', content: 'c' },
      masterKeyBase64: MASTER_KEY,
    });
    const second = await sealEnvelope({
      noteId: NOTE_ID,
      payload: { title: 't', content: 'c' },
      masterKeyBase64: MASTER_KEY,
    });

    expect(first.nonce).not.toBe(second.nonce);
    expect(first.wrapped_dek.nonce).not.toBe(second.wrapped_dek.nonce);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  test('篡改密文必须认证失败', async () => {
    const envelope = await sealEnvelope({
      noteId: NOTE_ID,
      payload: { title: 't', content: 'c' },
      masterKeyBase64: MASTER_KEY,
    });
    const bytes = Buffer.from(envelope.ciphertext, 'base64');
    bytes[0] ^= 0x01;
    const tampered = { ...envelope, ciphertext: bytes.toString('base64') };

    await expect(
      openEnvelope({ envelope: tampered, noteId: NOTE_ID, masterKeyBase64: MASTER_KEY }),
    ).rejects.toMatchObject({ code: 'CRYPTO_AUTH_FAILED' });
  });

  test('错误主密钥必须认证失败', async () => {
    const envelope = await sealEnvelope({
      noteId: NOTE_ID,
      payload: { title: 't', content: 'c' },
      masterKeyBase64: MASTER_KEY,
    });
    const wrongKey = Buffer.alloc(32, 9).toString('base64');

    await expect(
      openEnvelope({ envelope, noteId: NOTE_ID, masterKeyBase64: wrongKey }),
    ).rejects.toMatchObject({ code: 'CRYPTO_AUTH_FAILED' });
  });

  test('note_id 不匹配或夹带未知字段时拒绝解密', async () => {
    const envelope = await sealEnvelope({
      noteId: NOTE_ID,
      payload: { title: 't', content: 'c' },
      masterKeyBase64: MASTER_KEY,
    });

    expect(validateEnvelope(envelope, '22222222-2222-5222-8222-222222222222')).toEqual({
      valid: false,
      reason: 'note_id_mismatch',
    });
    expect(validateEnvelope({ ...envelope, title: '明文' }, NOTE_ID)).toEqual({
      valid: false,
      reason: 'unexpected_envelope_fields',
    });
    await expect(
      openEnvelope({
        envelope: { ...envelope, title: '明文' },
        noteId: NOTE_ID,
        masterKeyBase64: MASTER_KEY,
      }),
    ).rejects.toMatchObject({ code: 'CRYPTO_INVALID_INPUT' });
  });

  test('缺少原生模块时显式失败，不降级到 JS 实现', async () => {
    nativeModules.NoteCrypto = undefined;
    await expect(
      sealEnvelope({
        noteId: NOTE_ID,
        payload: { title: 't' },
        masterKeyBase64: MASTER_KEY,
      }),
    ).rejects.toMatchObject({ code: 'NOTE_CRYPTO_UNAVAILABLE' });
  });
});
