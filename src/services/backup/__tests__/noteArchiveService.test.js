import {
  ARCHIVE_FORMAT,
  ARCHIVE_JSON_NAME,
  buildArchiveDocument,
  deriveMarkdownTitle,
  exportLibraryArchive,
  importLibraryDocument,
  importZipArchive,
  parseArchiveDocument,
  toArchiveNote,
} from '../noteArchiveService';

const makeRealm = notes => ({
  objects: name => {
    if (name !== 'Note') {
      return [];
    }
    return {
      filtered: () => notes,
    };
  },
});

const makeFs = () => {
  const files = new Map();
  return {
    files,
    DocumentDirectoryPath: '/app/docs',
    mkdir: jest.fn(async () => {}),
    writeFile: jest.fn(async (path, data) => {
      files.set(path, data);
    }),
    readFile: jest.fn(async path => files.get(path) || ''),
    stat: jest.fn(async path => ({ size: String(files.get(path) || '').length })),
  };
};

const sampleNotes = [
  {
    _id: 'n1',
    title: '周报 2026-12-28',
    content: '# 周报\n内容',
    type: 'markdown',
    noteType: 'markdown',
    tags: ['工作', '周报'],
    is_favorite: true,
    created_at: new Date('2026-12-01T00:00:00Z'),
    updated_at: new Date('2026-12-28T00:00:00Z'),
    attachments: [],
  },
  {
    _id: 'n2',
    title: '别人的笔记',
    content: 'x',
    user_id: 'user-b',
    tags: [],
    attachments: [],
  },
];

describe('noteArchiveService 归档格式', () => {
  test('toArchiveNote 保留关键字段并转 ISO 日期', () => {
    const entry = toArchiveNote({ ...sampleNotes[0], pages: '[{"text":"页"}]' });
    expect(entry).toMatchObject({
      id: 'n1',
      title: '周报 2026-12-28',
      content: '# 周报\n内容',
      type: 'markdown',
      noteType: 'markdown',
      tags: ['工作', '周报'],
      is_favorite: true,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-28T00:00:00.000Z',
      pages: '[{"text":"页"}]',
    });
  });

  test('build/parse 归档校验格式与版本', () => {
    const doc = buildArchiveDocument([toArchiveNote(sampleNotes[0])], {
      exportedAt: new Date('2026-12-28T12:00:00Z'),
    });
    expect(doc.format).toBe(ARCHIVE_FORMAT);
    expect(doc.noteCount).toBe(1);
    const parsed = parseArchiveDocument(JSON.stringify(doc));
    expect(parsed.notes).toHaveLength(1);
    expect(parsed.notes[0].title).toBe('周报 2026-12-28');

    expect(() => parseArchiveDocument('not json')).toThrow('不是有效的 JSON');
    expect(() => parseArchiveDocument({ format: 'other' })).toThrow('不支持的归档格式');
    expect(() => parseArchiveDocument({ format: ARCHIVE_FORMAT, version: 99, notes: [] }))
      .toThrow('升级应用');
    expect(() => parseArchiveDocument({ format: ARCHIVE_FORMAT, version: 1, notes: 'x' }))
      .toThrow('缺少 notes 列表');
  });

  test('deriveMarkdownTitle 支持 frontmatter、Notion hash 清理与 H1 回退', () => {
    expect(deriveMarkdownTitle('a.md', '---\ntitle: 我的页面\n---\n# x')).toBe('我的页面');
    expect(deriveMarkdownTitle('Notion 页面 0123456789abcdef0123456789abcdef.md', '# x')).toBe('Notion 页面');
    expect(deriveMarkdownTitle('folder/', '# 一级标题\n正文')).toBe('一级标题');
    expect(deriveMarkdownTitle('', '正文')).toBe('导入的笔记');
  });
});

