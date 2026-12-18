/**
 * 回归 AUD-F-001：本地 ObjectId 必须派生成服务端 UUID；
 * 服务端 failed/conflict 的项不得被标记为 synced。
 */
jest.mock('../../../utils/noteMetadata', () => ({
  getNoteServerId: jest.fn(),
}));

jest.mock('../../notes/noteUplink', () => ({
  toServerNoteId: jest.fn(localId => `derived-${localId}`),
}));

const { getNoteServerId } = require('../../../utils/noteMetadata');
const { toServerNoteId } = require('../../notes/noteUplink');
const {
  isUuid,
  resolveServerNoteId,
  classifyNoteSyncResult,
  planNoteSyncOutcome,
} = require('../noteSyncReplay');

describe('noteSyncReplay', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getNoteServerId.mockReturnValue(null);
  });

  test('isUuid 只接受 UUID 形状', () => {
    expect(isUuid('11111111-1111-5111-8111-111111111111')).toBe(true);
    expect(isUuid('507f1f77bcf86cd799439011')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  test('优先使用 metadata.server_id', () => {
    getNoteServerId.mockReturnValue('22222222-2222-5222-8222-222222222222');
    expect(resolveServerNoteId('507f1f77bcf86cd799439011', {})).toBe(
      '22222222-2222-5222-8222-222222222222',
    );
    expect(toServerNoteId).not.toHaveBeenCalled();
  });

  test('本地 _id 已是 UUID 时直接使用（服务端拉取下来的笔记）', () => {
    const id = '33333333-3333-5333-8333-333333333333';
    expect(resolveServerNoteId(id, null)).toBe(id);
    expect(toServerNoteId).not.toHaveBeenCalled();
  });

  test('本地 ObjectId 走确定性派生', () => {
    expect(resolveServerNoteId('507f1f77bcf86cd799439011', null)).toBe(
      'derived-507f1f77bcf86cd799439011',
    );
  });

  test('failed 明细 → retry（留在队列）', () => {
    const result = {
      success: true,
      data: {
        failed: 1,
        conflicts: 0,
        details: [{ id: 'server-2', status: 'failed', error: 'bad note' }],
      },
    };
    const outcomes = planNoteSyncOutcome(
      [
        { id: 'op-1', serverId: 'server-1' },
        { id: 'op-2', serverId: 'server-2' },
      ],
      result,
    );

    expect(outcomes).toEqual([
      { id: 'op-1', serverId: 'server-1', action: 'mark_synced', rejection: null },
      {
        id: 'op-2',
        serverId: 'server-2',
        action: 'retry',
        rejection: { status: 'failed', message: 'bad note' },
      },
    ]);
  });

  test('conflict_ignored → mark_conflict（不再自动重试）', () => {
    const result = {
      success: true,
      data: {
        failed: 0,
        conflicts: 1,
        details: [
          { id: 'server-1', status: 'conflict_ignored', conflict: true, reason: 'server_wins' },
        ],
      },
    };
    const [outcome] = planNoteSyncOutcome(
      [{ id: 'op-1', serverId: 'server-1' }],
      result,
    );
    expect(outcome.action).toBe('mark_conflict');
    expect(outcome.rejection.message).toBe('server_wins');
  });

  test('只有 failed 计数、没有明细时整批按失败保留', () => {
    const classification = classifyNoteSyncResult({
      success: true,
      data: { failed: 2, conflicts: 0, details: [] },
    });
    expect(classification.hasUndetailedFailure).toBe(true);

    const outcomes = planNoteSyncOutcome(
      [
        { id: 'op-1', serverId: 'server-1' },
        { id: 'op-2', serverId: 'server-2' },
      ],
      { success: true, data: { failed: 2, details: [] } },
    );
    expect(outcomes.every(item => item.action === 'retry')).toBe(true);
  });

  test('全部被接受时才标记 synced', () => {
    const outcomes = planNoteSyncOutcome(
      [{ id: 'op-1', serverId: 'server-1' }],
      { success: true, data: { failed: 0, conflicts: 0, details: [
        { id: 'server-1', status: 'processed', conflict: false },
      ] } },
    );
    expect(outcomes[0].action).toBe('mark_synced');
  });
});
