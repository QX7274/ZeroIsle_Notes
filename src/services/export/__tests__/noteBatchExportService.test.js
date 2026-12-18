/**
 * 批量导出服务契约（NA-DATA-08）：
 * 逐条取正文、格式化、同名去重、单条失败继续，最后打包 ZIP 写盘。
 */
const {
  dedupeExportFileNames,
  collectBatchExportEntries,
  writeBatchExportZip,
  exportNotesAsZip,
} = require('../noteBatchExportService');

const makeZip = () => {
  const files = [];
  const constructor = jest.fn(function ZipMock() {
    return {
      file: (name, content) => {
        files.push({name, content});
      },
      generateAsync: jest.fn(async () => 'UEsDBA=='),
    };
  });
  return {constructor, files};
};

const makeFs = () => ({
  DocumentDirectoryPath: '/docs',
  mkdir: jest.fn(async () => undefined),
  writeFile: jest.fn(async () => undefined),
});

describe('noteBatchExportService', () => {
  test('逐条格式化并保留 Markdown 原文，同名文件追加序号', async () => {
    const notes = [
      {_id: 'n1', title: '周报', type: 'markdown', content: '# 周报\n正文' },
      {_id: 'n2', title: '周报', type: 'text', content: '纯文本' },
    ];

    const { entries, failed } = await collectBatchExportEntries(notes, {
      format: 'md',
      resolveContent: note => note.content,
    });

    expect(failed).toEqual([]);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({name: '周报.md', content: '# 周报\n正文'});
    expect(entries[1].name).toBe('周报 (2).md');
    expect(entries[1].content).toContain('# 周报');
  });

  test('单条读取失败不阻断其余笔记', async () => {
    const notes = [
      {_id: 'n1', title: '正常', type: 'text', content: '正文' },
      {_id: 'n2', title: '损坏', type: 'text'},
    ];

    const { entries, failed } = await collectBatchExportEntries(notes, {
      format: 'txt',
      resolveContent: note => {
        if (note._id === 'n2') {
          throw new Error('读取失败');
        }
        return note.content;
      },
    });

    expect(entries).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].note._id).toBe('n2');
  });

  test('同名去重保留扩展名', () => {
    const entries = [
      {name: 'a.md', content: '1'},
      {name: 'A.MD', content: '2'},
      {name: 'a.md', content: '3'},
    ];

    dedupeExportFileNames(entries);

    expect(entries.map(entry => entry.name)).toEqual([
      'a.md',
      'A (2).MD',
      'a (3).md',
    ]);
  });

  test('ZIP 以 base64 写入 DocumentDirectoryPath/exports', async () => {
    const { constructor, files } = makeZip();
    const fs = makeFs();

    const path = await writeBatchExportZip(
      [
        {name: 'a.md', content: '# A'},
        {name: 'b.md', content: '# B'},
      ],
      {zipImpl: constructor, fs, zipName: '导出包.zip'},
    );

    expect(files).toEqual([
      {name: 'a.md', content: '# A'},
      {name: 'b.md', content: '# B'},
    ]);
    expect(fs.mkdir).toHaveBeenCalledWith('/docs/exports');
    expect(fs.writeFile).toHaveBeenCalledWith(
      '/docs/exports/导出包.zip',
      'UEsDBA==',
      'base64',
    );
    expect(path).toBe('/docs/exports/导出包.zip');
  });

  test('exportNotesAsZip 汇总数量与失败项，空列表明确报错', async () => {
    const { constructor } = makeZip();
    const fs = makeFs();

    const result = await exportNotesAsZip(
      [
        {_id: 'n1', title: 'A', type: 'text', content: 'A'},
        {_id: 'n2', title: 'B', type: 'text', content: 'B'},
      ],
      {
        format: 'html',
        resolveContent: note => note.content,
        zipImpl: constructor,
        fs,
      },
    );

    expect(result.count).toBe(2);
    expect(result.failed).toEqual([]);
    expect(result.format).toBe('html');
    expect(result.path).toContain('/docs/exports/笔记导出-2条.html.zip');

    await expect(exportNotesAsZip([], {zipImpl: constructor, fs})).rejects.toThrow(
      /没有可导出的笔记/,
    );
  });
});