describe('noteArchiveService 导出与导入', () => {
  test('导出 JSON 归档只包含当前账号笔记并写入文件', async () => {
    const fs = makeFs();
    const result = await exportLibraryArchive({
      realm: makeRealm(sampleNotes),
      currentUserId: 'user-a',
      fs,
      directory: '/export',
      fileName: 'archive.json',
      now: new Date('2026-12-28T12:00:00Z'),
    });
    expect(result.notesCount).toBe(1);
    expect(result.path).toBe('/export/archive.json');
    const saved = JSON.parse(fs.files.get('/export/archive.json'));
    expect(saved.notes.map(note => note.id)).toEqual(['n1']);
  });

  test('导出 ZIP 归档包含 archive.json 与 markdown 文件', async () => {
    const fs = makeFs();
    const zipFiles = new Map();
    const zipImpl = class {
      constructor() {
        this.files = {};
      }
      file(name, content) {
        zipFiles.set(name, content);
        this.files[name] = content;
      }
      async generateAsync() {
        return 'BASE64ZIP';
      }
    };
    const result = await exportLibraryArchive({
      format: 'zip',
      realm: makeRealm(sampleNotes),
      currentUserId: 'user-a',
      fs,
      zipImpl,
      directory: '/export',
      fileName: 'archive.zip',
    });
    expect(result.format).toBe('zip');
    expect(result.path).toBe('/export/archive.zip');
    expect(zipFiles.has(ARCHIVE_JSON_NAME)).toBe(true);
    expect(zipFiles.has('markdown/周报 2026-12-28.md')).toBe(true);
    expect(fs.files.get('/export/archive.zip')).toBe('BASE64ZIP');
  });

  test('导入 JSON 归档逐条创建笔记，单条失败不阻断其余笔记', async () => {
    const api = {
      createNote: jest.fn()
        .mockResolvedValueOnce({ data: { _id: 'new-1' } })
        .mockRejectedValueOnce(new Error('写入失败'))
        .mockResolvedValueOnce({ data: { _id: 'new-3' } }),
    };
    const doc = buildArchiveDocument([
      toArchiveNote(sampleNotes[0]),
      toArchiveNote({ ...sampleNotes[0], _id: 'bad', title: '坏笔记' }),
      toArchiveNote({ ...sampleNotes[0], _id: 'n3', title: '第三篇' }),
    ]);
    const result = await importLibraryDocument(JSON.stringify(doc), {
      api,
      fs: makeFs(),
      directory: '/att',
    });
    expect(result).toMatchObject({
      format: ARCHIVE_FORMAT,
      total: 3,
      imported: 2,
      failed: 1,
      failures: [{ index: 1, title: '坏笔记', error: '写入失败' }],
    });
    expect(api.createNote.mock.calls[0][0]).toMatchObject({
      title: '周报 2026-12-28',
      content: '# 周报\n内容',
      type: 'markdown',
      noteType: 'markdown',
      tags: ['工作', '周报'],
      is_favorite: true,
    });
  });

  test('导入带内嵌附件的归档时写出本地文件并记录附件', async () => {
    const fs = makeFs();
    const api = {
      createNote: jest.fn().mockResolvedValue({ data: { _id: 'att-note' } }),
    };
    const doc = {
      format: ARCHIVE_FORMAT,
      version: 1,
      notes: [
        {
          title: '附件笔记',
          content: '正文',
          attachments: [
            { name: '图片.png', type: 'image/png', url: 'https://cdn/x.png', dataBase64: 'QUJD' },
            { name: '空附件', url: '' },
          ],
        },
      ],
    };
    const result = await importLibraryDocument(doc, { api, fs, directory: '/attach-dir' });
    expect(result).toMatchObject({ imported: 1, failed: 0, attachmentsImported: 1, attachmentsSkipped: 1 });
    expect(fs.writeFile).toHaveBeenCalledWith(
      expect.stringContaining('/attach-dir/'),
      'QUJD',
      'base64',
    );
    const payload = api.createNote.mock.calls[0][0];
    expect(payload.attachments[0]).toMatchObject({
      name: '图片.png',
      url: 'https://cdn/x.png',
      local_path: expect.stringContaining('/attach-dir/'),
    });
  });

  test('importZipArchive 自动识别全量归档 ZIP 与 Markdown ZIP', async () => {
    const api = { createNote: jest.fn().mockResolvedValue({ data: { _id: 'x' } }) };
    const archiveZip = {
      files: {
        [ARCHIVE_JSON_NAME]: {
          dir: false,
          async: async () => JSON.stringify(buildArchiveDocument([toArchiveNote(sampleNotes[0])])),
        },
      },
    };
    const archiveZipImpl = { loadAsync: jest.fn(async () => archiveZip) };
    const archiveResult = await importZipArchive('base64', { zipImpl: archiveZipImpl, api });
    expect(archiveResult.source).toBe('zip-archive');
    expect(archiveResult.imported).toBe(1);

    const mdZip = {
      files: {
        'Obsidian/文件.md': {
          dir: false,
          async: async () => '# 标题\n正文',
        },
        '__MACOSX/._文件.md': {
          dir: false,
          async: async () => 'junk',
        },
        'notes/Notion 页面 abcdef1234567890abcdef1234567890.md': {
          dir: false,
          async: async () => 'Notion 正文',
        },
      },
    };
    const mdZipImpl = { loadAsync: jest.fn(async () => mdZip) };
    api.createNote.mockClear();
    const mdResult = await importZipArchive('base64', { zipImpl: mdZipImpl, api });
    expect(mdResult.source).toBe('markdown-zip');
    expect(mdResult.imported).toBe(2);
    expect(api.createNote.mock.calls.map(call => call[0].title)).toEqual([
      '文件',
      'Notion 页面',
    ]);
  });

  test('无效 ZIP / 无 Markdown 的 ZIP 给出明确错误', async () => {
    const badZip = { loadAsync: jest.fn(async () => { throw new Error('bad'); }) };
    await expect(importZipArchive('bad', { zipImpl: badZip })).rejects.toThrow('无法解析 ZIP 文件');
    const emptyZip = { loadAsync: jest.fn(async () => ({ files: {} })) };
    await expect(importZipArchive('x', { zipImpl: emptyZip })).rejects.toThrow('没有可导入');
    await expect(importZipArchive('', {})).rejects.toThrow('缺少 ZIP 文件内容');
  });
});
