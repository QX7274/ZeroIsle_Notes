/**
 * 静态契约：离线数据页的“立即同步”必须调用真实 syncService，
 * 不能再 setTimeout 后伪造成功。
 */
const fs = require('fs');
const path = require('path');

describe('OfflineDataScreen 同步链路', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../OfflineDataScreen.js'),
    'utf8',
  );

  test('调用真实 syncService.sync 并回读队列长度', () => {
    expect(source).toContain("from '../../services/sync/syncService'");
    expect(source).toContain('await syncService.sync()');
    expect(source).toContain('syncService.getSyncStatus()');
    expect(source).toContain('pendingOperationsCount: syncState.offlineQueueLength');
  });

  test('不再用定时器伪造同步成功', () => {
    expect(source).not.toContain('setTimeout(resolve, 1500)');
    expect(source).not.toContain("message: '数据已成功同步到云端，离线队列已清空。'");
  });

  test('清除离线数据真的清空队列与下载缓存', () => {
    expect(source).toContain('syncService.clearOfflineQueue()');
    expect(source).toContain('downloadCacheService.clearCache()');
    expect(source).not.toContain('setTimeout(resolve, 1000)');
  });
});
