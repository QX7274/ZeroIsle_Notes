/**
 * 首页统计服务（NA-HOME-23）。
 *
 * 覆盖：UTF-8 字节估算、体积文案、按 owner 过滤的笔记/队列计数、
 * 统计查询条件，以及 Realm 失败时返回 null 不抛错。
 */

import realmService from '../../database/realmService';
import { resolveLocalOwnerId } from '../../offline/getNotes';
import {
  collectHomeStats,
  countUtf8Bytes,
  formatStorageSize,
  loadHomeStats,
} from '../homeStats';

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: { getRealm: jest.fn() },
}));

jest.mock('../../offline/getNotes', () => ({
  __esModule: true,
  resolveLocalOwnerId: jest.fn(),
}));

const makeRealm = ({ notes = [], queue = [] } = {}) => {
  const calls = [];
  const realm = {
    objects: jest.fn(name => ({
      filtered: query => {
        calls.push({ name, query });
        return name === 'Note' ? notes : queue;
      },
    })),
  };
  return { realm, calls };
};

describe('homeStats', () => {
  beforeEach(() => {
    realmService.getRealm.mockReset();
    resolveLocalOwnerId.mockReset();
  });

  test('countUtf8Bytes 按 UTF-8 计算 ASCII/中文/emoji', () => {
    expect(countUtf8Bytes(null)).toBe(0);
    expect(countUtf8Bytes('abc')).toBe(3);
    expect(countUtf8Bytes('笔记')).toBe(6);
    expect(countUtf8Bytes('a😀')).toBe(5);
  });

  test('formatStorageSize 输出 B/KB/MB，空值回退 0 KB', () => {
    expect(formatStorageSize(0)).toBe('0 KB');
    expect(formatStorageSize(512)).toBe('512 B');
    expect(formatStorageSize(2048)).toBe('2.0 KB');
    expect(formatStorageSize(5.5 * 1024 * 1024)).toBe('5.5 MB');
    expect(formatStorageSize('abc')).toBe('0 KB');
  });

  test('只统计当前 owner 的未删除笔记与待同步项，并估算正文占用', () => {
    const { realm, calls } = makeRealm({
      notes: [
        { user_id: 'u1', title: '标题', content: '正文' },
        { user_id: 'u1', title: '', content: null },
        { user_id: null, title: '', content: '' },
        { user_id: 'u2', title: '别人的', content: '不应统计' },
      ],
      queue: [
        { user_id: 'u1', status: 'pending' },
        { user_id: null, status: 'pending' },
        { user_id: 'u2', status: 'pending' },
      ],
    });

    const stats = collectHomeStats(realm, 'u1');

    // 3 条当前用户/无主笔记；u2 被排除。「标题」「正文」各 6 字节，其余为空。
    expect(stats.noteCount).toBe(3);
    expect(stats.storageBytes).toBe(12);
    expect(stats.storageLabel).toBe('12 B');
    expect(stats.pendingCount).toBe(2);
    expect(calls).toEqual([
      { name: 'Note', query: 'is_deleted = false' },
      { name: 'OfflineQueue', query: 'status = "pending"' },
    ]);
  });

  test('loadHomeStats 汇总 Realm 与当前用户；失败返回 null', async () => {
    const { realm } = makeRealm({
      notes: [{ user_id: 'u1', title: 'T', content: 'C' }],
      queue: [],
    });
    realmService.getRealm.mockResolvedValue(realm);
    resolveLocalOwnerId.mockResolvedValue('u1');

    await expect(loadHomeStats()).resolves.toMatchObject({
      noteCount: 1,
      storageBytes: 2,
      pendingCount: 0,
    });

    realmService.getRealm.mockRejectedValueOnce(new Error('realm closed'));
    await expect(loadHomeStats()).resolves.toBeNull();
  });
});
