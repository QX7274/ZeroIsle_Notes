/**
 * 创建分享前的上行保障（NA-SHARE-04）。
 */
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

jest.mock('../noteUplink', () => ({
  pushNoteSafe: jest.fn(),
}));

const realmService = require('../../database/realmService').default;
const { pushNoteSafe } = require('../noteUplink');
const { ensureNoteUploadedForShare } = require('../sharePreparation');

const SERVER_ID = 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';

const createRealm = note => ({
  objectForPrimaryKey: jest.fn(() => note),
});

const syncedNote = () => ({
  _id: 'note-1',
  is_synced: true,
  metadata: JSON.stringify({ server_id: SERVER_ID }),
});

describe('ensureNoteUploadedForShare', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('Realm 不可用时不伪装成功', async () => {
    realmService.getRealm.mockRejectedValue(new Error('realm closed'));

    await expect(ensureNoteUploadedForShare('note-1')).resolves.toEqual({
      ok: false,
      reason: 'realm_unavailable',
    });
    expect(pushNoteSafe).not.toHaveBeenCalled();
  });

  test('本地找不到笔记时返回 not_found', async () => {
    realmService.getRealm.mockResolvedValue(createRealm(null));

    await expect(ensureNoteUploadedForShare('note-1')).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  test('已同步且有 server_id 时不再上行（避免刷新服务端 updated_at）', async () => {
    realmService.getRealm.mockResolvedValue(createRealm(syncedNote()));

    const result = await ensureNoteUploadedForShare('note-1');

    expect(result).toEqual({
      ok: true,
      serverId: SERVER_ID,
      alreadySynced: true,
    });
    expect(pushNoteSafe).not.toHaveBeenCalled();
  });

  test('未同步时先上行，成功后返回 serverId', async () => {
    const note = { _id: 'note-1', is_synced: false, metadata: '{}' };
    realmService.getRealm.mockResolvedValue(createRealm(note));
    pushNoteSafe.mockResolvedValue({ pushed: true, serverId: SERVER_ID });

    const result = await ensureNoteUploadedForShare('note-1');

    expect(pushNoteSafe).toHaveBeenCalledWith(note, expect.any(Object));
    expect(result).toEqual({ ok: true, serverId: SERVER_ID });
  });

  test('已同步但缺 server_id 仍需上行', async () => {
    const note = { _id: 'note-1', is_synced: true, metadata: '{}' };
    realmService.getRealm.mockResolvedValue(createRealm(note));
    pushNoteSafe.mockResolvedValue({ pushed: true, serverId: SERVER_ID });

    await ensureNoteUploadedForShare('note-1');

    expect(pushNoteSafe).toHaveBeenCalledTimes(1);
  });

  test('离线时把离线原因透传给 UI', async () => {
    realmService.getRealm.mockResolvedValue(
      createRealm({ _id: 'note-1', is_synced: false, metadata: '{}' }),
    );
    pushNoteSafe.mockResolvedValue({ pushed: false, reason: 'offline' });

    await expect(ensureNoteUploadedForShare('note-1')).resolves.toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  test('上行失败且未给原因时归类为 push_failed', async () => {
    realmService.getRealm.mockResolvedValue(
      createRealm({ _id: 'note-1', is_synced: false, metadata: '{}' }),
    );
    pushNoteSafe.mockResolvedValue({ pushed: false });

    await expect(ensureNoteUploadedForShare('note-1')).resolves.toEqual({
      ok: false,
      reason: 'push_failed',
    });
  });
});
