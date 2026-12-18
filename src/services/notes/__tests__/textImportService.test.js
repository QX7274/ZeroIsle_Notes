/**
 * Markdown/TXT 导入解析契约：
 * 文件正文进 content，创建走 notesApi.createNote，失败/超限由调用方回退文件笔记。
 */
const {
  decodeTextContent,
  deriveImportedTitle,
  isTextImportFile,
  readTextImportFile,
  createNoteFromTextFile,
  importTextFiles,
} = require('../textImportService');

const makeFs = (raw, size) => ({
  stat: jest.fn(async () => ({ size: size === undefined ? raw.length : size })),
  readFile: jest.fn(async () => raw),
});

describe('textImportService', () => {
  test('识别 Markdown/TXT 扩展名', () => {
    expect(isTextImportFile('a.md')).toBe(true);
    expect(isTextImportFile('a.markdown')).toBe(true);
    expect(isTextImportFile('a.txt')).toBe(true);
    expect(isTextImportFile('a.pdf')).toBe(false);
    expect(isTextImportFile('')).toBe(false);
  });

  test('标题取文件名并去掉扩展名', () => {
    expect(deriveImportedTitle('/tmp/会议纪要.md')).toBe('会议纪要');
    expect(deriveImportedTitle('C:\\docs\\周报.txt')).toBe('周报');
    expect(deriveImportedTitle('  .md')).toBe('导入的笔记');
  });

  test('读取后去掉 BOM 并统一换行', () => {
    expect(decodeTextContent('\uFEFF# 标题\r\n正文\r结尾')).toBe(
      '# 标题\n正文\n结尾',
    );
  });

  test('读取文件正文', async () => {
    const fs = makeFs('\uFEFF# 标题\n正文');
    const content = await readTextImportFile('file:///a.md', { fs });
    expect(content).toBe('# 标题\n正文');
    expect(fs.readFile).toHaveBeenCalledWith('file:///a.md', 'utf8');
  });

  test('超过大小上限不读取正文', async () => {
    const fs = makeFs('x', 3 * 1024 * 1024);
    await expect(
      readTextImportFile('file:///big.txt', {
        fs,
        maxBytes: 2 * 1024 * 1024,
      }),
    ).rejects.toThrow(/2MB/);
    expect(fs.readFile).not.toHaveBeenCalled();
  });

  test('创建文本笔记走 notesApi.createNote，并保留导入来源元数据', async () => {
    const fs = makeFs('# 标题\n正文');
    const api = {
      createNote: jest.fn(async () => ({ success: true, data: { _id: 'n1' } })),
    };

    const created = await createNoteFromTextFile(
      {
        name: '会议纪要.md',
        uri: 'file:///会议纪要.md',
        size: 12,
      },
      { fs, api },
    );

    expect(created).toEqual({
      id: 'n1',
      title: '会议纪要',
      content: '# 标题\n正文',
      note: { _id: 'n1' },
    });
    expect(api.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '会议纪要',
        content: '# 标题\n正文',
        type: 'markdown',
        noteType: 'markdown',
        tags: [],
        metadata: { importedFrom: '会议纪要.md', fileSize: 12 },
      }),
    );
  });

  test('服务未返回 id 时抛错，调用方据此回退', async () => {
    const fs = makeFs('正文');
    const api = { createNote: jest.fn(async () => ({ success: true })) };
    await expect(
      createNoteFromTextFile(
        { name: 'a.txt', uri: 'file:///a.txt' },
        { fs, api },
      ),
    ).rejects.toThrow(/未返回笔记 ID/);
  });

  test('非文本文件直接拒绝', async () => {
    await expect(
      createNoteFromTextFile(
        { name: 'a.pdf', uri: 'file:///a.pdf' },
        { fs: makeFs(''), api: { createNote: jest.fn() } },
      ),
    ).rejects.toThrow(/仅支持/);
  });

  test('批量导入逐条继续，单个失败不阻断其余文件', async () => {
    const files = [
      { name: 'a.md', uri: 'file:///a.md' },
      { name: 'b.txt', uri: 'file:///b.txt' },
      { name: 'c.markdown', uri: 'file:///c.md' },
    ];
    const create = jest
      .fn()
      .mockResolvedValueOnce({ id: 'n1', title: 'A', note: { _id: 'n1' } })
      .mockRejectedValueOnce(new Error('文件不可读'))
      .mockResolvedValueOnce({ id: 'n3', title: 'C', note: { _id: 'n3' } });
    const onProgress = jest.fn();

    const result = await importTextFiles(files, { create, onProgress });

    expect(result.total).toBe(3);
    expect(result.created.map(item => item.id)).toEqual(['n1', 'n3']);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toEqual(
      expect.objectContaining({ name: 'b.txt' }),
    );
    expect(create).toHaveBeenCalledTimes(3);
    expect(onProgress).toHaveBeenLastCalledWith({
      index: 3,
      total: 3,
      created: 2,
      failed: 1,
    });
  });

  test('create 返回空结果按失败计入，不冒充成功', async () => {
    const create = jest.fn(async () => ({ id: 'n1' }));
    const result = await importTextFiles(
      [{ name: 'a.md', uri: 'file:///a.md' }],
      { create },
    );
    expect(result.created).toEqual([]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].error.message).toMatch(/未返回笔记/);
  });
});
