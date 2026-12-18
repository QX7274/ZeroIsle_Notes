/**
 * NA-EXT-06：加密笔记下行。
 *
 * 验证信封字段落库、locked 占位不清空本地已有明文，以及 pullNotes 先解密
 * 再映射。真实解密由 noteEncryptionService/原生模块测试覆盖。
 */
jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  __esModule: true,
  networkService: { isOnline: jest.fn(() => true) },
}));
jest.mock('../../../utils/logService', () => ({
  __esModule: true,
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../search/noteIndexService', () => ({
  __esModule: true,
  upsertNoteIndexSafe: jest.fn(),
  removeNoteIndexSafe: jest.fn(),
}));

const mockDecryptServerNote = jest.fn();
jest.mock('../../security/noteEncryptionService', () => ({
  __esModule: true,
  decryptServerNote: (...args) => mockDecryptServerNote(...args),
}));

const apiClient = require('../../api/apiClient').default;
const { pullNotes, mapServerNote } = require('../notePull');

const NOTE_ID = '11111111-1111-5111-8111-111111111111';
const envelope = {
  v: 1,
  alg: 'aes-256-gcm',
  note_id: NOTE_ID,
  nonce: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  wrapped_dek: {
    nonce: 'AAAAAAAAAAAAAAAA',
    ciphertext:
      'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  },
};

const createRealm = initial => {
  const store = new Map((initial || []).map(note => [note._id, { ...note }]));
  const realm = {
    store,
    find: jest.fn(async () => Array.from(store.values())),
    create: jest.fn(async (collection, data) => {
      store.set(data._id, { ...data });
    }),
    update: jest.fn(async (collection, id, data) => {
      store.set(id, { ...(store.get(id) || { _id: id }), ...data });
    }),
    objectForPrimaryKey: jest.fn((schema, id) => store.get(id) || null),
  };
  realm.getRealm = jest.fn(async () => realm);
  return realm;
};

const page = items => ({
  success: true,
  data: { items, next_cursor: null },
  errors: [],
});

describe('notePull encryption', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockReset();
    mockDecryptServerNote.mockImplementation(async item => item);
  });

  test('mapServerNote 落库加密标记与信封', () => {
    const mapped = mapServerNote(
      {
        _id: NOTE_ID,
        title: '加密笔记',
        content: '',
        is_encrypted: true,
        encryption_version: 1,
        encrypted_payload: envelope,
        updated_at: '2026-12-12T00:00:00Z',
      },
      null,
    );

    expect(mapped.is_encrypted).toBe(true);
    expect(mapped.encryptionVersion).toBe(1);
    expect(JSON.parse(mapped.encryptedPayload)).toEqual(envelope);
  });

  test('locked 下行不清空本地已有明文，并写入 metadata 标记', () => {
    const existing = {
      _id: NOTE_ID,
      title: '本机可见标题',
      content: '本机可见正文',
      metadata: '{}',
    };
    const mapped = mapServerNote(
      {
        _id: NOTE_ID,
        title: '加密笔记',
        content: '',
        is_encrypted: true,
        encrypted_payload: envelope,
        __encryptedLocked: true,
        __encryptionError: 'NOTE_KEY_UNAVAILABLE',
      },
      existing,
    );

    expect(mapped.title).toBe('本机可见标题');
    expect(mapped.content).toBe('本机可见正文');
    const metadata = JSON.parse(mapped.metadata);
    expect(metadata.encryption_locked).toBe(true);
    expect(metadata.encryption_error).toBe('NOTE_KEY_UNAVAILABLE');
  });

  test('pullNotes 先解密再映射，明文写入本地', async () => {
    mockDecryptServerNote.mockResolvedValue({
      _id: NOTE_ID,
      title: '解密标题',
      content: '解密正文',
      is_encrypted: true,
      encryption_version: 1,
      encrypted_payload: envelope,
      updated_at: '2026-12-12T00:00:00Z',
      __decryptedEncryptedNote: true,
    });
    apiClient.get.mockResolvedValue(
      page([
        {
          _id: NOTE_ID,
          title: '加密笔记',
          content: '',
          is_encrypted: true,
          encrypted_payload: envelope,
          updated_at: '2026-12-12T00:00:00Z',
        },
      ]),
    );
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result.pulled).toBe(1);
    expect(mockDecryptServerNote).toHaveBeenCalledTimes(1);
    expect(realm.store.get(NOTE_ID).title).toBe('解密标题');
    expect(realm.store.get(NOTE_ID).content).toBe('解密正文');
    expect(realm.store.get(NOTE_ID).is_encrypted).toBe(true);
  });

  test('解不开时仍落库，但只保存占位并标记 locked', async () => {
    mockDecryptServerNote.mockResolvedValue({
      _id: NOTE_ID,
      title: '加密笔记',
      content: '',
      is_encrypted: true,
      encrypted_payload: envelope,
      updated_at: '2026-12-12T00:00:00Z',
      __encryptedLocked: true,
      __encryptionError: 'CRYPTO_AUTH_FAILED',
    });
    apiClient.get.mockResolvedValue(
      page([
        {
          _id: NOTE_ID,
          title: '加密笔记',
          content: '',
          is_encrypted: true,
          encrypted_payload: envelope,
          updated_at: '2026-12-12T00:00:00Z',
        },
      ]),
    );
    const realm = createRealm();

    const result = await pullNotes({ realmService: realm });

    expect(result.pulled).toBe(1);
    const stored = realm.store.get(NOTE_ID);
    expect(stored.title).toBe('加密笔记');
    expect(stored.content).toBe('');
    expect(JSON.parse(stored.metadata).encryption_locked).toBe(true);
  });
});
