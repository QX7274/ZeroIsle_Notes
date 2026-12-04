/**
 * “离线模式”不能只改界面状态：要持久化、让 isOnline 为 false，
 * 并由 apiClient 统一拒绝请求。
 */
const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

describe('离线模式', () => {
  test('networkService 持久化并影响 isOnline/checkConnection', () => {
    const source = read('../networkService.js');
    expect(source).toContain('force_offline_mode');
    expect(source).toContain('async setForceOffline(value)');
    expect(source).toContain('if (this.forceOffline) {\n      return false;\n    }');
    expect(source).toContain('await this.loadForceOffline();');
  });

  test('apiClient 在离线模式下拒绝网络请求', () => {
    const source = read('../../api/apiClient.js');
    expect(source).toContain('networkService.isForceOffline?.()');
    expect(source).toContain('离线模式已开启，网络请求已阻止');
  });

  test('设置页调用真实切换并回读持久化状态', () => {
    const source = read('../../../screens/settings/OfflineDataScreen.js');
    expect(source).toContain('await networkService.setForceOffline(value)');
    expect(source).toContain('offlineMode: networkService.isForceOffline?.() || false');
  });
});
