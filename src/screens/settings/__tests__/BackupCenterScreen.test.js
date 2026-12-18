/**
 * NA-DATA-06：本地备份中心（列表 / 立即备份 / 恢复 / 删除）
 */
import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';

const mockService = {
  getBackupList: jest.fn(),
  createManualBackup: jest.fn(),
  restoreBackup: jest.fn(),
  deleteBackup: jest.fn(),
  formatFileSize: jest.fn(size => `${size} B`),
};

jest.mock('../../../services/backup/autoBackupService', () => ({
  __esModule: true,
  default: mockService,
}));

jest.mock('../../../context/ThemeContext', () => {
  const colors = {
    text: '#111',
    textSecondary: '#666',
    textTertiary: '#888',
    border: '#ddd',
    background: '#F3F8FF',
    card: '#fff',
    primary: '#1D4ED8',
    error: '#DC2626',
  };
  return { useTheme: () => ({ theme: { colors }, colors }) };
});

jest.mock('react-native-safe-area-context', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaView: ({ children, ...props }) =>
      ReactLib.createElement(View, props, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('../../../components/common/Typography', () => {
  const { Text } = require('react-native');
  return { Text };
});

const BackupCenterScreen = require('../BackupCenterScreen').default;

const backups = [
  {
    id: 'backup_1',
    path: '/tmp/backup_1.json',
    size: 2048,
    timestamp: '2026-12-08T10:30:00.000Z',
    notesCount: 3,
    filesCount: 2,
  },
];

const navigation = { goBack: jest.fn() };

const renderScreen = () => render(<BackupCenterScreen navigation={navigation} />);

describe('BackupCenterScreen（NA-DATA-06）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockService.getBackupList.mockResolvedValue(backups);
    mockService.createManualBackup.mockResolvedValue({
      id: 'backup_2',
      notesCount: 3,
    });
    mockService.restoreBackup.mockResolvedValue({
      success: true,
      restoredNotes: 3,
    });
    mockService.deleteBackup.mockResolvedValue({
      id: 'backup_1',
      fileDeleted: true,
    });
  });

  it('列出本地备份的时间、笔记数、文件数与大小', async () => {
    const { getByTestId, getByText } = renderScreen();

    await waitFor(() =>
      expect(getByTestId('item.settings.backup.backup_1')).toBeTruthy(),
    );
    expect(mockService.getBackupList).toHaveBeenCalled();
    expect(getByText(/3 条笔记 · 2 个文件/)).toBeTruthy();
  });

  it('没有备份时显示空态', async () => {
    mockService.getBackupList.mockResolvedValue([]);
    const { getByTestId } = renderScreen();

    await waitFor(() =>
      expect(getByTestId('state.settings.backup.empty')).toBeTruthy(),
    );
  });

  it('读取失败显示错误态并可重试', async () => {
    mockService.getBackupList.mockRejectedValueOnce(new Error('读取失败'));
    const { getByTestId } = renderScreen();

    await waitFor(() =>
      expect(getByTestId('state.settings.backup.error')).toBeTruthy(),
    );

    mockService.getBackupList.mockResolvedValueOnce(backups);
    fireEvent.press(getByTestId('action.settings.backup.retry'));

    await waitFor(() =>
      expect(getByTestId('item.settings.backup.backup_1')).toBeTruthy(),
    );
  });

  it('立即备份调用手动备份并刷新列表', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockService.getBackupList
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        ...backups,
        {
          id: 'backup_2',
          size: 1024,
          timestamp: '2026-12-09T08:00:00.000Z',
          notesCount: 3,
          filesCount: 2,
        },
      ]);

    const { getByTestId } = renderScreen();
    await waitFor(() =>
      expect(getByTestId('state.settings.backup.empty')).toBeTruthy(),
    );

    fireEvent.press(getByTestId('action.settings.backup.create'));

    await waitFor(() =>
      expect(getByTestId('item.settings.backup.backup_2')).toBeTruthy(),
    );
    expect(mockService.createManualBackup).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      '备份完成',
      '已创建本地备份，共 3 条笔记。',
    );
    alertSpy.mockRestore();
  });

  it('恢复先确认，确认后调用 restoreBackup', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId } = renderScreen();

    await waitFor(() =>
      expect(getByTestId('action.settings.backup.restore.backup_1')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.settings.backup.restore.backup_1'));

    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2];
    await act(async () => {
      await buttons[1].onPress();
    });

    expect(mockService.restoreBackup).toHaveBeenCalledWith('backup_1');
    expect(alertSpy).toHaveBeenLastCalledWith('恢复完成', '已恢复 3 条笔记。');
    alertSpy.mockRestore();
  });

  it('删除先确认，确认后移除列表项', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, queryByTestId } = renderScreen();

    await waitFor(() =>
      expect(getByTestId('action.settings.backup.delete.backup_1')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('action.settings.backup.delete.backup_1'));

    const buttons = alertSpy.mock.calls[0][2];
    await act(async () => {
      await buttons[1].onPress();
    });

    expect(mockService.deleteBackup).toHaveBeenCalledWith('backup_1');
    await waitFor(() =>
      expect(queryByTestId('item.settings.backup.backup_1')).toBeNull(),
    );
    alertSpy.mockRestore();
  });
});
