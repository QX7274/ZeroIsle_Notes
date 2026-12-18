/**
 * 空白文本笔记创建（NA-HOME-02）。
 *
 * 行为契约：
 * - 走 notesApi.createNote，type/noteType 均为 text，确保首页分流到 NoteEditor；
 * - 标题为空时回退默认标题；
 * - 服务未返回 id 时必须抛错，不能导航到一个不存在的笔记。
 */
import { createBlankTextNote, DEFAULT_TEXT_NOTE_TITLE } from '../textNoteService';

const createApi = result => ({ createNote: jest.fn(async () => result) });

describe('createBlankTextNote', () => {
  test('创建空白文本笔记并返回可导航的 id', async () => {
    const api = createApi({
      success: true,
      data: { _id: 'note-text-1', title: '未命名笔记', type: 'text' },
    });

    const created = await createBlankTextNote({}, { api });

    expect(api.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        title: DEFAULT_TEXT_NOTE_TITLE,
        content: '',
        type: 'text',
        noteType: 'text',
        tags: [],
      }),
    );
    expect(created).toMatchObject({ id: 'note-text-1', title: '未命名笔记' });
    expect(created.note).toMatchObject({ type: 'text' });
  });

  test('标题为空白时使用默认标题', async () => {
    const api = createApi({ data: { id: 'note-text-2' } });

    const created = await createBlankTextNote({ title: '   ' }, { api });

    expect(created.title).toBe(DEFAULT_TEXT_NOTE_TITLE);
    expect(created.id).toBe('note-text-2');
  });

  test('复制场景转发 Markdown 类型、标签、分类与颜色', async () => {
    const api = createApi({ data: { id: 'note-md-copy' } });

    await createBlankTextNote(
      {
        title: '会议纪要（副本）',
        content: '# 会议纪要',
        noteType: 'markdown',
        tags: ['工作', '会议'],
        categoryId: 'cat-1',
        color: '#FFE082',
      },
      { api },
    );

    expect(api.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '会议纪要（副本）',
        content: '# 会议纪要',
        type: 'markdown',
        noteType: 'markdown',
        tags: ['工作', '会议'],
        category_id: 'cat-1',
        color: '#FFE082',
      }),
    );
  });

  test('未提供分类/颜色时不写入对应字段', async () => {
    const api = createApi({ data: { id: 'note-text-3' } });

    await createBlankTextNote({ title: '纯文本' }, { api });

    const payload = api.createNote.mock.calls[0][0];
    expect(payload).not.toHaveProperty('category_id');
    expect(payload).not.toHaveProperty('color');
    expect(payload.type).toBe('text');
  });

  test('服务未返回笔记 id 时抛错，阻止导航到不存在的笔记', async () => {
    const api = createApi({ success: true, data: { title: '坏数据' } });

    await expect(createBlankTextNote({}, { api })).rejects.toThrow(
      '创建文本笔记失败：服务未返回笔记 ID',
    );
  });
});
