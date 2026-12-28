import {
  CUSTOM_COMMANDS_STORAGE_KEY,
  MAX_CUSTOM_COMMANDS,
  buildCustomPaletteCommands,
  loadCustomCommandRecords,
  normalizeCustomCommandInput,
  normalizeCustomTags,
  removeCustomCommandRecord,
  saveCustomCommandRecords,
  upsertCustomCommandRecord,
} from '../customCommands';

const makeStorage = () => {
  const map = new Map();
  return {
    getItem: jest.fn(async key => (map.has(key) ? map.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      map.set(key, value);
    }),
  };
};

describe('customCommands 归一化与校验', () => {
  test('标签与关键词去重、去 # 前缀并限制数量', () => {
    expect(normalizeCustomTags(' #工作，项目, 工作、学习 ')).toEqual(['工作', '项目', '学习']);
    expect(normalizeCustomTags(['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(normalizeCustomCommandInput({
      title: ' 周报 ',
      subtitle: '',
      content: '# 周报',
      tags: '工作, 周报',
      keywords: '周报, report, 周报',
    })).toEqual({
      title: '周报',
      subtitle: '自定义模板命令',
      actionType: 'template',
      query: '',
      content: '# 周报',
      tags: ['工作', '周报'],
      keywords: ['周报', 'report'],
    });
  });

  test('缺少标题或内容时抛错', () => {
    expect(() => normalizeCustomCommandInput({ title: '', content: 'x' })).toThrow('命令标题不能为空');
    expect(() => normalizeCustomCommandInput({ title: '标题', content: '   ' })).toThrow('模板内容不能为空');
    expect(() => normalizeCustomCommandInput({ title: '搜索', actionType: 'search', query: '  ' }))
      .toThrow('搜索关键词不能为空');
  });

  test('搜索动作类型归一化并生成 open-search 命令', () => {
    const normalized = normalizeCustomCommandInput({
      title: '查找周报',
      actionType: 'search',
      query: '周报 {{date}}',
      subtitle: '',
    });
    expect(normalized).toEqual({
      title: '查找周报',
      subtitle: '打开搜索：周报 {{date}}',
      actionType: 'search',
      query: '周报 {{date}}',
      content: '',
      tags: [],
      keywords: [],
    });
    const commands = buildCustomPaletteCommands([
      { id: 's1', ...normalized },
    ]);
    expect(commands[0]).toMatchObject({
      id: 'custom:s1',
      icon: 'search-outline',
      action: { type: 'open-search', query: '周报 {{date}}' },
    });
    expect(commands[0].keywords).toEqual(expect.arrayContaining(['搜索', '周报 {{date}}']));
  });
});

describe('customCommands 读写与增删改', () => {
  test('新增、更新、删除并持久化', async () => {
    const storage = makeStorage();
    let records = [];
    const created = upsertCustomCommandRecord(records, {
      title: '周报',
      content: '# 周报 {{date}}',
      tags: '工作',
    }, { now: 1700000000000, id: 'fixed-id' });
    expect(created.updated).toBe(false);
    expect(created.record.id).toBe('fixed-id');
    records = created.records;
    expect(await saveCustomCommandRecords(records, storage)).toBe(true);
    expect(await loadCustomCommandRecords(storage)).toEqual(records);

    const updated = upsertCustomCommandRecord(records, {
      title: '周报模板',
      content: '# 新周报',
    }, { id: 'fixed-id' });
    expect(updated.updated).toBe(true);
    expect(updated.records).toHaveLength(1);
    expect(updated.records[0].title).toBe('周报模板');

    const removed = removeCustomCommandRecord(updated.records, 'fixed-id');
    expect(removed).toEqual([]);
  });

  test('超过数量上限时拒绝新增', () => {
    const records = Array.from({ length: MAX_CUSTOM_COMMANDS }, (_, index) => ({
      id: `c-${index}`,
      title: `命令${index}`,
      content: 'x',
    }));
    expect(() => upsertCustomCommandRecord(records, { title: '新命令', content: 'x' }))
      .toThrow(`自定义命令最多 ${MAX_CUSTOM_COMMANDS} 条`);
  });

  test('损坏 JSON 与非法记录安全降级', async () => {
    const storage = makeStorage();
    await storage.setItem(CUSTOM_COMMANDS_STORAGE_KEY, '{bad json');
    expect(await loadCustomCommandRecords(storage)).toEqual([]);

    await storage.setItem(CUSTOM_COMMANDS_STORAGE_KEY, JSON.stringify([
      { id: 'ok', title: '合法', content: '内容' },
      { id: 'bad' },
      { title: '缺id', content: '内容' },
    ]));
    const loaded = await loadCustomCommandRecords(storage);
    expect(loaded.map(item => item.id)).toEqual(['ok']);
  });

  test('存储异常时读取返回空、保存返回 false', async () => {
    const broken = {
      getItem: jest.fn(async () => {
        throw new Error('down');
      }),
      setItem: jest.fn(async () => {
        throw new Error('down');
      }),
    };
    expect(await loadCustomCommandRecords(broken)).toEqual([]);
    expect(await saveCustomCommandRecords([], broken)).toBe(false);
  });

  test('转为命令面板命令：带自定义分类与模板动作', () => {
    const commands = buildCustomPaletteCommands([
      { id: 'a', title: '会议纪要', subtitle: '快速记录', content: '# 会议', tags: ['工作'], keywords: ['会议'] },
    ]);
    expect(commands[0]).toMatchObject({
      id: 'custom:a',
      title: '会议纪要',
      subtitle: '快速记录',
      category: 'custom',
      action: {
        type: 'create-note-from-template',
        template: { id: 'a', title: '会议纪要', content: '# 会议', tags: ['工作'] },
      },
    });
    expect(commands[0].keywords).toEqual(expect.arrayContaining(['自定义', 'custom', '会议', '工作']));
  });
});
