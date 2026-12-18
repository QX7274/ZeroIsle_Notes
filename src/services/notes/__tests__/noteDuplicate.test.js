/**
 * 创建笔记副本（NA-HOME-19）：
 * 只复制正文型笔记；保留正文/标签/分类/颜色，默认不公开；标题追加「（副本）」。
 */
import {
  DUPLICATE_TITLE_SUFFIX,
  buildDuplicatePayload,
  buildDuplicateTitle,
  duplicateTextNote,
  resolveDuplicateNoteType,
} from '../noteDuplicate';

describe('noteDuplicate', () => {
  test('标题追加副本后缀，空标题回退未命名笔记', () => {
    expect(buildDuplicateTitle('会议纪要')).toBe(
      `会议纪要${DUPLICATE_TITLE_SUFFIX}`,
    );
    expect(buildDuplicateTitle('   ')).toBe(`未命名笔记${DUPLICATE_TITLE_SUFFIX}`);
  });

  test('文本/卡片复制为 text，Markdown 保留 markdown', () => {
    expect(resolveDuplicateNoteType({ type: 'text' })).toBe('text');
    expect(resolveDuplicateNoteType({ type: undefined })).toBe('text');
    expect(resolveDuplicateNoteType({ note_type: 'card' })).toBe('text');
    expect(resolveDuplicateNoteType({ type: 'markdown' })).toBe('markdown');
  });

  test('PDF/画布/分页等结构型笔记拒绝复制', () => {
    expect(resolveDuplicateNoteType({ type: 'pdf' })).toBeNull();
    expect(resolveDuplicateNoteType({ type: 'canvas' })).toBeNull();
    expect(resolveDuplicateNoteType({ type: 'paged_note' })).toBeNull();
    expect(buildDuplicatePayload({ type: 'pdf', title: '文档' })).toBeNull();
  });

  test('副本保留正文、标签、分类与颜色，且不复制公开状态', () => {
    const payload = buildDuplicatePayload({
      title: '会议纪要',
      type: 'markdown',
      content: '# 结论',
      tags: ['工作', '会议'],
      category_id: 'cat-1',
      color: '#FFE082',
      is_public: true,
    });

    expect(payload).toEqual({
      title: `会议纪要${DUPLICATE_TITLE_SUFFIX}`,
      content: '# 结论',
      noteType: 'markdown',
      tags: ['工作', '会议'],
      categoryId: 'cat-1',
      color: '#FFE082',
    });
    expect(payload).not.toHaveProperty('is_public');
  });

  test('Realm List 形式的标签转为普通数组', () => {
    const payload = buildDuplicatePayload({
      title: '标签笔记',
      tags: new Set(['工作']),
    });
    expect(payload.tags).toEqual(['工作']);
  });

  test('duplicateTextNote 把载荷交给创建服务', async () => {
    const api = {
      createNote: jest.fn(async noteData => ({
        success: true,
        data: { _id: 'copy-1', ...noteData },
      })),
    };

    const created = await duplicateTextNote(
      { title: '甲', type: 'text', content: '正文' },
      { api },
    );

    expect(api.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        title: `甲${DUPLICATE_TITLE_SUFFIX}`,
        content: '正文',
        type: 'text',
        noteType: 'text',
      }),
    );
    expect(created.id).toBe('copy-1');
  });

  test('结构型笔记复制时抛错，不创建空壳', async () => {
    const api = { createNote: jest.fn() };
    await expect(
      duplicateTextNote({ title: '画布', type: 'canvas' }, { api }),
    ).rejects.toThrow('该类型笔记暂不支持复制');
    expect(api.createNote).not.toHaveBeenCalled();
  });
});
