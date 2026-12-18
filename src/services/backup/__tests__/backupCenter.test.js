/**
 * NA-DATA-06：本地备份中心的增删入口
 *
 * 只测本轮新增的 createManualBackup / deleteBackup；备份内容导出
 * 由 autoBackupService 原有链路负责，不在本用例重复覆盖。
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn(), initialize: jest.fn() },
}));

jest.mock('../../files/fileService', () => ({
  fileService: {
    initialize: jest.fn(),
    deleteFile: jest.fn(),
    readFile: jest.fn(),
  },
}));

jest.mock('../../../utils/logService', () => ({
  logService: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

jest.mock('../../sync/syncOwner', () => ({
  getCurrentSyncUserId: jest.fn(async () => 'user-1'),
  isOwnedByUser: jest.fn(() => true),
  normalizeUserId: jest.fn(value => value),
}));

const AsyncStorage = require('@react-native-async-storage/async-storage');
const { fileService } = require('../../files/fileService');
const { STORAGE_KEYS } = require('../../../constants/storageKeys');
const { AutoBackupService } = require('../autoBackupService');

const backupInfo = (id, extra = {}) => ({
  id,
  path: `/backups/${id}.json`,
  size: 1024,
  timestamp: '2026-12-09T08:00:00.000Z',
  notesCount: 2,
  filesCount: 1,
  ...extra,
});

describe('autoBackupService 备份中心入口（NA-DATA-06）', () => {
  let service;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AutoBackupService();
    fileService.deleteFile.mockResolvedValue(true);
  });

  const seed = async list => {
    await AsyncStorage.setItem(
      STORAGE_KEYS.BACKUP_INFO,
      JSON.stringify(list),
    );
  };

  it('deleteBackup 删除备份文件并移除列表项', async () => {
    await seed([backupInfo('b1'), backupInfo('b2')]);

    const result = await service.deleteBackup('b1');

    expect(fileService.deleteFile).toHaveBeenCalledWith('/backups/b1.json');
    expect(result).toEqual({ id: 'b1', fileDeleted: true });
    const list = await service.getBackupList();
    expect(list.map(item => item.id)).toEqual(['b2']);
  });

  it('备份文件已不存在时仍移除列表项，并标记 fileDeleted=false', async () => {
    await seed([backupInfo('b1')]);
    fileService.deleteFile.mockRejectedValueOnce(new Error('ENOENT'));

    const result = await service.deleteBackup('b1');

    expect(result).toEqual({ id: 'b1', fileDeleted: false });
    expect(await service.getBackupList()).toEqual([]);
  });

  it('删除不存在的备份直接报错', async () => {
    await seed([]);
    await expect(service.deleteBackup('missing')).rejects.toThrow(
      '备份不存在: missing',
    );
  });

  it('createManualBackup 落库并记录统计，失败时抛给调用方', async () => {
    const backup = {
      id: 'b3',
      path: '/backups/b3.json',
      size: 2048,
      timestamp: '2026-12-09T09:00:00.000Z',
      notesCount: 4,
      filesCount: 2,
    };
    service.createBackup = jest.fn().mockResolvedValue(backup);
    service.saveBackupInfo = jest.fn().mockResolvedValue(undefined);
    service.cleanupOldBackups = jest.fn().mockResolvedValue(undefined);
    service.saveBackupStats = jest.fn().mockResolvedValue(undefined);

    const created = await service.createManualBackup();

    expect(created).toEqual(backup);
    expect(service.saveBackupInfo).toHaveBeenCalledWith(backup);
    expect(service.cleanupOldBackups).toHaveBeenCalled();
    expect(service.backupStats.successfulBackups).toBe(1);
    expect(service.backupStats.lastBackupSize).toBe(2048);
    expect(service.backupInProgress).toBe(false);
  });

  it('createManualBackup 失败会抛出并复位 backupInProgress', async () => {
    service.createBackup = jest.fn().mockRejectedValue(new Error('磁盘已满'));
    service.saveBackupInfo = jest.fn();
    service.cleanupOldBackups = jest.fn();
    service.saveBackupStats = jest.fn();

    await expect(service.createManualBackup()).rejects.toThrow('磁盘已满');
    expect(service.saveBackupInfo).not.toHaveBeenCalled();
    expect(service.backupInProgress).toBe(false);
  });

  it('备份进行中时拒绝重复创建', async () => {
    service.backupInProgress = true;
    await expect(service.createManualBackup()).rejects.toThrow(
      '备份正在进行中，请稍后再试',
    );
  });
});
