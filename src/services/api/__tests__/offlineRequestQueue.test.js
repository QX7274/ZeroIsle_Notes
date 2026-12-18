/**
 * 回归 AUD-F-002：离线队列的读、写、清空必须落在同一存储，
 * 并且写入失败不能被吞掉（旧实现会误报「请求已保存」）。
 */
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

jest.mock('../../auth/authStorage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

const realmService = require('../../database/realmService').default;
const queueModule = require('../offlineRequestQueue');

const makeFakeRealm = ({ failWrite = false } = {}) => {
  const items = new Map();
  return {
    items,
    objects: () => ({
      filtered: (query, key) => Array.from(items.values()).filter(item => item.key === key),
    }),
    create: (schema, data) => {
      items.set(data.key, { ...data });
      return items.get(data.key);
    },
    write: fn => {
      if (failWrite) {
        throw new Error('write failed');
      }
      return fn();
    },
  };
};

describe('offlineRequestQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    queueModule.__resetOfflineQueueChain();
  });

  test('空存储返回空数组', async () => {
    realmService.getRealm.mockResolvedValue(makeFakeRealm());
    await expect(queueModule.readOfflineQueue()).resolves.toEqual([]);
  });

  test('坏 JSON 不会让重放整体崩溃', () => {
    expect(queueModule.parseOfflineQueue('not-json')).toEqual([]);
    expect(queueModule.parseOfflineQueue('{"a":1}')).toEqual([]);
    expect(queueModule.parseOfflineQueue('[1,2]')).toEqual([1, 2]);
  });

  test('append 写入后用同一读取函数能取回', async () => {
    realmService.getRealm.mockResolvedValue(makeFakeRealm());
    await queueModule.appendOfflineRequest({ url: '/notes/', method: 'post' });

    await expect(queueModule.readOfflineQueue()).resolves.toEqual([
      expect.objectContaining({ url: '/notes/', method: 'post' }),
    ]);
  });

  test('并发 append 不丢请求（读改写串行化）', async () => {
    realmService.getRealm.mockResolvedValue(makeFakeRealm());
    await Promise.all([
      queueModule.appendOfflineRequest({ url: '/a', method: 'post' }),
      queueModule.appendOfflineRequest({ url: '/b', method: 'post' }),
      queueModule.appendOfflineRequest({ url: '/c', method: 'post' }),
    ]);

    const queue = await queueModule.readOfflineQueue();
    expect(queue.map(item => item.url).sort()).toEqual(['/a', '/b', '/c']);
  });

  test('写入失败时抛错，而不是返回成功', async () => {
    realmService.getRealm.mockResolvedValue(makeFakeRealm({ failWrite: true }));
    await expect(
      queueModule.appendOfflineRequest({ url: '/x', method: 'post' }),
    ).rejects.toThrow('write failed');
  });

  test('writeOfflineQueue([]) 清空队列且可再次写入', async () => {
    realmService.getRealm.mockResolvedValue(makeFakeRealm());
    await queueModule.appendOfflineRequest({ url: '/a', method: 'post' });
    await queueModule.writeOfflineQueue([]);
    await expect(queueModule.readOfflineQueue()).resolves.toEqual([]);

    await queueModule.appendOfflineRequest({ url: '/b', method: 'post' });
    await expect(queueModule.readOfflineQueue()).resolves.toEqual([
      expect.objectContaining({ url: '/b' }),
    ]);
  });

  test('realm 未就绪时抛错，不静默丢请求', async () => {
    realmService.getRealm.mockResolvedValue(null);
    await expect(queueModule.writeOfflineQueue([{ url: '/a' }])).rejects.toThrow(
      '本地数据库未就绪',
    );
  });
});
