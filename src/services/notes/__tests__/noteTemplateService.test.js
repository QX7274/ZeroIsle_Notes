/**
 * 笔记模板创建服务：模板笔记必须走统一 notesApi 写路径，
 * 带 owner/离线队列/上行语义，而不是 HomeScreen 直接写 Realm。
 */
const {
  applyTemplateVariables,
  createNoteFromTemplate,
} = require('../noteTemplateService');

describe('笔记模板创建服务', () => {
  const now = new Date('2026-12-07T08:00:00Z');

  test('替换模板日期变量，空内容安全返回空串', () => {
    expect(applyTemplateVariables('日记 {{date}}', now)).toBe(
      `日记 ${now.toLocaleDateString()}`,
    );
    expect(applyTemplateVariables(null, now)).toBe('');
    expect(applyTemplateVariables('无变量', now)).toBe('无变量');
  });

  test('通过统一 notesApi.createNote 创建 markdown 笔记', async () => {
    const api = { createNote: jest.fn(async () => ({ success: true, data: { _id: 'note-1' } })) };
    const result = await createNoteFromTemplate(
      { id: 'meeting', title: '  周会  ', content: '# 会议 {{date}}' },
      { api, now },
    );

    expect(api.createNote).toHaveBeenCalledWith({
      title: '周会',
      content: `# 会议 ${now.toLocaleDateString()}`,
      type: 'markdown',
      noteType: 'markdown',
      tags: [],
    });
    expect(result).toMatchObject({
      id: 'note-1',
      title: '周会',
      content: `# 会议 ${now.toLocaleDateString()}`,
    });
    // 返回创建结果本身，供首页立即加入 Redux 列表
    expect(result.note).toEqual({ _id: 'note-1' });
  });

  test('兼容 createNote 的扁平响应与 data.id 响应形状', async () => {
    await expect(
      createNoteFromTemplate(
        { title: 'A', content: '' },
        { api: { createNote: jest.fn(async () => ({ id: 'flat-id' })) }, now },
      ),
    ).resolves.toMatchObject({ id: 'flat-id' });

    await expect(
      createNoteFromTemplate(
        { title: 'B', content: '' },
        { api: { createNote: jest.fn(async () => ({ data: { id: 'data-id' } })) }, now },
      ),
    ).resolves.toMatchObject({ id: 'data-id' });
  });

  test('模板缺标题或服务未返回 ID 时显式失败', async () => {
    await expect(
      createNoteFromTemplate({ title: '   ', content: '' }, { api: { createNote: jest.fn() }, now }),
    ).rejects.toThrow('模板标题不能为空');

    await expect(
      createNoteFromTemplate(
        { title: '有效标题', content: '' },
        { api: { createNote: jest.fn(async () => ({ success: true, data: {} })) }, now },
      ),
    ).rejects.toThrow('服务未返回笔记 ID');
  });

  test('createNote 失败时把错误交给调用方，不伪造成功', async () => {
    const api = { createNote: jest.fn(async () => { throw new Error('离线队列写入失败'); }) };
    await expect(
      createNoteFromTemplate({ title: '失败模板', content: '' }, { api, now }),
    ).rejects.toThrow('离线队列写入失败');
  });
});
