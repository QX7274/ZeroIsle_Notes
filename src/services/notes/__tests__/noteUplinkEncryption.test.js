/**
 * NA-EXT-06：加密笔记上行。
 *
 * 断言 payload 中只有信封与占位标题，真实标题/正文/搜索文本绝不上行；
 * 信封缺失时拒绝发送，不静默回退明文。
 */
jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { put: jest.fn(), post: jest.fn(), delete: jest.fn(), get: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn(() => true) },
}));
jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn(), createObjectId: jest.fn(() => 'oid-1') },
}));

const mockEncryptNoteForServer = jest.fn();
jest.mock('../../security/noteEncryptionService', () => ({
  __esModule: true,
  ENCRYPTED_NOTE_TITLE: '加密笔记',
  encryptNoteForServer: (...args) => mockEncryptNoteForServer(...args),
  isEncryptionLocked: note => {
    if (!note || !note.metadata) {
      return false;
    }
    try {
      return JSON.parse(note.metadata).encryption_locked === true;
    } catch (error) {
      return false;
    }
  },
}));

const api = require('../../api/apiClient').default;
const { networkService } = require('../../network/networkService');
const uplink = require('../noteUplink');

const b64 = bytes => Buffer.alloc(bytes, 3).toString('base64');
const makeEnvelope = noteId => ({
  v: 1,
  alg: 'aes-256-gcm',
  note_id: noteId,
  nonce: b64(12),
  ciphertext: b64(48),
  wrapped_dek: { nonce: b64(12), ciphertext: b64(48) },
});

describe('noteUplink encryption', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
    mockEncryptNoteForServer.mockReset();
    mockEncryptNoteForServer.mockImplementation(async ({ serverId }) => ({
      is_encrypted: true,
      encryption_version: 1,
      encrypted_payload: makeEnvelope(serverId),
    }));
  });

  test('buildServerPayload 加密分支只发送信封与占位字段', () => {
    const serverId = uplink.toServerNoteId('local-enc');
    const envelope = makeEnvelope(serverId);
    const note = {
      _id: 'local-enc',
      user_id: 'user-a',
      title: '机密标题',
      content: '机密正文',
      tags: ['工作'],
      pages: '{"pages":[]}',
      is_encrypted: true,
      encryptedPayload: JSON.stringify(envelope),
      is_public: true,
    };

    const payload = uplink.buildServerPayload(note, serverId);

    expect(payload).toEqual(
      expect.objectContaining({
        id: serverId,
        realm_id: 'local-enc',
        title: '加密笔记',
        content: '',
        search_text: '',
        is_encrypted: true,
        encryption_version: 1,
        encrypted_payload: envelope,
        is_public: false,
      }),
    );
    expect(payload.tags).toBeUndefined();
    expect(payload.pages).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('机密');
  });

  test('加密笔记缺少信封时抛错，不回退明文', () => {
    const serverId = uplink.toServerNoteId('local-enc-2');

    expect(() =>
      uplink.buildServerPayload(
        {
          _id: 'local-enc-2',
          title: '机密标题',
          content: '机密正文',
          is_encrypted: true,
        },
        serverId,
      ),
    ).toThrow(
      expect.objectContaining({ code: 'ENCRYPTED_NOTE_MISSING_ENVELOPE' }),
    );
  });

  test('pushNote 首次上行前生成信封并回写本地', async () => {
    api.put.mockResolvedValue({ data: { updated_at: '2026-12-12T10:00:00Z' } });
    const serverId = uplink.toServerNoteId('local-enc-3');
    const envelope = makeEnvelope(serverId);
    mockEncryptNoteForServer.mockResolvedValue({
      is_encrypted: true,
      encryption_version: 1,
      encrypted_payload: envelope,
    });
    const target = { metadata: '{}', is_synced: false };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
    };

    const result = await uplink.pushNote(
      {
        _id: 'local-enc-3',
        user_id: 'user-a',
        title: '机密标题',
        content: '机密正文',
        is_encrypted: true,
      },
      realm,
    );

    expect(result.pushed).toBe(true);
    expect(mockEncryptNoteForServer).toHaveBeenCalledWith(
      expect.objectContaining({ serverId, scope: 'user-a' }),
    );
    const payload = api.put.mock.calls[0][1];
    expect(payload.encrypted_payload).toEqual(envelope);
    expect(JSON.stringify(payload)).not.toContain('机密');
    expect(target.is_encrypted).toBe(true);
    expect(JSON.parse(target.encryptedPayload)).toEqual(envelope);
  });

  test('已有旧信封时再次上行仍重新加密当前明文', async () => {
    api.put.mockResolvedValue({ data: { updated_at: '2026-12-12T11:00:00Z' } });
    const serverId = uplink.toServerNoteId('local-enc-5');
    const staleEnvelope = makeEnvelope(serverId);
    const freshEnvelope = makeEnvelope(serverId);
    freshEnvelope.ciphertext = b64(64);
    mockEncryptNoteForServer.mockResolvedValue({
      is_encrypted: true,
      encryption_version: 1,
      encrypted_payload: freshEnvelope,
    });
    const target = { metadata: '{}', is_synced: true };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
    };

    await uplink.pushNote(
      {
        _id: 'local-enc-5',
        user_id: 'user-a',
        title: '改过的标题',
        content: '改过的正文',
        is_encrypted: true,
        encryptedPayload: JSON.stringify(staleEnvelope),
      },
      realm,
    );

    expect(mockEncryptNoteForServer).toHaveBeenCalledTimes(1);
    expect(api.put.mock.calls[0][1].encrypted_payload).toEqual(freshEnvelope);
    expect(JSON.parse(target.encryptedPayload)).toEqual(freshEnvelope);
  });

  test('locked 占位笔记拒绝上行，避免空内容覆盖密文', async () => {
    const serverId = uplink.toServerNoteId('local-enc-6');
    const realm = {
      objectForPrimaryKey: jest.fn(() => null),
      write: jest.fn(fn => fn()),
    };

    await expect(
      uplink.pushNote(
        {
          _id: 'local-enc-6',
          user_id: 'user-a',
          title: '加密笔记',
          content: '',
          metadata: JSON.stringify({ encryption_locked: true }),
          is_encrypted: true,
          encryptedPayload: JSON.stringify(makeEnvelope(serverId)),
        },
        realm,
      ),
    ).rejects.toMatchObject({ code: 'ENCRYPTED_NOTE_LOCKED' });

    expect(api.put).not.toHaveBeenCalled();
    expect(mockEncryptNoteForServer).not.toHaveBeenCalled();
  });

  test('加密笔记 409 时不把服务端密文写成空壳冲突副本', async () => {
    const serverId = '11111111-1111-5111-8111-111111111111';
    const conflict = Object.assign(new Error('409'), {
      response: {
        status: 409,
        data: {
          server_note: {
            id: serverId,
            title: '加密笔记',
            content: '',
            is_encrypted: true,
          },
        },
      },
    });
    api.put.mockRejectedValue(conflict);
    const realm = {
      objectForPrimaryKey: jest.fn(() => null),
      write: jest.fn(fn => fn()),
      create: jest.fn(),
    };

    await expect(
      uplink.pushNote(
        {
          _id: 'local-enc-4',
          metadata: JSON.stringify({
            server_id: serverId,
            server_updated_at: '2026-12-12T09:00:00Z',
          }),
          title: '机密',
          content: '正文',
          is_encrypted: true,
          encryptedPayload: JSON.stringify(makeEnvelope(serverId)),
        },
        realm,
      ),
    ).rejects.toBe(conflict);

    expect(realm.create).not.toHaveBeenCalled();
  });
});
