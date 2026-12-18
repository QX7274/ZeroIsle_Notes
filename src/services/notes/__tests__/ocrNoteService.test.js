jest.mock('../../api/notesApi', () => ({
  __esModule: true,
  default: { createNote: jest.fn() },
}));

const {
  buildOcrNoteDraft,
  createNoteFromRecognition,
} = require('../ocrNoteService');

describe('ocrNoteService（NA-FILE-07）', () => {
  test('识别结果生成 Markdown 草稿，带来源页与正文', () => {
    const draft = buildOcrNoteDraft({
      pdfTitle: '论文.pdf',
      page: 3,
      text: '识别出的手写内容',
    });

    expect(draft.title).toBe('来自 论文.pdf 的笔记');
    expect(draft.content).toBe('> 来源: 论文.pdf (第 3 页)\n\n识别出的手写内容');
    expect(draft.type).toBe('markdown');
    expect(draft.noteType).toBe('markdown');
    expect(draft.tags).toEqual([]);
  });

  test('通过 notesApi.createNote 落库并返回真实笔记 ID', async () => {
    const api = {
      createNote: jest.fn().mockResolvedValue({
        success: true,
        data: { _id: 'note-ocr-1', title: '来自 PDF 的笔记' },
      }),
    };

    const created = await createNoteFromRecognition(
      { pdfTitle: 'PDF', page: 1, text: 'abc' },
      { api },
    );

    expect(api.createNote).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'markdown', content: expect.stringContaining('abc') }),
    );
    expect(created.id).toBe('note-ocr-1');
    expect(created.note._id).toBe('note-ocr-1');
  });

  test('服务未返回 ID 时抛错，避免跳转到不存在的 NoteEditor', async () => {
    const api = { createNote: jest.fn().mockResolvedValue({ success: true, data: {} }) };

    await expect(
      createNoteFromRecognition({ pdfTitle: 'PDF', page: 1, text: 'abc' }, { api }),
    ).rejects.toThrow('服务未返回笔记 ID');
  });
});
