const {
  buildPagedNoteRecord,
  buildPagedNoteStoragePayload,
  MAX_PAGED_NOTE_PAGES,
  resolvePagedNotePageState,
  resolveExportedUiPage,
} = require('../pagedNoteHelpers');
const { generateNoteDataHash } = require('../../../services/data/noteDataHash');

describe('pagedNoteHelpers', () => {
  test('buildPagedNoteRecord uses Date objects for Realm timestamps', () => {
    const record = buildPagedNoteRecord({
      noteId: 'note-1',
      title: '分页笔记',
      noteStyle: 'grid',
      currentPage: 3,
      totalPages: 7,
      scale: 1.5,
    });

    expect(record._id).toBe('note-1');
    expect(record.title).toBe('分页笔记');
    // NA-PAGED-04：Realm 记录统一写 pageStyle，不再写 noteStyle。
    expect(record.pageStyle).toBe('grid');
    expect(record.noteStyle).toBeUndefined();
    expect(record.currentPage).toBe(3);
    expect(record.totalPages).toBe(7);
    expect(record.scale).toBe(1.5);
    expect(record.created_at).toBeInstanceOf(Date);
    expect(record.updated_at).toBeInstanceOf(Date);
    expect(record.pages).toBe(JSON.stringify([{ content: '', pageNumber: 0, strokes: [] }]));
    expect(record.dataHash).toBe(generateNoteDataHash(record));
  });

  test('buildPagedNoteRecord 不再写入 current_user 哨兵；传入 userId 时写入该值', () => {
    const withoutOwner = buildPagedNoteRecord({
      noteId: 'note-3',
      title: '无 owner',
    });

    expect(withoutOwner.user_id).not.toBe('current_user');
    expect(withoutOwner.user_id === undefined || withoutOwner.user_id === null).toBe(true);

    const emptyOwner = buildPagedNoteRecord({
      noteId: 'note-4',
      title: '空 owner',
      userId: '',
    });

    expect(emptyOwner.user_id === undefined || emptyOwner.user_id === null).toBe(true);

    const withOwner = buildPagedNoteRecord({
      noteId: 'note-5',
      title: '有 owner',
      userId: 'dev-account-001',
    });

    expect(withOwner.user_id).toBe('dev-account-001');
    expect(withOwner.dataHash).toBe(generateNoteDataHash(withOwner));
  });

  test('buildPagedNoteStoragePayload keeps update timestamps as Date objects', () => {
    const updatedAt = new Date('2026-07-10T12:00:00.000Z');
    const payload = buildPagedNoteStoragePayload({
      noteId: 'note-2',
      title: '同步笔记',
      noteStyle: 'cornell',
      pages: [{ content: 'hello' }],
      currentPage: 2,
      totalPages: 5,
      scale: 0.9,
      updatedAt,
    });

    expect(payload._id).toBe('note-2');
    expect(payload.pageStyle).toBe('cornell');
    expect(payload.pages).toBe(JSON.stringify([{ content: 'hello' }]));
    expect(payload.updated_at).toBe(updatedAt);
  });

  test('resolvePagedNotePageState 把原生 0 基索引归一为 1 基（NA-PAGED-08）', () => {
    expect(resolvePagedNotePageState(5, 0)).toEqual({
      total: 5,
      index: 0,
      uiPage: 1,
      capped: false,
    });
    expect(resolvePagedNotePageState(5, 4)).toEqual({
      total: 5,
      index: 4,
      uiPage: 5,
      capped: false,
    });
    // 越界索引收敛到首/尾页，不再出现 0 页或超出总页数
    expect(resolvePagedNotePageState(5, -2).uiPage).toBe(1);
    expect(resolvePagedNotePageState(5, 99).uiPage).toBe(5);
  });

  test('resolvePagedNotePageState 对异常页数保守回退，超上限时保留可见上限（NA-PAGED-05）', () => {
    expect(resolvePagedNotePageState(undefined, 0).total).toBe(1);
    expect(resolvePagedNotePageState(0, 0).total).toBe(1);
    expect(resolvePagedNotePageState(-3, 0).total).toBe(1);

    const capped = resolvePagedNotePageState(MAX_PAGED_NOTE_PAGES + 50, 0);
    expect(capped.total).toBe(MAX_PAGED_NOTE_PAGES);
    expect(capped.total).not.toBe(1);
    expect(capped.capped).toBe(true);
  });

  test('resolveExportedUiPage 把导出的 0 基索引转为 1 基并收敛越界（NA-PAGED-06）', () => {
    expect(resolveExportedUiPage(0, 3)).toBe(1);
    expect(resolveExportedUiPage(1, 3)).toBe(2);
    expect(resolveExportedUiPage(2, 3)).toBe(3);
    // 第 3 页保存后 reopen 不再落到第 2 页（旧实现直接写 noteData.currentPage）
    expect(resolveExportedUiPage(2, 3, 1)).toBe(3);
    // 越界与非法值收敛
    expect(resolveExportedUiPage(-5, 3)).toBe(1);
    expect(resolveExportedUiPage(99, 3)).toBe(3);
    expect(resolveExportedUiPage(undefined, 3, 2)).toBe(2);
    expect(resolveExportedUiPage(null, 3, 2)).toBe(1); // Number(null) === 0 → 第 1 页
    expect(resolveExportedUiPage(1, undefined, 4)).toBe(2);
  });
});
