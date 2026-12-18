/**
 * 文件夹递归导入服务（NA-DATA-12）。
 *
 * 原生只负责选目录与复制文件；这里验证结果归一化、文本扩展名过滤、
 * 模块缺失与取消错误原样上抛。
 */
const mockPickFolder = jest.fn();

jest.mock('react-native', () => ({
  NativeModules: {
    FolderImport: {
      pickFolder: (...args) => mockPickFolder(...args),
    },
  },
}));

const {
  isFolderImportAvailable,
  normalizeFolderImportResult,
  pickTextFolder,
} = require('../folderImportService');

describe('folderImportService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('归一化原生结果并保留相对路径', async () => {
    mockPickFolder.mockResolvedValue({
      folderName: '笔记仓库',
      files: [
        {uri: '/docs/a.md', name: 'a.md', size: 12, relativePath: 'a.md'},
        {
          uri: '/docs/sub/b.txt',
          name: 'b.txt',
          size: 34,
          relativePath: 'sub/b.txt',
        },
      ],
      skipped: 2,
    });

    const result = await pickTextFolder();

    expect(result).toEqual({
      folderName: '笔记仓库',
      files: [
        {
          uri: '/docs/a.md',
          name: 'a.md',
          size: 12,
          relativePath: 'a.md',
          fileCopyUri: '/docs/a.md',
        },
        {
          uri: '/docs/sub/b.txt',
          name: 'b.txt',
          size: 34,
          relativePath: 'sub/b.txt',
          fileCopyUri: '/docs/sub/b.txt',
        },
      ],
      skipped: 2,
    });
  });

  test('过滤非文本文件并补齐缺失字段', () => {
    const result = normalizeFolderImportResult({
      files: [
        {uri: '/docs/a.md'},
        {uri: '/docs/image.png', name: 'image.png'},
        {uri: '/docs/raw', name: 'raw'},
        {name: 'no-uri.md'},
      ],
    });

    expect(result.folderName).toBe('文件夹');
    expect(result.files).toHaveLength(1);
    expect(result.files[0]).toEqual(
      expect.objectContaining({
        uri: '/docs/a.md',
        name: 'a.md',
        size: 0,
        relativePath: 'a.md',
      }),
    );
  });

  test('模块缺失时抛出可识别的不可用错误', async () => {
    expect(isFolderImportAvailable()).toBe(true);
    const {NativeModules} = require('react-native');
    const original = NativeModules.FolderImport;
    NativeModules.FolderImport = undefined;
    await expect(pickTextFolder()).rejects.toMatchObject({
      code: 'FOLDER_IMPORT_UNAVAILABLE',
    });
    NativeModules.FolderImport = original;
  });

  test('用户取消的原生错误原样上抛，调用方按 code 忽略', async () => {
    const cancel = Object.assign(new Error('cancel'), {code: 'CANCELED'});
    mockPickFolder.mockRejectedValue(cancel);
    await expect(pickTextFolder()).rejects.toBe(cancel);
  });
});
