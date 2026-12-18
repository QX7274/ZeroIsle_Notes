/**
 * noteCollaborationApi 契约回归（NA-EXT-03）：
 * - 路径是 /notes/collaborations/，不带 /api/v1；
 * - list 用 note_id 参数，本地 ObjectId 经 toServerNoteId 派生为 UUID；
 * - create 支持 username 邀请，字段为 {note, username, permission}；
 * - 权限更新走 PATCH（后端 partial_update），移除走 DELETE；
 * - 后端 detail 文案进入 Error.message，状态码保留在 code。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const api = require('../apiClient').default;
const { toServerNoteId } = require('../../notes/noteUplink');
const collaborationApi = require('../noteCollaborationApi');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);
const KNOWN_UUID = '33333333-3333-5333-8333-333333333333';

const payload = (overrides = {}) => ({
  id: 'c1',
  note: KNOWN_UUID,
  note_title: '协作笔记',
  user: 'u1',
  username: 'bob',
  user_avatar: null,
  permission: 'write',
  permission_display: '可编辑',
  created_by: 'owner-1',
  created_by_username: 'alice',
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  is_active: true,
  ...overrides,
});

describe('noteCollaborationApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue([]);
    api.post.mockResolvedValue({});
    api.patch.mockResolvedValue({});
    api.delete.mockResolvedValue(undefined);
  });

  test('listCollaborations 走 GET /notes/collaborations/ 并派生 UUID', async () => {
    api.get.mockResolvedValue([payload()]);

    const items = await collaborationApi.listCollaborations(LOCAL_ID);

    const [url, options] = api.get.mock.calls[0];
    expect(url).toBe('/notes/collaborations/');
    expect(options.params).toEqual({note_id: SERVER_ID});
    expect(items[0]).toMatchObject({
      id: 'c1',
      noteId: KNOWN_UUID,
      username: 'bob',
      permission: 'write',
      permissionLabel: '可编辑',
      createdBy: 'owner-1',
    });
  });

  test('listCollaborations 对 UUID 原样透传并拒绝空 id', async () => {
    await collaborationApi.listCollaborations(KNOWN_UUID);
    expect(api.get.mock.calls[0][1].params.note_id).toBe(KNOWN_UUID);

    await expect(collaborationApi.listCollaborations('')).rejects.toThrow(
      /缺少笔记ID/,
    );
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  test('createCollaboration 按用户名邀请并裁剪空白', async () => {
    api.post.mockResolvedValue(payload());

    const created = await collaborationApi.createCollaboration({
      note: LOCAL_ID,
      username: '  bob  ',
      permission: 'write',
    });

    expect(api.post).toHaveBeenCalledWith('/notes/collaborations/', {
      note: SERVER_ID,
      username: 'bob',
      permission: 'write',
    });
    expect(created.userId).toBe('u1');
  });

  test('createCollaboration 默认只读，缺少用户名/非法权限直接拒绝', async () => {
    api.post.mockResolvedValue(payload({ permission: 'read' }));

    await collaborationApi.createCollaboration({ note: KNOWN_UUID, username: 'bob' });
    expect(api.post.mock.calls[0][1]).toEqual({
      note: KNOWN_UUID,
      username: 'bob',
      permission: 'read',
    });

    await expect(
      collaborationApi.createCollaboration({ note: KNOWN_UUID, username: '  ' }),
    ).rejects.toThrow(/用户名/);
    await expect(
      collaborationApi.createCollaboration({
        note: KNOWN_UUID,
        username: 'bob',
        permission: 'view',
      }),
    ).rejects.toThrow(/无效的协作权限/);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  test('updateCollaboration 用 PATCH /notes/collaborations/{id}/', async () => {
    api.patch.mockResolvedValue(payload({ permission: 'admin' }));

    const updated = await collaborationApi.updateCollaboration('c1', 'admin');

    expect(api.patch).toHaveBeenCalledWith('/notes/collaborations/c1/', {
      permission: 'admin',
    });
    expect(updated.permission).toBe('admin');
  });

  test('removeCollaboration 走 DELETE /notes/collaborations/{id}/', async () => {
    await collaborationApi.removeCollaboration('c1');

    expect(api.delete).toHaveBeenCalledWith('/notes/collaborations/c1/');
  });

  test('listMyCollaborations 走 my_collaborations 固定路径', async () => {
    api.get.mockResolvedValue([payload()]);

    await collaborationApi.listMyCollaborations();

    expect(api.get).toHaveBeenCalledWith('/notes/collaborations/my_collaborations/');
  });

  test('后端 detail 文案与状态码进入 Error', async () => {
    api.post.mockRejectedValue({
      message: 'Request failed with status code 404',
      response: { status: 404, data: { detail: '协作者不存在' } },
    });

    await expect(
      collaborationApi.createCollaboration({
        note: KNOWN_UUID,
        username: 'nobody',
      }),
    ).rejects.toMatchObject({ message: '协作者不存在', code: 404 });
  });
});
