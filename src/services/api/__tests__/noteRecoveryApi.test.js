/**
 * noteRecoveryApi 契约：GET/PUT /notes/recovery/（backend/notes/urls.py）。
 * 只传输加密后的 recovery blob 与 expected_version，不发送恢复码/KEK。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}));

const api = require('../apiClient').default;
const {
  fetchRecoveryRecord,
  saveRecoveryRecord,
  RECOVERY_ENDPOINT,
} = require('../noteRecoveryApi');

const BLOB = {
  v: 1,
  alg: 'aes-256-gcm',
  user_id: 'u1',
  key_id: 'AAAAAAAAAAA=',
  version: 1,
  kdf: { name: 'hkdf-sha256', salt: 'AAAAAAAAAAAAAAAAAAAAAA==' },
  nonce: 'AAAAAAAAAAAAAAAA',
  ciphertext: 'A'.repeat(64),
};

describe('noteRecoveryApi', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('GET 空记录返回 version=0 与 recovery=null', async () => {
    api.get.mockResolvedValue({
      data: { recovery: null, version: 0, created_at: null, updated_at: null },
      config: {},
      status: 200,
    });
    await expect(fetchRecoveryRecord()).resolves.toEqual({
      recovery: null,
      version: 0,
      createdAt: null,
      updatedAt: null,
    });
    expect(api.get).toHaveBeenCalledWith(RECOVERY_ENDPOINT);
    expect(RECOVERY_ENDPOINT).toBe('/notes/recovery/');
  });

  test('PUT 传 recovery + expected_version 并解包返回记录', async () => {
    api.put.mockResolvedValue({
      data: {
        recovery: BLOB,
        version: 1,
        created_at: '2026-12-18T00:00:00Z',
        updated_at: '2026-12-18T00:00:00Z',
      },
      config: {},
      status: 200,
    });
    const result = await saveRecoveryRecord({
      recovery: BLOB,
      expectedVersion: 0,
    });
    expect(api.put).toHaveBeenCalledWith(RECOVERY_ENDPOINT, {
      recovery: BLOB,
      expected_version: 0,
    });
    expect(result.version).toBe(1);
    expect(result.recovery).toEqual(BLOB);
  });

  test('非法入参不发请求', async () => {
    await expect(
      saveRecoveryRecord({ recovery: null, expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 'RECOVERY_BLOB_INVALID' });
    await expect(
      saveRecoveryRecord({ recovery: BLOB, expectedVersion: -1 }),
    ).rejects.toMatchObject({ code: 'RECOVERY_BLOB_INVALID' });
    await expect(
      saveRecoveryRecord({ recovery: BLOB, expectedVersion: 1.5 }),
    ).rejects.toMatchObject({ code: 'RECOVERY_BLOB_INVALID' });
    expect(api.put).not.toHaveBeenCalled();
  });

  test('错误保留后端 code/status 与消息', async () => {
    api.put.mockRejectedValue({
      code: 2002,
      message: '恢复记录版本已变化，请刷新后重试',
      response: { status: 409, data: { code: 2002 } },
    });
    await expect(
      saveRecoveryRecord({ recovery: BLOB, expectedVersion: 0 }),
    ).rejects.toMatchObject({
      code: 2002,
      status: 409,
      message: '恢复记录版本已变化，请刷新后重试',
    });
  });
});
