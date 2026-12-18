/**
 * NA-ORG-12：首页手动排序顺序数组。
 *
 * 手动顺序是本机偏好（Realm StorageItem），不写 Note schema、不上行；
 * 这里覆盖坏数据清洗、稳定排序、跨筛选移动与持久化读写。
 */
jest.mock('../../database/realmService', () => ({
  getRealm: jest.fn(),
}));

const {
  MANUAL_ORDER_KEY,
  parseManualOrder,
  mergeManualOrder,
  sortNotesByManualOrder,
  moveManualOrderItem,
  loadManualOrder,
  saveManualOrder,
} = require('../manualOrderService');
const realmService = require('../../database/realmService');

const createFakeRealm = () => {
  const store = new Map();
  return {
    store,
    objects: () => ({
      filtered: (query, key) => {
        const item = store.get(key);
        return item ? [item] : [];
      },
    }),
    write: callback => callback(),
    create: (schema, object) => {
      store.set(object.key, object);
      return object;
    },
  };
};

const notes = (...ids) => ids.map(id => ({ _id: id, title: id }));

describe('manualOrderService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('parseManualOrder 丢弃坏 JSON、非数组与重复/空 id', () => {
    expect(parseManualOrder('')).toEqual([]);
    expect(parseManualOrder('not-json')).toEqual([]);
    expect(parseManualOrder('{"a":1}')).toEqual([]);
    expect(parseManualOrder('["a","a","","b",null,3]')).toEqual([
      'a',
      'b',
      '3',
    ]);
  });

  test('mergeManualOrder 保留已有顺序并只追加新 id', () => {
    expect(mergeManualOrder(['b', 'a'], ['a', 'c', 'b', 'd'])).toEqual([
      'b',
      'a',
      'c',
      'd',
    ]);
    expect(mergeManualOrder(undefined, ['x'])).toEqual(['x']);
    expect(mergeManualOrder(['a'], [])).toEqual(['a']);
  });

  test('sortNotesByManualOrder 按数组索引排序，未知笔记稳定排最后', () => {
    const list = notes('new-2', 'b', 'new-1', 'a');
    expect(
      sortNotesByManualOrder(list, ['a', 'b']).map(note => note._id),
    ).toEqual(['a', 'b', 'new-2', 'new-1']);
  });

  test('sortNotesByManualOrder 兼容仅 id 字段与空列表', () => {
    expect(
      sortNotesByManualOrder(
        [{ id: 'x' }, { _id: 'y' }],
        ['y', 'x'],
      ).map(note => note._id || note.id),
    ).toEqual(['y', 'x']);
    expect(sortNotesByManualOrder(null, ['a'])).toEqual([]);
  });

  test('moveManualOrderItem 在可见子集内跨过隐藏项交换', () => {
    const order = ['a', 'hidden', 'b', 'c'];
    const visible = ['a', 'b', 'c'];

    expect(moveManualOrderItem(order, 'b', 'up', visible)).toEqual([
      'b',
      'a',
      'hidden',
      'c',
    ]);
    expect(moveManualOrderItem(order, 'b', 'down', visible)).toEqual([
      'a',
      'hidden',
      'c',
      'b',
    ]);
  });

  test('moveManualOrderItem 到边界或非法参数时原样返回', () => {
    const order = ['a', 'b'];
    expect(moveManualOrderItem(order, 'a', 'up', ['a', 'b'])).toBe(order);
    expect(moveManualOrderItem(order, 'b', 'down', ['a', 'b'])).toBe(order);
    expect(moveManualOrderItem(order, 'missing', 'up', ['a', 'b'])).toBe(order);
    expect(moveManualOrderItem(order, 'a', 'left', ['a', 'b'])).toBe(order);
  });

  test('loadManualOrder 读取本机 StorageItem，Realm 失败返回空数组', async () => {
    const realm = createFakeRealm();
    realm.store.set(MANUAL_ORDER_KEY, {
      key: MANUAL_ORDER_KEY,
      value: '["n2","n1"]',
    });

    await expect(loadManualOrder(realm)).resolves.toEqual(['n2', 'n1']);

    realmService.getRealm.mockRejectedValueOnce(new Error('realm closed'));
    await expect(loadManualOrder()).resolves.toEqual([]);
  });

  test('saveManualOrder 首次创建、再次更新同一条记录', async () => {
    const realm = createFakeRealm();

    await saveManualOrder(['n1', 'n2'], realm);
    expect(realm.store.get(MANUAL_ORDER_KEY).value).toBe('["n1","n2"]');
    const created = realm.store.get(MANUAL_ORDER_KEY);
    const createdAt = created.created_at;

    await saveManualOrder(['n2', 'n1'], realm);
    expect(realm.store.size).toBe(1);
    expect(realm.store.get(MANUAL_ORDER_KEY).value).toBe('["n2","n1"]');
    expect(realm.store.get(MANUAL_ORDER_KEY).created_at).toBe(createdAt);
  });

  test('saveManualOrder 在本机数据库不可用时抛错', async () => {
    realmService.getRealm.mockResolvedValueOnce(null);
    await expect(saveManualOrder(['n1'])).rejects.toThrow('无法保存手动排序');
  });
});
