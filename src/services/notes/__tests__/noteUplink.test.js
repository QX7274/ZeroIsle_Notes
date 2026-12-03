jest.mock('../../api/apiClient', () => ({
  __esModule: true,
  default: { put: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));
jest.mock('../../network/networkService', () => ({
  networkService: { isOnline: jest.fn() },
}));
jest.mock('../../../utils/logService', () => ({
  logService: { warn: jest.fn(), error: jest.fn() },
}));

const api = require('../../api/apiClient').default;
const { networkService } = require('../../network/networkService');
const uplink = require('../noteUplink');

describe('noteUplink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    networkService.isOnline.mockReturnValue(true);
  });

  test('toServerNoteId 确定性且为合法 UUID', () => {
    const a = uplink.toServerNoteId('507f1f77bcf86cd799439011');
    const b = uplink.toServerNoteId('507f1f77bcf86cd799439011');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test('离线时不上行', async () => {
    networkService.isOnline.mockReturnValue(false);
    const res = await uplink.pushNote({ _id: 'abc', title: 't', content: 'c' });
    expect(res).toEqual({ pushed: false, reason: 'offline' });
    expect(api.put).not.toHaveBeenCalled();
  });

  test('PUT 404 时回退 POST 创建，并回写 server_id', async () => {
    const notFound = Object.assign(new Error('404'), { response: { status: 404 } });
    api.put.mockRejectedValue(notFound);
    api.post.mockResolvedValue({ data: { id: 'x' } });

    const written = [];
    const target = { metadata: '{}', is_synced: false };
    const realm = {
      objectForPrimaryKey: jest.fn(() => target),
      write: jest.fn(fn => fn()),
    };

    const note = { _id: 'local-1', title: 'T', content: 'C', is_favorite: true };
    const res = await uplink.pushNote(note, realm);

    expect(res.pushed).toBe(true);
    const serverId = uplink.toServerNoteId('local-1');
    expect(api.put).toHaveBeenCalledWith(`/notes/notes/${serverId}/`, expect.objectContaining({ id: serverId, realm_id: 'local-1' }));
    expect(api.post).toHaveBeenCalledWith('/notes/notes/', expect.objectContaining({ id: serverId }));
    expect(JSON.parse(target.metadata).server_id).toBe(serverId);
    expect(target.is_synced).toBe(true);
    expect(written).toBeDefined();
  });

  test('已回写的字符串 metadata.server_id 会被优先使用', async () => {
    api.put.mockResolvedValue({ data: {} });
    const serverId = '11111111-1111-5111-8111-111111111111';
    const note = {
      _id: 'local-2',
      title: 'T',
      content: 'C',
      metadata: JSON.stringify({ server_id: serverId }),
    };
    const res = await uplink.pushNote(note, null);
    expect(res.serverId).toBe(serverId);
    expect(api.put).toHaveBeenCalledWith(`/notes/notes/${serverId}/`, expect.objectContaining({ id: serverId }));
  });

  test('服务端 500 不会回退 POST（避免重复创建）', async () => {
    const err = Object.assign(new Error('500'), { response: { status: 500 } });
    api.put.mockRejectedValue(err);
    await expect(uplink.pushNote({ _id: 'z', title: 't', content: 'c' })).rejects.toThrow('500');
    expect(api.post).not.toHaveBeenCalled();
  });

  test('pushNoteSafe 吞掉异常（交给离线队列）', async () => {
    api.put.mockRejectedValue(Object.assign(new Error('boom'), { response: { status: 500 } }));
    const res = await uplink.pushNoteSafe({ _id: 'q', title: 't', content: 'c' });
    expect(res.pushed).toBe(false);
  });
});
