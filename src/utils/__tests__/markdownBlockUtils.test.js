/**
 * 块引用索引（NA-EDIT-04）。
 *
 * 历史缺陷：保存时把 `^xxxxxx` 追到每一行正文里，块 ID 会写进用户可见内容，
 * 且随保存漂移。现在改为派生索引，本文件锁定：
 * 1. 正文永远不被改写，旧显式标记只作为兼容输入；
 * 2. 相同正文 + 相同笔记得到稳定 id，不同笔记/重复行得到不同 id；
 * 3. 空行与代码块不产生块。
 */
const {
  buildBlockIndex,
  findBlockById,
  stripBlockMarker,
} = require('../markdownBlockUtils');

describe('markdownBlockUtils 派生块索引', () => {
  test('不为正文追加块 ID，返回内容保持原样', () => {
    const markdown = '# 标题\n\n第一段\n第二段';
    const blocks = buildBlockIndex(markdown, 'note-1');

    expect(blocks.map(block => block.content)).toEqual(['# 标题', '第一段', '第二段']);
    // 返回的块内容里不能出现历史 `^id` 标记
    blocks.forEach(block => expect(block.content).not.toMatch(/\^[A-Za-z0-9]+$/));
    // 原字符串不被修改（纯函数）
    expect(markdown).toBe('# 标题\n\n第一段\n第二段');
  });

  test('同一笔记的同一正文得到稳定块 ID', () => {
    const first = buildBlockIndex('第一段\n第二段', 'note-1');
    const second = buildBlockIndex('第一段\n第二段', 'note-1');

    expect(second.map(block => block.id)).toEqual(first.map(block => block.id));
    expect(first[0].id).toMatch(/^[a-z0-9]{6}$/);
  });

  test('相同正文在不同笔记中 id 不同', () => {
    const a = buildBlockIndex('重复的句子', 'note-a')[0];
    const b = buildBlockIndex('重复的句子', 'note-b')[0];

    expect(a.id).not.toBe(b.id);
  });

  test('同一正文里重复出现的行得到不同 id，且后续行仍能找到', () => {
    const blocks = buildBlockIndex('同样一行\n中间\n同样一行', 'note-1');

    expect(blocks).toHaveLength(3);
    expect(blocks[0].id).not.toBe(blocks[2].id);
    expect(findBlockById('同样一行\n中间\n同样一行', 'note-1', blocks[2].id)).toMatchObject({
      content: '同样一行',
      lineIndex: 2,
    });
  });

  test('空行与代码块内的行不产生块', () => {
    const markdown = [
      '正文一',
      '',
      '```js',
      'const hidden = true;',
      '```',
      '正文二',
    ].join('\n');

    const blocks = buildBlockIndex(markdown, 'note-1');
    expect(blocks.map(block => block.content)).toEqual(['正文一', '正文二']);
  });

  test('兼容旧笔记的显式 ^id：沿用标记、展示内容去掉标记', () => {
    const blocks = buildBlockIndex('旧段落 ^abc123\n正常段落', 'note-1');

    expect(blocks[0]).toEqual({id: 'abc123', content: '旧段落', lineIndex: 0});
    expect(stripBlockMarker('旧段落 ^abc123')).toBe('旧段落');
    expect(stripBlockMarker('没有标记的段落')).toBe('没有标记的段落');
  });

  test('空正文 / 非字符串输入返回空索引', () => {
    expect(buildBlockIndex('', 'note-1')).toEqual([]);
    expect(buildBlockIndex(null, 'note-1')).toEqual([]);
    expect(buildBlockIndex(undefined, 'note-1')).toEqual([]);
    expect(buildBlockIndex(42, 'note-1')).toEqual([]);
  });

  test('findBlockById 找不到时返回 null，空 id 直接短路', () => {
    expect(findBlockById('正文', 'note-1', 'not-exist')).toBeNull();
    expect(findBlockById('正文', 'note-1', '')).toBeNull();
  });
});
