/**
 * noteShareApi 契约回归：
 * - 路径改到真实后端 /notes/shares/（非 /api/notes/...）；
 * - list 用 note_id 参数（share.py:44），值必须是 toServerNoteId 派生的 UUID；
 * - create body 用后端字段 note/share_type（serializers/share.py:56-57 / share.py:97）；
 * - reset-link / stats / access-logs 已由后端提供对应 action。
 */
jest.mock('./apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const api = require('./apiClient').default;
const { toServerNoteId } = require('../notes/noteUplink');
const noteShareApi = require('./noteShareApi');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);
const KNOWN_UUID = '22222222-2222-5222-8222-222222222222';

describe('noteShareApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue([]);
    api.post.mockResolvedValue({});
    api.put.mockResolvedValue({});
    api.delete.mockResolvedValue({});
  });

  test('getNoteShares 走 GET /notes/shares/ 且 note_id 为派生的 UUID', async () => {
    await noteShareApi.getNoteShares(LOCAL_ID);
    const [url, opts] = api.get.mock.calls[0];
    expect(url).toBe('/notes/shares/');
    expect(opts.params.note_id).toBe(SERVER_ID);
  });

  test('getNoteShares 对已是 UUID 的入参原样透传', async () => {
    await noteShareApi.getNoteShares(KNOWN_UUID);
    const [, opts] = api.get.mock.calls[0];
    expect(opts.params.note_id).toBe(KNOWN_UUID);
  });

  test('updateNoteShare 用 PUT（后端只注册了 update→PUT）', async () => {
    await noteShareApi.updateNoteShare('share-1', { is_active: false });
    const [url] = api.put.mock.calls[0];
    expect(url).toBe('/notes/shares/share-1/');
    expect(api.patch).not.toHaveBeenCalled();
  });

  test('createNoteShare 用真实字段 note/share_type，且 note 派生为 UUID', async () => {
    await noteShareApi.createNoteShare({ note: LOCAL_ID, share_type: 'link' });
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/notes/shares/');
    expect(body).toEqual({ note: SERVER_ID, share_type: 'link' });
  });

  test('createNoteShare 兼容旧 note_id/access_type 并携带扩展字段', async () => {
    await noteShareApi.createNoteShare({
      note_id: LOCAL_ID,
      access_type: 'password',
      password: 'secret',
      expires_at: '2026-12-31T00:00:00Z',
      max_view_count: 10,
    });
    const [, body] = api.post.mock.calls[0];
    expect(body.note).toBe(SERVER_ID);
    expect(body.share_type).toBe('link');
    expect(body.password).toBe('secret');
    expect(body.is_password_protected).toBe(true);
    expect(body.expires_at).toBe('2026-12-31T00:00:00Z');
    expect(body.max_view_count).toBe(10);
  });

  test('createNoteShare 缺少 note/note_id 时 reject', async () => {
    await expect(noteShareApi.createNoteShare({ share_type: 'link' })).rejects.toThrow(
      /缺少/,
    );
    expect(api.post).not.toHaveBeenCalled();
  });

  test('deleteNoteShare 走 DELETE /notes/shares/{id}/', async () => {
    await noteShareApi.deleteNoteShare('share-1');
    expect(api.delete).toHaveBeenCalledWith('/notes/shares/share-1/');
  });

  test('revokeNoteShare 走 POST /notes/shares/{id}/revoke/', async () => {
    await noteShareApi.revokeNoteShare('share-2');
    expect(api.post).toHaveBeenCalledWith('/notes/shares/share-2/revoke/');
  });

  test('resetShareLink 走 POST /notes/shares/{id}/reset-link/', async () => {
    await noteShareApi.resetShareLink('share-3');
    expect(api.post).toHaveBeenCalledWith('/notes/shares/share-3/reset-link/');
  });

  test('getNoteShareStats 走 GET /notes/shares/{id}/stats/', async () => {
    await noteShareApi.getNoteShareStats('share-4');
    expect(api.get).toHaveBeenCalledWith('/notes/shares/share-4/stats/');
  });

  test('getShareAccessLogs 走分页 access-logs 接口', async () => {
    await noteShareApi.getShareAccessLogs('share-5', {page: 2, page_size: 10});
    expect(api.get).toHaveBeenCalledWith('/notes/shares/share-5/access-logs/', {
      params: {page: 2, page_size: 10},
    });
  });

  test('getShareByCode 匿名走 by_code，code 作为 query 参数', async () => {
    await noteShareApi.getShareByCode('AbC123');
    expect(api.get).toHaveBeenCalledWith('/notes/shares/by_code/', {
      params: {code: 'AbC123'},
      signal: undefined,
    });
  });

  test('getShareByCode 缺 code 时 reject，不发请求', async () => {
    await expect(noteShareApi.getShareByCode('')).rejects.toThrow(/分享码/);
    expect(api.get).not.toHaveBeenCalled();
  });

  test('getShareByCode 透传 AbortSignal', async () => {
    const controller = new AbortController();
    await noteShareApi.getShareByCode('AbC123', {signal: controller.signal});
    expect(api.get.mock.calls[0][1].signal).toBe(controller.signal);
  });

  test('verifySharePassword 用 POST body.password 调 verify_password', async () => {
    await noteShareApi.verifySharePassword('share-6', 'share-test-password');
    expect(api.post).toHaveBeenCalledWith(
      '/notes/shares/share-6/verify_password/',
      {password: 'share-test-password'},
      {signal: undefined},
    );
  });

  test('verifySharePassword 缺 id/password 时 reject', async () => {
    await expect(noteShareApi.verifySharePassword('', 'x')).rejects.toThrow(/分享ID/);
    await expect(noteShareApi.verifySharePassword('share-6', '')).rejects.toThrow(
      /访问密码/,
    );
    expect(api.post).not.toHaveBeenCalled();
  });
});
