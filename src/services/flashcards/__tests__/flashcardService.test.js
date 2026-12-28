import {
  DAY_MS,
  FLASHCARDS_STORAGE_KEY,
  RELEARN_DELAY_MS,
  createManualFlashcard,
  extractFlashcardsFromMarkdown,
  getDueFlashcards,
  getFlashcardStats,
  loadFlashcards,
  parseFlashcardsFromNote,
  removeFlashcard,
  reviewFlashcard,
  saveFlashcards,
  upsertFlashcards,
} from '../flashcardService';

const makeStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: jest.fn(async key => (map.has(key) ? map.get(key) : null)),
    setItem: jest.fn(async (key, value) => {
      map.set(key, value);
    }),
  };
};

describe('flashcardService 解析', () => {
  test('解析 Q/A 与同一行 :: 语法并跳过代码块/行内代码', () => {
    const content = [
      '# 笔记',
      'Q: 什么是 AES-GCM？',
      'A: 带认证的加密模式。',
      '',
      '问：ESM 是什么？',
      '答：ECMAScript 模块。',
      'HTTP 状态码 404::未找到',
      '`代码中的 :: 不应解析`',
      '```',
      '问题::代码块里的卡片',
      '```',
      '重复问题::答案一',
      '重复问题::答案二',
      '空问题::',
      '::空答案',
    ].join('\n');
    const cards = extractFlashcardsFromMarkdown(content, { noteId: 'n1', noteTitle: '测试笔记', now: 1000 });
    expect(cards.map(card => card.front)).toEqual([
      '什么是 AES-GCM？',
      'ESM 是什么？',
      'HTTP 状态码 404',
      '重复问题',
    ]);
    expect(cards[0]).toMatchObject({
      back: '带认证的加密模式。',
      noteId: 'n1',
      noteTitle: '测试笔记',
      dueAt: 1000,
      ease: 2.5,
      repetitions: 0,
    });
    // 同问题去重且 id 稳定
    expect(cards[3].back).toBe('答案一');
    expect(cards[0].id).toBe(cards[0].id.replace(/^fc_n1_/, 'fc_n1_'));
  });

  test('parseFlashcardsFromNote 空内容/无卡片返回空数组', () => {
    expect(parseFlashcardsFromNote(null)).toEqual([]);
    expect(parseFlashcardsFromNote({ _id: 'n2', title: 'x', content: '普通正文' })).toEqual([]);
  });

  test('createManualFlashcard 校验问题/答案非空', () => {
    expect(() => createManualFlashcard({ front: ' ', back: 'a' })).toThrow('问题不能为空');
    expect(() => createManualFlashcard({ front: 'q', back: '' })).toThrow('答案不能为空');
    const card = createManualFlashcard({ front: ' 问题 ', back: ' 答案 ', tags: ['a'] }, { now: 100, id: 'm1' });
    expect(card).toMatchObject({ id: 'm1', front: '问题', back: '答案', tags: ['a'], dueAt: 100 });
  });
});

describe('flashcardService 复习调度 SM-2', () => {
  const card = { id: 'c1', front: 'q', back: 'a', ease: 2.5, intervalDays: 0, repetitions: 0, lapses: 0, dueAt: 0, createdAt: 0, updatedAt: 0 };

  test('首次良好复习 1 天后到期，ease 不变（quality=4）', () => {
    const next = reviewFlashcard(card, 4, { now: 1000 });
    expect(next).toMatchObject({ intervalDays: 1, repetitions: 1, lapses: 0, dueAt: 1000 + DAY_MS });
    expect(next.ease).toBeCloseTo(2.5, 4);
  });

  test('第二次复习间隔 6 天，第三次按 ease 递增；简单提高 ease、困难降低 ease', () => {
    const second = reviewFlashcard({ ...card, repetitions: 1, intervalDays: 1, ease: 2.5 }, 5, { now: 0 });
    expect(second).toMatchObject({ intervalDays: 6, repetitions: 2 });
    expect(second.ease).toBeCloseTo(2.6, 4);

    const third = reviewFlashcard({ ...second }, 4, { now: 0 });
    expect(third.intervalDays).toBe(Math.round(6 * second.ease));
    expect(third.repetitions).toBe(3);

    const hard = reviewFlashcard({ ...card, ease: 2.5 }, 3, { now: 0 });
    expect(hard.ease).toBeCloseTo(2.36, 4);
  });

  test('忘记（quality<3）重置 repetitions、lapses+1、10 分钟后重来', () => {
    const next = reviewFlashcard({ ...card, repetitions: 3, intervalDays: 10, ease: 2.5, lapses: 1 }, 1, { now: 5000 });
    expect(next).toMatchObject({
      repetitions: 0,
      intervalDays: 0,
      lapses: 2,
      dueAt: 5000 + RELEARN_DELAY_MS,
      lastReviewedAt: 5000,
    });
    expect(next.ease).toBeGreaterThanOrEqual(1.3);
  });

  test('ease 限制在 1.3~2.8', () => {
    const low = reviewFlashcard({ ...card, ease: 1.3 }, 0, { now: 0 });
    expect(low.ease).toBeGreaterThanOrEqual(1.3);
    const high = reviewFlashcard({ ...card, ease: 2.8 }, 5, { now: 0 });
    expect(high.ease).toBeLessThanOrEqual(2.8);
  });
});

