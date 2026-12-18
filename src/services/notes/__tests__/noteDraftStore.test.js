/**
 * 编辑器本地草稿持久化（NA-EDIT-24）。
 */

const mockStorage = new Map();

jest.mock('../../../utils/realmStorage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async key => (mockStorage.has(key) ? mockStorage.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async key => {
      mockStorage.delete(key);
    }),
  },
}));

const realmStorage = require('../../../utils/realmStorage').default;
const {
  DRAFT_KEY_PREFIX,
  getDraftKey,
  normalizeDraft,
  isDraftDifferent,
  saveDraft,
  loadDraft,
  clearDraft,
} = require('../noteDraftStore');

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
});

describe('noteDraftStore', () => {
  test('按笔记 id 生成固定键名', () => {
    expect(getDraftKey('n1')).toBe(`${DRAFT_KEY_PREFIX}n1`);
    expect(DRAFT_KEY_PREFIX).toBe('note_editor_draft_');
  });

  test('标题与正文都为空时不落盘', async () => {
    await expect(saveDraft('n1', {title: '', content: ''})).resolves.toBeNull();
    expect(realmStorage.setItem).not.toHaveBeenCalled();
  });

  test('保存后可读回，且带版本与时间戳', async () => {
    const saved = await saveDraft('n1', {title: '草稿标题', content: '未保存正文'});

    expect(saved).toEqual(
      expect.objectContaining({
        noteId: 'n1',
        title: '草稿标题',
        content: '未保存正文',
        version: 1,
      }),
    );
    expect(saved.savedAt).toBeTruthy();

    const loaded = await loadDraft('n1');
    expect(loaded.title).toBe('草稿标题');
    expect(loaded.content).toBe('未保存正文');
  });

  test('清除后读回为空', async () => {
    await saveDraft('n1', {title: 'T', content: 'C'});
    await clearDraft('n1');

    await expect(loadDraft('n1')).resolves.toBeNull();
  });

  test('损坏的 JSON 不阻塞打开，并自动清除', async () => {
    mockStorage.set(getDraftKey('n1'), '{not-json');

    await expect(loadDraft('n1')).resolves.toBeNull();
    expect(realmStorage.removeItem).toHaveBeenCalledWith(getDraftKey('n1'));
  });

  test('内容与当前笔记一致时判定无需恢复', () => {
    const draft = normalizeDraft({title: 'A', content: 'B'}, 'n1');

    expect(isDraftDifferent(draft, {title: 'A', content: 'B'})).toBe(false);
    expect(isDraftDifferent(draft, {title: 'A', content: 'B2'})).toBe(true);
    expect(isDraftDifferent(null, {title: 'A', content: 'B'})).toBe(false);
  });

  test('缺少 noteId 不写入', async () => {
    await expect(saveDraft('', {title: 'T', content: 'C'})).resolves.toBeNull();
    expect(realmStorage.setItem).not.toHaveBeenCalled();
  });
});
