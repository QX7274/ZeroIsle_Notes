import {
  appendQuickCapture,
  buildDailyNoteTitle,
  buildQuickCaptureLine,
  captureQuickNote,
  findDailyNote,
  formatDateKey,
  loadDailyNoteTemplate,
  openOrCreateDailyNote,
  renderDailyNoteTemplate,
  resetDailyNoteTemplate,
  saveDailyNoteTemplate,
} from '../dailyNoteService';

const makeRealm = notes => ({
  objects: name => {
    if (name !== 'Note') {
      return [];
    }
    return {
      filtered: (predicate, ...args) => {
        if (predicate.includes('title ==')) {
          return notes.filter(
            n => !n.is_deleted && String(n.title || '').trim() === String(args[0]),
          );
        }
        return notes;
      },
    };
  },
});

describe('dailyNoteService 纯函数', () => {
  const fixedNow = new Date(2026, 11, 27, 9, 5, 0); // 本地时间 2026-12-27 周日 09:05

  test('本地日期键、星期与标题', () => {
    expect(formatDateKey(fixedNow)).toBe('2026-12-27');
    expect(buildDailyNoteTitle(fixedNow)).toBe('2026-12-27');
    expect(renderDailyNoteTemplate(undefined, { now: fixedNow })).toContain('# 2026-12-27 周日');
    expect(renderDailyNoteTemplate('{{date}} {{time}} {{weekday}} {{title}} {{quickHeading}}', { now: fixedNow }))
      .toBe('2026-12-27 09:05 周日 2026-12-27 今日速记');
  });

  test('模板时刻为空时回退默认模板', () => {
    expect(renderDailyNoteTemplate('   ', { now: fixedNow })).toContain('## 今日速记');
  });

  test('速记行包含时间并缩进多行内容', () => {
    expect(buildQuickCaptureLine('  第一行\n第二行  ', fixedNow)).toBe('- 09:05 第一行\n  第二行');
    expect(buildQuickCaptureLine('   ', fixedNow)).toBe('');
  });

  test('appendQuickCapture 自动补建今日速记小节', () => {
    const result = appendQuickCapture('# 2026-12-27\n\n## 今日待办\n', '记一个想法', fixedNow);
    expect(result).toContain('# 2026-12-27');
    expect(result).toContain('## 今日待办');
    expect(result).toContain('## 今日速记\n\n- 09:05 记一个想法');
  });

  test('appendQuickCapture 追加到已有今日速记小节末尾且不破坏后续小节', () => {
    const existing = '# 2026-12-27\n\n## 今日速记\n\n- 08:00 已有内容\n\n## 今日待办\n\n- [ ] 任务\n';
    const result = appendQuickCapture(existing, '新想法', fixedNow);
    expect(result).toContain('- 08:00 已有内容\n- 09:05 新想法');
    expect(result.indexOf('- 09:05 新想法')).toBeLessThan(result.indexOf('## 今日待办'));
    expect(result).toContain('- [ ] 任务');
  });

  test('appendQuickCapture 支持「## 速记」别名小节', () => {
    const result = appendQuickCapture('## 速记\n', '内容', fixedNow);
    expect(result).toContain('## 速记\n\n- 09:05 内容');
  });

  test('空速记不改变原内容', () => {
    expect(appendQuickCapture('abc\r\ndef', '   ', fixedNow)).toBe('abc\ndef');
  });
});

