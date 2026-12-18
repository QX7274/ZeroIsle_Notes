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

jest.mock('../network/networkService', () => ({
  __esModule: true,
  default: { isOnline: jest.fn(() => true) },
  networkService: { isOnline: jest.fn(() => true) },
}));

const api = require('./apiClient').default;
const { networkService } = require('../network/networkService');
const { toServerNoteId } = require('../notes/noteUplink');
const noteVersionApi = require('./noteVersionApi');

const LOCAL_ID = '507f1f77bcf86cd799439011';
const SERVER_ID = toServerNoteId(LOCAL_ID);
const KNOWN_UUID = '11111111-1111-5111-8111-111111111111';

describe('noteVersionApi 端点契约', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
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

  test('getVersions 解析后端 current_page 分页字段（AUD-A-005）', async () => {
    api.get.mockResolvedValue({
      count: 45,
      current_page: 3,
      total_pages: 3,
      results: [{ id: 'v-41' }],
    });
    const page = await noteVersionApi.getVersions(LOCAL_ID, { page: 3, pageSize: 20 });
    expect(page.page).toBe(3);
    expect(page.total).toBe(45);
    expect(page.items).toHaveLength(1);
  });

  test('getLatestAutoSave 把本地 id 派生成服务端 UUID 放进 note_id', async () => {    await noteVersionApi.getLatestAutoSave(LOCAL_ID);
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

  test('createVersion 手动保存前快照走普通创建并携带保存前内容', async () => {
    api.post.mockResolvedValue({ id: 'v-1' });
    const result = await noteVersionApi.createVersion(LOCAL_ID, {
      title: '保存前标题',
      content: '保存前正文',
      description: '保存前自动备份',
    });

    expect(result).toEqual({ created: true, version: { id: 'v-1' } });
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/notes/versions/');
    expect(body.note).toBe(SERVER_ID);
    expect(body.title).toBe('保存前标题');
    expect(body.content).toBe('保存前正文');
    expect(body.description).toBe('保存前自动备份');
  });

  test('createVersion 自动保存快照走 create_auto_save', async () => {
    await noteVersionApi.createVersion(LOCAL_ID, {
      title: '标题',
      content: '正文',
      autoSave: true,
    });
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/notes/versions/create_auto_save/');
    expect(body.note).toBe(SERVER_ID);
  });

  test('createVersion 离线不发请求，也不阻断保存', async () => {
    networkService.isOnline.mockReturnValue(false);
    const result = await noteVersionApi.createVersion(LOCAL_ID, { title: 't' });
    expect(result).toEqual({ created: false, reason: 'offline' });
    expect(api.post).not.toHaveBeenCalled();
  });

  test('createVersion 笔记尚未上行（404）返回未创建而非抛错', async () => {
    api.post.mockRejectedValue({ response: { status: 404 } });
    const result = await noteVersionApi.createVersion(LOCAL_ID, { title: 't' });
    expect(result).toEqual({ created: false, reason: 'note_not_uploaded' });
  });

  test('createVersion 其他失败照常抛出，由保存链路降级', async () => {
    api.post.mockRejectedValue({ response: { status: 500 }, message: 'boom' });
    await expect(noteVersionApi.createVersion(LOCAL_ID, { title: 't' })).rejects.toMatchObject({
      code: 500,
    });
  });
});
