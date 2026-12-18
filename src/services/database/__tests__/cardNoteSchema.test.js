/**
 * 卡片笔记字段落库契约（NA-CARD-03/07）。
 *
 * CardNoteScreen 一直写 cardStyle/cardData/word_count/audioFiles，
 * 但运行时 Realm schema 未声明，录音与卡片样式实际没有落库。
 * 这里锁定 v23 的可选字段与「迁移不遍历全表」契约。
 */
import { getRealmConfig } from '../realmConfig';
import { NoteSchema } from '../realmModels';

describe('Note 卡片/录音字段 schema 与 v23 迁移契约', () => {
  test('运行时 schema 声明卡片样式、卡片数据、字数和录音元数据', () => {
    expect(NoteSchema.properties.cardStyle).toBe('string?');
    expect(NoteSchema.properties.cardData).toBe('string?');
    expect(NoteSchema.properties.word_count).toBe('int?');
    expect(NoteSchema.properties.audioFiles).toBe('string?');
  });

  test('schemaVersion 已提升到 23', () => {
    expect(getRealmConfig().schemaVersion).toBeGreaterThanOrEqual(23);
  });

  test('v22 → v23 迁移只记录日志，不遍历全表写值', () => {
    const config = getRealmConfig();
    const oldRealm = { schemaVersion: 22, objects: jest.fn(() => []) };
    const newRealm = { schemaVersion: 23, objects: jest.fn(() => []) };
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    expect(() => config.migration(oldRealm, newRealm)).not.toThrow();

    const logged = logSpy.mock.calls.map(call => call.join(' ')).join('\n');
    expect(logged).toContain('迁移到版本 23');
    expect(logged).toContain('audioFiles');
    expect(oldRealm.objects).not.toHaveBeenCalled();
    expect(newRealm.objects).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });
});