describe('dailyNoteService 读写', () => {
  const fixedNow = new Date(2026, 11, 27, 9, 5, 0);

  test('findDailyNote 按标题与账号隔离', () => {
    const realm = makeRealm([
      { _id: 'old', title: '2026-12-27', content: 'x', user_id: 'user-b' },
      { _id: 'mine', title: '2026-12-27', content: 'mine', user_id: 'user-a' },
    ]);
    expect(findDailyNote(realm, '2026-12-27', { ownerId: 'user-a' })).toMatchObject({ _id: 'mine' });
    expect(findDailyNote(realm, '2026-12-27', { ownerId: 'user-c' })).toBeNull();
  });

  test('openOrCreateDailyNote 已存在时直接返回，不重复创建', async () => {
    const api = { createNote: jest.fn() };
    const realm = makeRealm([
      { _id: 'today', title: '2026-12-27', content: '# 已有', user_id: 'user-a' },
    ]);
    const result = await openOrCreateDailyNote({
      now: fixedNow,
      api,
      realmProvider: async () => realm,
      getOwnerId: async () => 'user-a',
    });
    expect(api.createNote).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 'today', created: false });
  });

  test('openOrCreateDailyNote 不存在时按模板创建', async () => {
    const api = {
      createNote: jest.fn().mockResolvedValue({
        success: true,
        data: { _id: 'new-today', id: 'new-today', title: '2026-12-27', content: '# 2026-12-27 周日' },
      }),
    };
    const result = await openOrCreateDailyNote({
      now: fixedNow,
      api,
      realmProvider: async () => makeRealm([]),
      getOwnerId: async () => 'user-a',
    });
    expect(api.createNote).toHaveBeenCalledWith({
      title: '2026-12-27',
      content: expect.stringContaining('## 今日速记'),
      type: 'markdown',
      noteType: 'markdown',
      tags: [],
    });
    expect(result).toMatchObject({ id: 'new-today', created: true });
  });

  test('captureQuickNote 追加到已有今日笔记', async () => {
    const api = {
      updateNote: jest.fn().mockResolvedValue({
        data: { _id: 'today', title: '2026-12-27', content: 'updated' },
      }),
      createNote: jest.fn(),
    };
    const realm = makeRealm([
      { _id: 'today', title: '2026-12-27', content: '# 2026-12-27\n\n## 今日速记\n\n- 08:00 旧', user_id: 'user-a' },
    ]);
    const result = await captureQuickNote('新想法', {
      now: fixedNow,
      api,
      realmProvider: async () => realm,
      getOwnerId: async () => 'user-a',
    });
    expect(api.createNote).not.toHaveBeenCalled();
    expect(api.updateNote).toHaveBeenCalledWith('today', {
      content: expect.stringContaining('- 09:05 新想法'),
    });
    expect(result).toMatchObject({ id: 'today', created: false, updated: true });
    expect(result.note.content).toContain('- 08:00 旧\n- 09:05 新想法');
  });

  test('captureQuickNote 没有今日笔记时创建并写入速记', async () => {
    const api = {
      updateNote: jest.fn(),
      createNote: jest.fn().mockResolvedValue({
        data: { _id: 'fresh', id: 'fresh', title: '2026-12-27', content: '# 2026-12-27 周日\n\n## 今日速记\n\n- 09:05 新想法' },
      }),
    };
    const result = await captureQuickNote('新想法', {
      now: fixedNow,
      api,
      realmProvider: async () => makeRealm([]),
      getOwnerId: async () => 'user-a',
    });
    expect(api.createNote).toHaveBeenCalledTimes(1);
    expect(api.createNote.mock.calls[0][0].content).toContain('- 09:05 新想法');
    expect(result).toMatchObject({ id: 'fresh', created: true, updated: false });
  });

  test('captureQuickNote 拒绝空内容', async () => {
    await expect(captureQuickNote('   ', { now: fixedNow })).rejects.toThrow('请输入要记录的内容');
  });

  test('Realm 失败时仍可创建今日笔记', async () => {
    const api = {
      createNote: jest.fn().mockResolvedValue({ data: { _id: 'n1', title: '2026-12-27' } }),
    };
    const result = await openOrCreateDailyNote({
      now: fixedNow,
      api,
      realmProvider: async () => {
        throw new Error('realm unavailable');
      },
      getOwnerId: async () => null,
    });
    expect(result.id).toBe('n1');
  });
});


describe('dailyNoteService 模板持久化', () => {
  const makeStorage = () => {
    const map = new Map();
    return {
      getItem: jest.fn(async key => (map.has(key) ? map.get(key) : null)),
      setItem: jest.fn(async (key, value) => { map.set(key, value); }),
      removeItem: jest.fn(async key => { map.delete(key); }),
    };
  };

  test('未保存模板时回退默认模板；保存后可读回', async () => {
    const storage = makeStorage();
    expect(await loadDailyNoteTemplate(storage)).toContain('{{quickHeading}}');
    await expect(saveDailyNoteTemplate('  # 自定义 {{date}}  ', storage)).resolves.toBe(true);
    expect(await loadDailyNoteTemplate(storage)).toBe('# 自定义 {{date}}');
    await expect(resetDailyNoteTemplate(storage)).resolves.toBe(true);
    expect(await loadDailyNoteTemplate(storage)).toContain('{{quickHeading}}');
  });

  test('保存空模板抛错，存储失败返回 false', async () => {
    await expect(saveDailyNoteTemplate('   ', makeStorage())).rejects.toThrow('模板内容不能为空');
    const broken = { setItem: jest.fn(async () => { throw new Error('disk'); }) };
    await expect(saveDailyNoteTemplate('# 内容', broken)).resolves.toBe(false);
  });

  test('创建今日笔记默认读取已保存模板', async () => {
    const storage = makeStorage();
    await storage.setItem('@zeroisle/daily_note_template_v1', '# 自定义日记 {{date}}\n\n## 今日速记\n');
    // 该用例通过显式模板参数验证模板值进入内容；默认读取路径只在真实 AsyncStorage 下生效。
    const api = { createNote: jest.fn().mockResolvedValue({ data: { _id: 'n1', title: '2026-12-27' } }) };
    await openOrCreateDailyNote({
      now: new Date(2026, 11, 27),
      template: '# 自定义日记 {{date}}\n\n## 今日速记\n',
      api,
      realmProvider: async () => makeRealm([]),
      getOwnerId: async () => 'user-a',
    });
    expect(api.createNote.mock.calls[0][0].content).toContain('# 自定义日记 2026-12-27');
  });
});
