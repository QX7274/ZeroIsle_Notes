/**
 * AUD-D-006 / D-007 / D-008 静态契约：
 * - 通知设置修改后同步服务端同一 schema；
 * - 授权成功回调不得再次触发权限申请；
 * - 设置页存在提醒导入/导出入口；
 * - 导出页用文件分享且补 testID。
 */
const fs = require('fs');
const path = require('path');

const read = relativePath =>
  fs.readFileSync(path.resolve(__dirname, relativePath), 'utf8');

describe('通知设置 P1 修复契约', () => {
  const settingsSource = read('../NotificationSettingsScreen.js');
  const exportSource = read('../../reminder/ReminderExportScreen.js');

  test('AUD-D-007：授权成功后直接写入设置，不再调用旧的权限分支', () => {
    const requestPermissionBlock = settingsSource.slice(
      settingsSource.indexOf('const requestPermission = async'),
      settingsSource.indexOf('const openSystemSettings'),
    );

    expect(requestPermissionBlock).toContain('setSettingsPatch({ notificationEnabled: true, notifications: true })');
    expect(requestPermissionBlock).not.toContain("updateNotificationSetting('notificationEnabled', true)");
  });

  test('AUD-D-006：设置修改会同步服务端通知偏好', () => {
    expect(settingsSource).toContain('updateNotificationPreferences');
    expect(settingsSource).toContain('toRemoteNotificationPreferences');
    expect(settingsSource).toContain('state.settings.notification.syncError');
  });

  test('AUD-D-008：设置页提供提醒导入/导出入口', () => {
    expect(settingsSource).toContain('entry.settings.notification.reminderExport');
    expect(settingsSource).toContain("nav.navigate('Reminder', { screen: 'ReminderExport' })");
  });

  test('AUD-D-008：导出页使用文件分享并带 testID', () => {
    expect(exportSource).toContain('RNShare.open');
    expect(exportSource).not.toContain('Share.share');
    expect(exportSource).toContain('screen.reminderExport');
    expect(exportSource).toContain('action.reminderExport.export');
    expect(exportSource).toContain('action.reminderExport.import');
    expect(exportSource).toContain('option.reminderExport.format.json');
    expect(exportSource).toContain('option.reminderExport.format.csv');
  });
});
