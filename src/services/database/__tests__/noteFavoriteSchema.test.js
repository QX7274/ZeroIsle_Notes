/**
 * Note.is_favorite 是 notePull / noteUplink / models/Note 已使用的字段。
 * 运行时 Realm schema 若缺失，带收藏状态的下行笔记会写入失败；
 * 这里锁定 schema 声明与 v22 迁移契约。
 */
import { getRealmConfig } from '../realmConfig';
import { NoteSchema } from '../realmModels';

describe('Note.is_favorite schema 与 v22 迁移契约', () => {
  test('运行时 schema 声明收藏字段，默认未收藏', () => {
    expect(NoteSchema.properties.is_favorite).toEqual({
      type: 'bool',
      default: false,
    });
  });

  test('schemaVersion 已提升到 22', () => {
    expect(getRealmConfig().schemaVersion).toBeGreaterThanOrEqual(22);
  });

  test('v21 → v22 迁移只记录日志，不遍历全表写值', () => {
    const config = getRealmConfig();
    const oldRealm = { schemaVersion: 21, objects: jest.fn(() => []) };
    const newRealm = { schemaVersion: 22, objects: jest.fn(() => []) };
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    expect(() => config.migration(oldRealm, newRealm)).not.toThrow();

    const logged = logSpy.mock.calls.map(call => call.join(' ')).join('\n');
    expect(logged).toContain('迁移到版本 22');
    expect(logged).toContain('is_favorite');
    expect(oldRealm.objects).not.toHaveBeenCalled();
    expect(newRealm.objects).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });
});
