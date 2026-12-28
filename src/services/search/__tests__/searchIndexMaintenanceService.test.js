import {
  SEARCH_INDEX_MARKER_KEY,
  ensureSearchIndexHealthy,
  inspectSearchIndexHealth,
  resetSearchIndexMaintenanceMarker,
} from '../searchIndexMaintenanceService';

const makeStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: jest.fn(async key => (map.has(key) ? map.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      map.set(key, value);
    }),
    removeItem: jest.fn(async key => {
      map.delete(key);
    }),
  };
};

const makeRealm = ({ noteCount = 3, indexCount = 3 } = {}) => ({
  objects: name => ({
    filtered: () => ({
      length: name === 'Note' ? noteCount : indexCount,
    }),
  }),
});

describe('searchIndexMaintenanceService.inspectSearchIndexHealth', () => {
  test('索引覆盖完整时 healthy=true', () => {
    expect(inspectSearchIndexHealth(makeRealm({ noteCount: 3, indexCount: 3 }))).toEqual({
      available: true,
      healthy: true,
      noteCount: 3,
      indexedCount: 3,
      missing: 0,
    });
  });

  test('索引缺失/部分缺失时报告差额', () => {
    expect(inspectSearchIndexHealth(makeRealm({ noteCount: 10, indexCount: 4 }))).toMatchObject({
      available: true,
      healthy: false,
      missing: 6,
    });
    // 索引行多于笔记（历史残留软删）仍视为健康
    expect(inspectSearchIndexHealth(makeRealm({ noteCount: 2, indexCount: 5 })).healthy).toBe(true);
  });

  test('空笔记库视为健康；异常 Realm 返回 unavailable', () => {
    expect(inspectSearchIndexHealth(makeRealm({ noteCount: 0, indexCount: 0 })).healthy).toBe(true);
    expect(inspectSearchIndexHealth(null).available).toBe(false);
    expect(inspectSearchIndexHealth({ objects: () => null }).available).toBe(false);
  });
});

describe('searchIndexMaintenanceService.ensureSearchIndexHealthy', () => {
  test('健康时不触发重建', async () => {
    const rebuild = jest.fn();
    const result = await ensureSearchIndexHealthy({
      realmProvider: async () => makeRealm({ noteCount: 2, indexCount: 2 }),
      rebuild,
      storage: makeStorage(),
    });
    expect(result.status).toBe('healthy');
    expect(rebuild).not.toHaveBeenCalled();
  });

  test('索引缺失时触发一次重建并写入完成标记', async () => {
    const storage = makeStorage();
    let indexedCount = 0;
    const realmProvider = async () => makeRealm({ noteCount: 5, indexCount: indexedCount });
    const rebuild = jest.fn(async () => {
      indexedCount = 5;
      return { scanned: 5, indexed: 5 };
    });
    const result = await ensureSearchIndexHealthy({
      realmProvider,
      rebuild,
      storage,
      now: 1700000000000,
    });
    expect(rebuild).toHaveBeenCalledWith({
      includeNotes: true,
      includeKnowledge: false,
      batchSize: 200,
    });
    expect(result).toMatchObject({
      status: 'rebuilt',
      rebuilt: true,
      before: { missing: 5 },
      after: { healthy: true, indexedCount: 5 },
    });
    const marker = JSON.parse(storage.map.get(SEARCH_INDEX_MARKER_KEY));
    expect(marker).toMatchObject({ status: 'completed', at: 1700000000000, indexedCount: 5 });
  });

  test('节流窗口内不重复重建；force 可强制重建', async () => {
    const storage = makeStorage();
    const realmProvider = async () => makeRealm({ noteCount: 4, indexCount: 0 });
    const rebuild = jest.fn(async () => ({ scanned: 4, indexed: 4 }));

    await ensureSearchIndexHealthy({ realmProvider, rebuild, storage, now: 1000 });
    expect(rebuild).toHaveBeenCalledTimes(1);

    const throttled = await ensureSearchIndexHealthy({
      realmProvider,
      rebuild,
      storage,
      now: 2000,
    });
    expect(throttled.status).toBe('throttled');
    expect(rebuild).toHaveBeenCalledTimes(1);

    const forced = await ensureSearchIndexHealthy({
      realmProvider,
      rebuild,
      storage,
      now: 2000,
      force: true,
    });
    expect(forced.rebuilt).toBe(true);
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  test('重建失败返回 failed 并写失败标记，不抛异常', async () => {
    const storage = makeStorage();
    const rebuild = jest.fn(async () => {
      throw new Error('disk full');
    });
    const result = await ensureSearchIndexHealthy({
      realmProvider: async () => makeRealm({ noteCount: 3, indexCount: 0 }),
      rebuild,
      storage,
      now: 5000,
    });
    expect(result).toMatchObject({ status: 'failed', rebuilt: false, error: 'disk full' });
    expect(JSON.parse(storage.map.get(SEARCH_INDEX_MARKER_KEY)).status).toBe('failed');
  });

  test('重建后仍不完整时返回 incomplete', async () => {
    const rebuild = jest.fn(async () => ({ scanned: 1, indexed: 1 }));
    const result = await ensureSearchIndexHealthy({
      realmProvider: async () => makeRealm({ noteCount: 5, indexCount: 1 }),
      rebuild,
      storage: makeStorage(),
      now: 9000,
      force: true,
    });
    expect(result.status).toBe('incomplete');
  });

  test('Realm 不可用返回 unavailable；可重置节流标记', async () => {
    const result = await ensureSearchIndexHealthy({
      realmProvider: async () => {
        throw new Error('realm down');
      },
      storage: makeStorage(),
    });
    expect(result.status).toBe('unavailable');

    const storage = makeStorage();
    await storage.setItem(SEARCH_INDEX_MARKER_KEY, '{}');
    expect(await resetSearchIndexMaintenanceMarker(storage)).toBe(true);
    expect(storage.map.has(SEARCH_INDEX_MARKER_KEY)).toBe(false);
  });
});
