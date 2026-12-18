/**
 * 协作光标/选区工具（NA-EXT-10）：
 * - 字符偏移换算为 1 基行号/列号，越界裁剪；
 * - 远端展示优先用选区，缺行号时从正文重新派生；
 * - 过滤自己、保留服务端颜色、用户名排序。
 */
const {
  offsetToLineColumn,
  lineColumnToOffset,
  buildRemotePresence,
  buildRemoteHighlights,
  buildCursorSegments,
  hexToRgba,
} = require('../collaborationCursor');

describe('collaborationCursor', () => {
  test('offsetToLineColumn 按 1 基行号列号换算并裁剪越界值', () => {
    expect(offsetToLineColumn('abc', 0)).toEqual({line: 1, column: 1});
    expect(offsetToLineColumn('abc', 2)).toEqual({line: 1, column: 3});
    expect(offsetToLineColumn('abc\ndef', 4)).toEqual({line: 2, column: 1});
    expect(offsetToLineColumn('abc\ndef', 7)).toEqual({line: 2, column: 4});
    expect(offsetToLineColumn('abc', 99)).toEqual({line: 1, column: 4});
    expect(offsetToLineColumn('abc', -5)).toEqual({line: 1, column: 1});
    expect(offsetToLineColumn(null, 2)).toEqual({line: 1, column: 1});
  });

  test('远端协作者按选区展示选中字数并从正文派生行号', () => {
    const entries = buildRemotePresence({
      collaborators: {
        u2: {username: 'bob', color: '#123456'},
      },
      cursors: {},
      selections: {
        u2: {start: 2, end: 7},
      },
      content: '第一行\n第二行',
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      userId: 'u2',
      username: 'bob',
      color: '#123456',
      line: 2,
      column: 4,
      selectionLength: 5,
      label: '第 2 行 · 选中 5 字',
    });
  });

  test('无选区时回退到服务端上报的行列', () => {
    const entries = buildRemotePresence({
      collaborators: {u2: {username: 'bob'}},
      cursors: {u2: {position: 9, line: 3, column: 4}},
      content: 'abc',
    });

    expect(entries[0].label).toBe('第 3 行 · 第 4 列');
    expect(entries[0].selectionLength).toBe(0);
  });

  test('空选区和无光标时显示正在查看', () => {
    const entries = buildRemotePresence({
      collaborators: {u2: {username: 'bob'}},
      selections: {u2: {start: 3, end: 3}},
      content: 'abc',
    });

    expect(entries[0].label).toBe('第 1 行 · 第 4 列');
    expect(
      buildRemotePresence({collaborators: {u3: {username: 'carol'}}})[0]
        .label,
    ).toBe('正在查看');
  });

  test('过滤自己并按用户名排序，缺失颜色时按用户 ID 稳定回退', () => {
    const input = {
      collaborators: {
        u1: {username: 'alice'},
        u2: {username: 'alice'},
        u3: {username: 'bob'},
        u4: {username: 'bob'},
      },
      selfName: 'alice',
    };
    const entries = buildRemotePresence(input);
    const again = buildRemotePresence(input);

    expect(entries.map(entry => entry.username)).toEqual(['bob', 'bob']);
    expect(entries.map(entry => entry.userId)).toEqual(['u3', 'u4']);
    expect(entries[0].color).toMatch(/^#[0-9A-F]{6}$/i);
    expect(entries.map(entry => entry.color)).toEqual(
      again.map(entry => entry.color),
    );
  });

  test('行列与偏移互转：越界行到文末，越界列截到行尾', () => {
    expect(lineColumnToOffset('abc\ndef', 1, 1)).toBe(0);
    expect(lineColumnToOffset('abc\ndef', 1, 4)).toBe(3);
    expect(lineColumnToOffset('abc\ndef', 2, 2)).toBe(5);
    expect(lineColumnToOffset('abc\ndef', 9, 2)).toBe(7);
    expect(lineColumnToOffset('abc', 1, 99)).toBe(3);
  });

  test('远端光标优先生成 position 对应的高亮块，并过滤自己', () => {
    const highlights = buildRemoteHighlights({
      collaborators: {
        u1: {username: 'alice'},
        u2: {username: 'bob', color: '#123456'},
      },
      cursors: {
        u1: {position: 0},
        u2: {position: 4},
      },
      content: 'abcdef',
      selfName: 'alice',
    });

    expect(highlights).toEqual([
      {userId: 'u2', color: '#123456', start: 4, end: 5, kind: 'cursor'},
    ]);
  });

  test('无 position 时由行列派生；文末光标落到最后一个字符', () => {
    const highlights = buildRemoteHighlights({
      collaborators: {u2: {username: 'bob', color: '#123456'}},
      cursors: {u2: {line: 2, column: 2}},
      content: 'abc\ndef',
    });
    expect(highlights[0]).toMatchObject({start: 5, end: 6});

    const atEnd = buildRemoteHighlights({
      collaborators: {u2: {username: 'bob'}},
      cursors: {u2: {position: 999}},
      content: 'abc',
    });
    expect(atEnd[0]).toMatchObject({start: 2, end: 3});

    expect(
      buildRemoteHighlights({
        collaborators: {u2: {username: 'bob'}},
        cursors: {u2: {position: 1}},
        content: '',
      }),
    ).toEqual([]);
  });

  test('非空选区按 start/end 生成选区高亮，重叠按先到者裁剪', () => {
    const highlights = buildRemoteHighlights({
      collaborators: {
        u2: {username: 'bob', color: '#123456'},
        u3: {username: 'carol', color: '#654321'},
      },
      selections: {
        u2: {start: 1, end: 4},
        u3: {start: 3, end: 6},
      },
      content: 'abcdef',
    });
    expect(highlights[0]).toMatchObject({start: 1, end: 4, kind: 'selection'});
    expect(highlights[1]).toMatchObject({start: 3, end: 6, kind: 'selection'});

    const segments = buildCursorSegments('abcdef', highlights);
    expect(segments).toEqual([
      {text: 'a', highlighted: false},
      {
        text: 'bcd',
        highlighted: true,
        color: '#123456',
        kind: 'selection',
        userId: 'u2',
      },
      {
        text: 'ef',
        highlighted: true,
        color: '#654321',
        kind: 'selection',
        userId: 'u3',
      },
    ]);
  });

  test('hexToRgba 支持 3/6 位色并回退默认色', () => {
    expect(hexToRgba('#123456', 0.5)).toBe('rgba(18, 52, 86, 0.5)');
    expect(hexToRgba('#abc', 0.25)).toBe('rgba(170, 187, 204, 0.25)');
    expect(hexToRgba('not-a-color', 0.3)).toBe('rgba(255, 107, 107, 0.3)');
  });
});
