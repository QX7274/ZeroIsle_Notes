import {
  BUILT_IN_COMMANDS,
  COMMAND_CATEGORIES,
  filterCommands,
  findCommandById,
} from '../commandRegistry';
import {
  RECENT_COMMANDS_STORAGE_KEY,
  clearRecentCommandIds,
  loadRecentCommandIds,
  recordRecentCommandId,
} from '../commandHistory';

const fakeStorage = () => {
  const map = new Map();
  return {
    getItem: jest.fn(async key => (map.has(key) ? map.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      map.set(key, value);
    }),
    removeItem: jest.fn(async key => {
      map.delete(key);
    }),
  };
};

describe('commandRegistry', () => {
  test('内置命令 id 唯一、字段完整且覆盖核心入口', () => {
    const ids = BUILT_IN_COMMANDS.map(item => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const handlerNames = BUILT_IN_COMMANDS.filter(item => item.action.type === 'handler').map(
      item => item.action.handler,
    );
    expect(handlerNames).toEqual(
      expect.arrayContaining([
        'createTextNote',
        'createHandwrittenNote',
        'openTemplatePicker',
        'openDailyNote',
        'openQuickCapture',
        'createCanvas',
      ]),
    );
    BUILT_IN_COMMANDS.forEach(item => {
      expect(item.title).toBeTruthy();
      expect(item.icon).toBeTruthy();
      expect(COMMAND_CATEGORIES[item.category]).toBeTruthy();
      expect(item.action && item.action.type).toBeTruthy();
    });
  });

  test('空查询按注册顺序返回全部命令', () => {
    const results = filterCommands(BUILT_IN_COMMANDS, '');
    expect(results).toHaveLength(BUILT_IN_COMMANDS.length);
    expect(results[0].id).toBe('create-text-note');
  });

  test('中文标题、英文关键词与多词 AND 查询', () => {
    expect(filterCommands(BUILT_IN_COMMANDS, '今日笔记')[0].id).toBe('open-daily-note');
    expect(filterCommands(BUILT_IN_COMMANDS, 'backup').map(item => item.id)).toContain(
      'settings-backup',
    );
    const results = filterCommands(BUILT_IN_COMMANDS, '新建 模板');
    expect(results[0].id).toBe('create-from-template');
    expect(filterCommands(BUILT_IN_COMMANDS, '不存在的命令')).toEqual([]);
  });

  test('前缀命中排在正文/关键词命中之前', () => {
    const results = filterCommands(BUILT_IN_COMMANDS, '主题');
    expect(results[0].id).toBe('settings-theme');
  });

  test('findCommandById 查找与未知 id', () => {
    expect(findCommandById('open-trash')).toMatchObject({ action: { route: 'Trash' } });
    expect(findCommandById('missing')).toBeNull();
  });
});

describe('commandHistory', () => {
  test('记录、去重、置顶并限制数量', async () => {
    const storage = fakeStorage();
    await recordRecentCommandId('a', storage);
    await recordRecentCommandId('b', storage);
    await recordRecentCommandId('a', storage);
    expect(await loadRecentCommandIds(storage)).toEqual(['a', 'b']);
    expect(storage.setItem).toHaveBeenCalledWith(
      RECENT_COMMANDS_STORAGE_KEY,
      JSON.stringify(['a', 'b']),
    );
  });

  test('超过上限时截断；损坏数据安全降级', async () => {
    const storage = fakeStorage();
    for (let i = 0; i < 8; i += 1) {
      await recordRecentCommandId(`cmd-${i}`, storage);
    }
    const loaded = await loadRecentCommandIds(storage);
    expect(loaded).toHaveLength(6);
    expect(loaded[0]).toBe('cmd-7');

    await storage.setItem(RECENT_COMMANDS_STORAGE_KEY, '{bad json');
    expect(await loadRecentCommandIds(storage)).toEqual([]);
  });

  test('存储异常不抛出，返回可用默认值', async () => {
    const broken = {
      getItem: jest.fn(async () => {
        throw new Error('storage down');
      }),
      setItem: jest.fn(async () => {
        throw new Error('storage down');
      }),
      removeItem: jest.fn(async () => {
        throw new Error('storage down');
      }),
    };
    expect(await loadRecentCommandIds(broken)).toEqual([]);
    expect(await recordRecentCommandId('x', broken)).toEqual(['x']);
    expect(await clearRecentCommandIds(broken)).toBe(false);
  });

  test('清除最近记录', async () => {
    const storage = fakeStorage();
    await recordRecentCommandId('a', storage);
    expect(await clearRecentCommandIds(storage)).toBe(true);
    expect(await loadRecentCommandIds(storage)).toEqual([]);
  });
});
