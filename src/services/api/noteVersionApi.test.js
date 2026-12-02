/**
 * noteVersionApi 契约回归：
 * - 后端按服务端笔记 UUID 查版本，本地 Mongo ObjectId 必须经 toServerNoteId 派生；
 * - 已是 UUID 的入参原样透传；
 * - 版本自身 id 的 compare/restore 不做映射。
 * 依据：backend/notes/views/version.py:55/63（list 用 note_id）、:174/179（auto_save）、
 *       :195/200（create_auto_save 的 note）。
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
const noteVersionApi = require('./noteVersionApi');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);
const KNOWN_UUID = '11111111-1111-5111-8111-111111111111';

describe('noteVersionApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.get.mockResolvedValue({ results: [], count: 0 });
    api.post.mockResolvedValue({});
  });

  test('toServerNoteId 派生结果是合法 UUID（前置断言）', () => {
    expect(SERVER_ID).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  test('getVersions 把本地 id 派生成服务端 UUID 放进 note_id', async () => {
    await noteVersionApi.getVersions(LOCAL_ID);
    const [url, opts] = api.get.mock.calls[0];
    expect(url).toBe('/notes/versions/');
    expect(opts.params.note_id).toBe(SERVER_ID);
    expect(opts.params.note_id).not.toBe(LOCAL_ID);
    expect(opts.params.page).toBe(1);
    expect(opts.params.page_size).toBe(20);
  });

  test('getVersions 对已是 UUID 的入参原样透传', async () => {
    await noteVersionApi.getVersions(KNOWN_UUID);
    const [, opts] = api.get.mock.calls[0];
    expect(opts.params.note_id).toBe(KNOWN_UUID);
  });

  test('getLatestAutoSave 把本地 id 派生成服务端 UUID 放进 note_id', async () => {
    await noteVersionApi.getLatestAutoSave(LOCAL_ID);
    const [url, opts] = api.get.mock.calls[0];
    expect(url).toBe('/notes/versions/auto_save/');
    expect(opts.params.note_id).toBe(SERVER_ID);
  });

  test('compareVersions 用版本自身 id，不做笔记 id 映射', async () => {
    await noteVersionApi.compareVersions('v-from', 'v-to');
    const [url, opts] = api.get.mock.calls[0];
    expect(url).toBe('/notes/versions/compare/');
    expect(opts.params).toEqual({ from_id: 'v-from', to_id: 'v-to' });
  });

  test('restoreVersion 走版本自身 id 的 restore 路由', async () => {
    await noteVersionApi.restoreVersion('v-123');
    expect(api.post).toHaveBeenCalledWith('/notes/versions/v-123/restore/', null, expect.anything());
  });

  test('createAutoSave 把 body.note 派生成服务端 UUID，保留 title/content', async () => {
    await noteVersionApi.createAutoSave({
      note: LOCAL_ID,
      title: '标题',
      content: '正文',
    });
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/notes/versions/create_auto_save/');
    expect(body.note).toBe(SERVER_ID);
    expect(body.title).toBe('标题');
    expect(body.content).toBe('正文');
  });
});
