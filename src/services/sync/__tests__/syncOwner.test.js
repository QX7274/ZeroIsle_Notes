/**
 * AUD-F-007：同步 owner 解析与归属判断。
 */
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    find: jest.fn(),
  },
}));

jest.mock('../../../redux/store', () => ({
  __esModule: true,
  default: {
    getState: jest.fn(),
  },
}));

const store = require('../../../redux/store').default;
const realmService = require('../../database/realmService').default;
const {
  getCurrentSyncUserId,
  isOwnedByUser,
  normalizeUserId,
} = require('../syncOwner');

describe('syncOwner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.find.mockResolvedValue([]);
    store.getState.mockReturnValue({ auth: { user: null } });
  });

  test('优先使用 Redux 登录用户 ID', async () => {
    store.getState.mockReturnValue({ auth: { user: { id: 'user-1' } } });

    await expect(getCurrentSyncUserId()).resolves.toBe('user-1');
    expect(realmService.find).not.toHaveBeenCalled();
  });

  test('Redux 无用户时仅在 Realm 恰好一个用户时回退', async () => {
    realmService.find.mockResolvedValue([{ _id: 'user-2' }]);
    await expect(getCurrentSyncUserId()).resolves.toBe('user-2');

    realmService.find.mockResolvedValue([{ _id: 'user-2' }, { _id: 'user-3' }]);
    await expect(getCurrentSyncUserId()).resolves.toBeNull();
  });

  test('normalizeUserId 兼容对象、_id 与字符串', () => {
    expect(normalizeUserId({ id: 'a' })).toBe('a');
    expect(normalizeUserId({ _id: 'b' })).toBe('b');
    expect(normalizeUserId({ user_id: 'c' })).toBe('c');
    expect(normalizeUserId('d')).toBe('d');
    expect(normalizeUserId(null)).toBeNull();
  });

  test('isOwnedByUser 隔离其他账号，保留旧的无归属数据', () => {
    expect(isOwnedByUser({ user_id: 'user-1' }, 'user-1')).toBe(true);
    expect(isOwnedByUser({ user_id: 'user-2' }, 'user-1')).toBe(false);
    expect(isOwnedByUser({ user_id: null }, 'user-1')).toBe(true);
    expect(isOwnedByUser({ user_id: 'user-2' }, null)).toBe(true);
  });
});
