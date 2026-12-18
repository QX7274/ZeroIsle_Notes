import RNFS from 'react-native-fs';
import {
  getStorageBreakdown,
  formatStorageBytes,
} from '../storageUsageService';

const file = size => ({ isFile: () => true, isDirectory: () => false, size });
const dir = path => ({ isFile: () => false, isDirectory: () => true, path });

describe('storageUsageService（NA-DATA-14）', () => {
  beforeEach(() => {
    RNFS.readDir.mockReset();
  });

  it('汇总附件/卡片图片/Markdown 插图/备份，读取失败的目录按 0', async () => {
    RNFS.readDir.mockImplementation(async target => {
      if (target === 'test/documents/attachments') {
        return [file(1024), dir('test/documents/attachments/nested')];
      }
      if (target === 'test/documents/attachments/nested') {
        return [file(2048)];
      }
      if (target === 'test/documents/card_images') {
        return [file(100)];
      }
      if (target === 'test/documents/md_images') {
        return [file(200)];
      }
      if (target === 'test/documents/realm_backups') {
        return [file(4096)];
      }
      throw new Error('ENOENT');
    });

    const usage = await getStorageBreakdown();

    expect(usage).toEqual({
      attachments: 3072,
      cardImages: 100,
      mdImages: 200,
      backups: 4096,
      userFiles: 3372,
    });
  });

  it('格式化字节数，0/非法值不显示负数或 NaN', () => {
    expect(formatStorageBytes(0)).toBe('0 MB');
    expect(formatStorageBytes(-1)).toBe('0 MB');
    expect(formatStorageBytes(undefined)).toBe('0 MB');
    expect(formatStorageBytes(512)).toBe('512 B');
    expect(formatStorageBytes(3372)).toBe('3.3 KB');
    expect(formatStorageBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatStorageBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
  });
});
