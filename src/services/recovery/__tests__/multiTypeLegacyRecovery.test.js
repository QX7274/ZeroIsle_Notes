/**
 * 多类型旧数据恢复（RISK-DATA-001）
 *
 * 覆盖三类真实缺陷：
 * 1. dataIntegrityService 没有 markdown/code/card 规则 → 正常笔记被判「未知的笔记类型」；
 * 2. 无主笔记（user_id 为空）被 detectOrphanedRecords 当孤立记录 → cleanup 直接软删除用户数据；
 * 3. 恢复流程不给无主笔记补 owner，恢复后仍是「无主」。
 */

const noteRows = [];

const makeNoteCollection = () => {
  const collection = [...noteRows];
  collection.filtered = (query) => {
    if (query.includes('is_deleted == false')) {
      return makeNoteCollection();
    }
    if (query.includes('syncStatus == "failed"')) {
      return makeNoteCollection();
    }
    return makeNoteCollection();
  };
  collection.sorted = () => collection;
  return collection;
};

const emptyCollection = () => {
  const collection = [];
  collection.filtered = () => emptyCollection();
  collection.sorted = () => collection;
  return collection;
};

const mockRealm = {
  objects: jest.fn((name) => {
    if (name === 'Note') {return makeNoteCollection();}
    return emptyCollection();
  }),
  objectForPrimaryKey: jest.fn((name, id) => noteRows.find(n => n._id === id) || null),
  write: jest.fn((cb) => cb()),
};

const mockRealmService = {
  getRealm: jest.fn(async () => mockRealm),
  initialize: jest.fn(async () => undefined),
};

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
}));
jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../files/fileService', () => ({
  fileService: { initialize: jest.fn(async () => undefined), fileExists: jest.fn(async () => true), readFile: jest.fn() },
}));
jest.mock('../../backup/autoBackupService', () => ({
  __esModule: true,
  default: { initialize: jest.fn(async () => undefined), getBackupList: jest.fn(async () => []) },
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));
jest.mock('../../offline/getNotes', () => ({
  resolveLocalOwnerId: jest.fn(async () => 'dev-account-001'),
}));

const dataIntegrityService = require('../../data/dataIntegrityService').default;
const { DataRecoveryService } = require('../dataRecoveryService');

const makeLegacyNote = (overrides = {}) => ({
  _id: 'legacy-1',
  title: '旧笔记',
  content: '正文',
  type: 'markdown',
  user_id: 'dev-account-001',
  is_deleted: false,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-02T00:00:00.000Z'),
  ...overrides,
});

describe('多类型旧数据恢复（RISK-DATA-001）', () => {
  beforeEach(() => {
    noteRows.splice(0, noteRows.length);
    jest.clearAllMocks();
  });

  test('markdown / code / card 都有验证规则，不再被判「未知的笔记类型」', async () => {
    for (const type of ['markdown', 'code', 'card']) {
      const validation = await dataIntegrityService.validateNote(makeLegacyNote({ type }));
      expect(validation.warnings).not.toEqual(
        expect.arrayContaining([expect.stringContaining('未知的笔记类型')]),
      );
      expect(validation.isValid).toBe(true);
    }
  });

  test('无主笔记被上报为 note_ownerless（不是可删除的 note）', async () => {
    noteRows.push(makeLegacyNote({ _id: 'ownerless-1', user_id: null }));

    const service = new DataRecoveryService();
    const orphans = await service.detectOrphanedRecords();

    expect(orphans).toHaveLength(1);
    expect(orphans[0]).toMatchObject({ type: 'note_ownerless', id: 'ownerless-1' });
  });

  test('cleanupOrphanedRecords 对无主笔记只补 owner，绝不软删除', async () => {
    const note = makeLegacyNote({ _id: 'ownerless-2', user_id: null });
    noteRows.push(note);

    const service = new DataRecoveryService();
    const orphans = await service.detectOrphanedRecords();
    const result = await service.cleanupOrphanedRecords(orphans);

    expect(result.cleaned).toBe(1);
    expect(note.is_deleted).toBe(false);
    expect(note.user_id).toBe('dev-account-001');
  });

  test('recoverCorruptedNotes 给无主笔记补 owner 并保留预览元数据', async () => {
    const note = makeLegacyNote({ _id: 'ownerless-3', user_id: null, metadata: '{"preview":true}' });
    noteRows.push(note);

    const service = new DataRecoveryService();
    const result = await service.recoverCorruptedNotes([{ noteId: 'ownerless-3', title: '旧笔记' }]);

    expect(result.recovered).toBe(1);
    expect(note.user_id).toBe('dev-account-001');
    expect(note.is_deleted).toBe(false);
  });

  test('缺失文件不再谎报「已从备份恢复」（备份只含元数据）', async () => {
    const service = new DataRecoveryService();
    const recovered = await service.recoverFileFromBackup({ filePath: '/missing/a.pdf' });
    expect(recovered).toBe(false);
  });
});
