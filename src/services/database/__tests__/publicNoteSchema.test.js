/**
 * 笔记公开字段落库契约（NA-EXT-06）。
 *
 * 编辑器隐私开关写入 is_public；Realm schema 必须声明该字段，
 * 否则 updateNote 的 toRealmNotePayload 会被白名单过滤或写入失败。
 */
import { getRealmConfig } from '../realmConfig';
import { NoteSchema } from '../realmModels';

describe('Note 公开字段 schema 与 v24 迁移契约', () => {
  test('运行时 schema 声明 is_public（默认 false）', () => {
    expect(NoteSchema.properties.is_public).toEqual({
      type: 'bool',
      default: false,
    });
  });

  test('schemaVersion 已提升到 24', () => {
    expect(getRealmConfig().schemaVersion).toBeGreaterThanOrEqual(24);
  });

  test('v23 → v24 迁移只记录日志，不遍历全表写值', () => {
    const config = getRealmConfig();
    const oldRealm = { schemaVersion: 23, objects: jest.fn(() => []) };
    const newRealm = { schemaVersion: 24, objects: jest.fn(() => []) };
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    expect(() => config.migration(oldRealm, newRealm)).not.toThrow();

    const logged = logSpy.mock.calls.map(call => call.join(' ')).join('\n');
    expect(logged).toContain('迁移到版本 24');
    expect(logged).toContain('is_public');
    expect(oldRealm.objects).not.toHaveBeenCalled();
    expect(newRealm.objects).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });
});
