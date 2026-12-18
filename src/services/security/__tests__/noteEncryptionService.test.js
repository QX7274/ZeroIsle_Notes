/**
 * NA-EXT-06：加密笔记高层编排。
 *
 * 覆盖「本地笔记 → 信封」「服务端条目 → 明文 / locked」两条链路，
 * 以及 scope 解析与明文不泄漏。密钥服务与日志用替身，信封/native 用真实实现。
 */
const nodeCrypto = require('crypto');

const nativeModules = {};

jest.mock('react-native', () => ({
  get NativeModules() {
    return nativeModules;
  },
}));

jest.mock('../noteKeyService', () => ({
  getMasterKeyBase64: jest.fn(),
  normalizeEncryptionScope: value => String(value || 'device'),
}));

jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));

const { getMasterKeyBase64 } = require('../noteKeyService');
const {
  buildEncryptedNotePayload,
  decryptServerNote,
  encryptNoteForServer,
  hasUsableEnvelope,
  resolveEncryptionScope,
} = require('../noteEncryptionService');
const { validateEnvelope } = require('../noteEnvelope');

const MASTER_KEY = Buffer.alloc(32, 5).toString('base64');
const NOTE_ID = '11111111-1111-5111-8111-111111111111';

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
    return Promise.resolve(
      Buffer.concat([
        cipher.update(Buffer.from(plaintextBase64, 'base64')),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString('base64'),
    );
  },
  decrypt: (keyBase64, nonceBase64, ciphertextBase64, aadBase64) => {
    const combined = Buffer.from(ciphertextBase64, 'base64');
    const decipher = nodeCrypto.createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyBase64, 'base64'),
      Buffer.from(nonceBase64, 'base64'),
    );
    if (aadBase64) {
      decipher.setAAD(Buffer.from(aadBase64, 'base64'));
    }
    decipher.setAuthTag(combined.subarray(combined.length - 16));
    return Promise.resolve(
      Buffer.concat([
        decipher.update(combined.subarray(0, combined.length - 16)),
        decipher.final(),
      ]).toString('base64'),
    );
  },
});

const localNote = {
  _id: '507f1f77bcf86cd799439011',
  user_id: 'user-a',
  title: '机密标题',
  content: '机密正文',
  type: 'paged_note',
  tags: ['工作', '私密'],
  attachments: [
    {
      _id: 'att-1',
      name: '合同.pdf',
      type: 'pdf',
      url: 'https://example.com/secret',
      size: 12,
      created_at: new Date('2026-01-01T00:00:00Z'),
    },
  ],
  pages: '{"pages":[{"text":"页内明文"}]}',
  pdfCurrentPage: 3,
  file_name: '合同.pdf',
  is_public: true,
};

describe('noteEncryptionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    nativeModules.NoteCrypto = createNativeCrypto();
    getMasterKeyBase64.mockResolvedValue(MASTER_KEY);
  });

  test('buildEncryptedNotePayload 收集所有敏感字段', () => {
    const payload = buildEncryptedNotePayload(localNote);

    expect(payload).toEqual(
      expect.objectContaining({
        title: '机密标题',
        content: '机密正文',
        type: 'paged_note',
        tags: ['工作', '私密'],
        pages: '{"pages":[{"text":"页内明文"}]}',
        pdfCurrentPage: 3,
        file_name: '合同.pdf',
      }),
    );
    expect(payload.attachments[0]).toEqual(
      expect.objectContaining({
        name: '合同.pdf',
        created_at: '2026-01-01T00:00:00.000Z',
      }),
    );
    // 服务端可见的公开状态不放进信封，由调用方强制 false。
    expect(payload.is_public).toBeUndefined();
  });

  test('encryptNoteForServer 生成有效信封，且序列化后无明文', async () => {
    const result = await encryptNoteForServer({
      note: localNote,
      serverId: NOTE_ID,
      scope: 'user-a',
    });

    expect(result.is_encrypted).toBe(true);
    expect(result.encryption_version).toBe(1);
    expect(validateEnvelope(result.encrypted_payload, NOTE_ID)).toEqual({
      valid: true,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('机密标题');
    expect(serialized).not.toContain('机密正文');
    expect(serialized).not.toContain('合同.pdf');
    expect(getMasterKeyBase64).toHaveBeenCalledWith('user-a');
  });

  test('decryptServerNote 解出明文字段并保留加密标记', async () => {
    const encrypted = await encryptNoteForServer({
      note: localNote,
      serverId: NOTE_ID,
      scope: 'user-a',
    });
    const serverItem = {
      _id: NOTE_ID,
      user: 'user-a',
      title: '加密笔记',
      content: '',
      is_encrypted: true,
      encryption_version: 1,
      encrypted_payload: encrypted.encrypted_payload,
    };

    const decrypted = await decryptServerNote(serverItem);

    expect(decrypted.title).toBe('机密标题');
    expect(decrypted.content).toBe('机密正文');
    expect(decrypted.tags).toEqual(['工作', '私密']);
    expect(decrypted.pages).toBe('{"pages":[{"text":"页内明文"}]}');
    expect(decrypted.is_encrypted).toBe(true);
    expect(decrypted.__decryptedEncryptedNote).toBe(true);
  });

  test('错误主密钥时返回 locked 占位，不伪造空正文', async () => {
    const encrypted = await encryptNoteForServer({
      note: localNote,
      serverId: NOTE_ID,
      scope: 'user-a',
    });
    getMasterKeyBase64.mockResolvedValue(Buffer.alloc(32, 9).toString('base64'));

    const decrypted = await decryptServerNote({
      _id: NOTE_ID,
      user: 'user-a',
      title: '加密笔记',
      content: '',
      is_encrypted: true,
      encrypted_payload: encrypted.encrypted_payload,
    });

    expect(decrypted.__encryptedLocked).toBe(true);
    expect(decrypted.__encryptionError).toBe('CRYPTO_AUTH_FAILED');
    expect(decrypted.title).toBe('加密笔记');
    expect(decrypted.content).toBe('');
    // 密文仍然保留，便于本机恢复后再次解锁。
    expect(decrypted.encrypted_payload).toBe(encrypted.encrypted_payload);
  });

  test('信封损坏时锁定且不抛错', async () => {
    const decrypted = await decryptServerNote({
      _id: NOTE_ID,
      is_encrypted: true,
      encrypted_payload: { v: 1, title: '明文夹带' },
    });

    expect(decrypted.__encryptedLocked).toBe(true);
    expect(decrypted.__encryptionError).toBe('unexpected_envelope_fields');
  });

  test('hasUsableEnvelope 校验绑定关系', async () => {
    const encrypted = await encryptNoteForServer({
      note: localNote,
      serverId: NOTE_ID,
      scope: 'user-a',
    });

    expect(
      hasUsableEnvelope(
        { encryptedPayload: encrypted.encrypted_payload },
        NOTE_ID,
      ),
    ).toBe(true);
    expect(
      hasUsableEnvelope(
        { encryptedPayload: encrypted.encrypted_payload },
        '22222222-2222-5222-8222-222222222222',
      ),
    ).toBe(false);
  });

  test('resolveEncryptionScope 优先用服务端用户对象', () => {
    expect(resolveEncryptionScope({ user: { id: 'user-a' } })).toBe('user-a');
    expect(resolveEncryptionScope({ user: 'user-b' })).toBe('user-b');
    expect(resolveEncryptionScope({ user_id: 'user-c' })).toBe('user-c');
    expect(resolveEncryptionScope({}, 'fallback')).toBe('fallback');
  });
});