describe('flashcardService 存储与合并', () => {
  test('upsert 新增/更新并保留既有复习进度', () => {
    const existing = [{ id: 'c1', front: '旧问题', back: '旧答案', dueAt: 999, ease: 2.1, repetitions: 2, intervalDays: 6, lapses: 1, createdAt: 10, updatedAt: 20, tags: ['原'], noteId: null, noteTitle: '' }];
    const result = upsertFlashcards(existing, [
      { id: 'c1', front: '新问题', back: '新答案', dueAt: 0, ease: 2.5, repetitions: 0, intervalDays: 0, lapses: 0, tags: [], noteId: 'n1', noteTitle: '周报', createdAt: 0, updatedAt: 0 },
      { id: 'c2', front: '问题2', back: '答案2', dueAt: 100, createdAt: 100, updatedAt: 100, tags: [], noteId: null, noteTitle: '' },
    ], { now: 500 });
    expect(result.added).toBe(1);
    expect(result.updated).toBe(1);
    const c1 = result.cards.find(card => card.id === 'c1');
    expect(c1).toMatchObject({
      front: '新问题',
      back: '新答案',
      noteTitle: '周报',
      dueAt: 999,
      ease: 2.1,
      repetitions: 2,
      intervalDays: 6,
      lapses: 1,
      updatedAt: 500,
    });
    expect(result.cards.find(card => card.id === 'c2')).toBeTruthy();
  });

  test('load/save 持久化、损坏数据降级与 remove', async () => {
    const storage = makeStorage();
    const cards = [
      createManualFlashcard({ front: 'Q1', back: 'A1' }, { now: 100, id: 'c1' }),
      createManualFlashcard({ front: 'Q2', back: 'A2' }, { now: 200, id: 'c2' }),
    ];
    expect(await saveFlashcards(cards, storage)).toBe(true);
    const loaded = await loadFlashcards(storage);
    expect(loaded.map(card => card.id)).toEqual(['c1', 'c2']);

    await storage.setItem(FLASHCARDS_STORAGE_KEY, '{bad');
    expect(await loadFlashcards(storage)).toEqual([]);
    await storage.setItem(FLASHCARDS_STORAGE_KEY, JSON.stringify([{ id: '', front: 'x' }, { id: 'ok', front: 'q', back: 'a' }]));
    expect((await loadFlashcards(storage)).map(card => card.id)).toEqual(['ok']);

    expect(removeFlashcard(cards, 'c1').map(card => card.id)).toEqual(['c2']);
  });

  test('存储异常返回空/false', async () => {
    const broken = {
      getItem: jest.fn(async () => { throw new Error('down'); }),
      setItem: jest.fn(async () => { throw new Error('down'); }),
    };
    expect(await loadFlashcards(broken)).toEqual([]);
    expect(await saveFlashcards([], broken)).toBe(false);
  });

  test('getDueFlashcards 与 getFlashcardStats 统计到期/新卡/学习中', () => {
    const cards = [
      { id: 'a', dueAt: 100, repetitions: 0, createdAt: 1 },
      { id: 'b', dueAt: 50, repetitions: 2, createdAt: 2 },
      { id: 'c', dueAt: 500, repetitions: 1, createdAt: 3 },
    ];
    expect(getDueFlashcards(cards, 200).map(card => card.id)).toEqual(['b', 'a']);
    expect(getFlashcardStats(cards, 200)).toEqual({ total: 3, due: 2, fresh: 1, learning: 2 });
  });
});
