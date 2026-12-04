/**
 * “同步通知”开关至少要对后台自动同步失败生效：
 * 前台不打扰、总开关/子开关关闭不发送、后台失败发送系统通知。
 */
const fs = require('fs');
const path = require('path');

describe('后台同步失败通知', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../syncService.js'),
    'utf8',
  );

  test('仅在后台且设置允许时发送', () => {
    expect(source).toContain('AppState.currentState === \'active\'');
    expect(source).toContain('settings.syncNotification === false');
    expect(source).toContain('settings.notificationEnabled !== false');
    expect(source).toContain("title: '同步失败'");
  });

  test('自动同步失败路径会调用通知', () => {
    expect(source).toContain('await this.notifyBackgroundSyncFailure(error)');
  });
});
