/**
 * noteCommentApi 契约回归（NA-EXT-01）：
 * - 路径必须是 /notes/comments/（notes.urls 的 comments router），不是 /api/v1/...；
 * - list 用 note_id 参数，本地 ObjectId 经 toServerNoteId 派生为 UUID；
 * - create 字段为后端序列化器要求的 {note, content, parent?}；
 * - DRF 分页 current_page/total_pages/page_size 归一化为 items/page/totalPages；
 * - 后端 detail 文案进入 Error.message，状态码保留在 code，页面可直接展示。
 */
jest.mock('../apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

const api = require('../apiClient').default;
const {toServerNoteId} = require('../../notes/noteUplink');
const noteCommentApi = require('../noteCommentApi');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);
const KNOWN_UUID = '33333333-3333-5333-8333-333333333333';

const commentPayload = (overrides = {}) => ({
  id: 'c1',
  note: KNOWN_UUID,
  user: 'u1',
  username: 'alice',
  user_avatar: null,
  content: '第一条评论',
  parent: null,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-10T10:00:00Z',
  is_deleted: false,
  likes_count: 2,
  replies_count: 0,
  is_reply: false,
  ...overrides,
});

describe('noteCommentApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({});
    api.post.mockResolvedValue({});
    api.put.mockResolvedValue({});
    api.delete.mockResolvedValue({});
  });

  test('getComments 走 GET /notes/comments/ 并派生 UUID', async () => {
    api.get.mockResolvedValue({
      count: 1,
      results: [commentPayload()],
      current_page: 1,
      total_pages: 1,
      page_size: 20,
    });

    const page = await noteCommentApi.getComments(LOCAL_ID, {page: 2, pageSize: 10});

    const [url, options] = api.get.mock.calls[0];
    expect(url).toBe('/notes/comments/');
    expect(options.params).toEqual({note_id: SERVER_ID, page: 2, page_size: 10});
    expect(page.total).toBe(1);
    expect(page.page).toBe(1);
    expect(page.totalPages).toBe(1);
    expect(page.items[0]).toMatchObject({
      id: 'c1',
      noteId: KNOWN_UUID,
      username: 'alice',
      content: '第一条评论',
      likesCount: 2,
      isReply: false,
    });
  });

  test('getComments 对已是 UUID 的入参原样透传', async () => {
    api.get.mockResolvedValue({count: 0, results: []});

    await noteCommentApi.getComments(KNOWN_UUID);

    expect(api.get.mock.calls[0][1].params.note_id).toBe(KNOWN_UUID);
  });

  test('getComments 拒绝空笔记 id，不发请求', async () => {
    await expect(noteCommentApi.getComments('')).rejects.toThrow(/缺少笔记ID/);
    expect(api.get).not.toHaveBeenCalled();
  });

  test('getCommentCounts 走 counts 端点、派生 UUID 并归一化计数', async () => {
    api.get.mockResolvedValue({
      counts: {[SERVER_ID]: 3, [KNOWN_UUID]: '0', 'not-requested': 9},
    });

    const counts = await noteCommentApi.getCommentCounts([LOCAL_ID, KNOWN_UUID]);

    const [url, options] = api.get.mock.calls[0];
    expect(url).toBe('/notes/comments/counts/');
    expect(options.params.note_ids).toBe(`${SERVER_ID},${KNOWN_UUID}`);
    expect(counts).toEqual({[SERVER_ID]: 3, [KNOWN_UUID]: 0, 'not-requested': 9});
  });

  test('getCommentCounts 空入参不发请求，超过 100 条分批', async () => {
    await expect(noteCommentApi.getCommentCounts([])).resolves.toEqual({});
    expect(api.get).not.toHaveBeenCalled();

    const ids = Array.from({length: 101}, (_, index) =>
      `00000000-0000-5000-8000-${String(index).padStart(12, '0')}`,
    );
    api.get.mockResolvedValue({counts: {}});

    await noteCommentApi.getCommentCounts(ids);

    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get.mock.calls[0][1].params.note_ids.split(',')).toHaveLength(100);
    expect(api.get.mock.calls[1][1].params.note_ids.split(',')).toHaveLength(1);
  });

  test('createComment 使用后端字段 {note, content} 并裁剪空白', async () => {
    api.post.mockResolvedValue(commentPayload());

    const created = await noteCommentApi.createComment({
      note: LOCAL_ID,
      content: '  新评论  ',
    });

    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/notes/comments/');
    expect(body).toEqual({note: SERVER_ID, content: '新评论'});
    expect(created.id).toBe('c1');
  });

  test('createComment 支持 parent 回复并拒绝空内容', async () => {
    api.post.mockResolvedValue(commentPayload({parent: 'parent-1', is_reply: true}));

    await noteCommentApi.createComment({
      note: KNOWN_UUID,
      content: '回复',
      parent: 'parent-1',
    });
    expect(api.post.mock.calls[0][1]).toEqual({
      note: KNOWN_UUID,
      content: '回复',
      parent: 'parent-1',
    });

    await expect(
      noteCommentApi.createComment({note: KNOWN_UUID, content: '   '}),
    ).rejects.toThrow(/不能为空/);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  test('replyComment 走 POST /notes/comments/{id}/reply/', async () => {
    api.post.mockResolvedValue(commentPayload({id: 'r1', parent: 'c1', is_reply: true}));

    const reply = await noteCommentApi.replyComment('c1', ' 回复内容 ');

    expect(api.post).toHaveBeenCalledWith('/notes/comments/c1/reply/', {
      content: '回复内容',
    });
    expect(reply.isReply).toBe(true);
  });

  test('updateComment 用 PUT /notes/comments/{id}/', async () => {
    api.put.mockResolvedValue(commentPayload({content: '改过的评论'}));

    await noteCommentApi.updateComment('c1', '改过的评论');

    expect(api.put).toHaveBeenCalledWith('/notes/comments/c1/', {
      content: '改过的评论',
    });
  });

  test('deleteComment 走 DELETE /notes/comments/{id}/', async () => {
    api.delete.mockResolvedValue(undefined);

    await noteCommentApi.deleteComment('c1');

    expect(api.delete).toHaveBeenCalledWith('/notes/comments/c1/');
  });

  test('likeComment / unlikeComment 归一化 likes_count', async () => {
    api.post.mockResolvedValueOnce({status: 'success', likes_count: 3});
    api.post.mockResolvedValueOnce({status: 'success', likes_count: 2});

    await expect(noteCommentApi.likeComment('c1')).resolves.toEqual({
      status: 'success',
      likesCount: 3,
    });
    await expect(noteCommentApi.unlikeComment('c1')).resolves.toEqual({
      status: 'success',
      likesCount: 2,
    });
    expect(api.post).toHaveBeenNthCalledWith(1, '/notes/comments/c1/like/');
    expect(api.post).toHaveBeenNthCalledWith(2, '/notes/comments/c1/unlike/');
  });

  test('后端 detail 文案与状态码进入 Error', async () => {
    api.get.mockRejectedValue({
      message: 'Request failed with status code 403',
      response: {status: 403, data: {detail: '您没有权限查看此笔记的评论'}},
    });

    await expect(noteCommentApi.getComments(KNOWN_UUID)).rejects.toMatchObject({
      message: '您没有权限查看此笔记的评论',
      code: 403,
    });
  });
});
