const {
  applyMarkdownListContinuation,
  normalizeOpenableMarkdownLink,
  toggleMarkdownTask,
} = require('../markdownEditing');

describe('markdownEditing', () => {
  describe('toggleMarkdownTask', () => {
    const content = [
      '# 今日待办',
      '- [ ] 写周报',
      '- [x] 发邮件',
      '* [X] 老格式任务',
      '  + [ ] 缩进任务',
      '- 普通列表',
    ].join('\n');

    test('勾选/取消勾选只改目标行，其余行原样保留', () => {
      const checked = toggleMarkdownTask(content, 'task-1', true);
      expect(checked.split('\n')[1]).toBe('- [x] 写周报');
      expect(checked.split('\n').filter((line, index) => index !== 1)).toEqual(
        content.split('\n').filter((line, index) => index !== 1),
      );

      const unchecked = toggleMarkdownTask(checked, 'task-2', false);
      expect(unchecked.split('\n')[2]).toBe('- [ ] 发邮件');
      expect(unchecked.split('\n')[3]).toBe('* [X] 老格式任务');
    });

    test('支持 * / +、大写 X 与缩进任务，编号按出现顺序', () => {
      const result = toggleMarkdownTask(content, 'task-3', false);
      expect(result.split('\n')[3]).toBe('* [ ] 老格式任务');
      const indented = toggleMarkdownTask(content, 'task-4', true);
      expect(indented.split('\n')[4]).toBe('  + [x] 缩进任务');
    });

    test('非法或越界 taskId 原样返回', () => {
      expect(toggleMarkdownTask(content, 'task-99', true)).toBe(content);
      expect(toggleMarkdownTask(content, 'bad', true)).toBe(content);
      expect(toggleMarkdownTask(undefined, 'task-1', true)).toBeUndefined();
    });
  });

  describe('applyMarkdownListContinuation', () => {
    test('无序列表回车续写相同项目符号并保留缩进', () => {
      const previous = '  - 第一项';
      const result = applyMarkdownListContinuation(previous, `${previous}\n`);
      expect(result).toEqual({
        content: '  - 第一项\n  - ',
        selection: '  - 第一项\n  - '.length,
      });
    });

    test('* / + 列表保持各自符号', () => {
      expect(applyMarkdownListContinuation('* a', '* a\n').content).toBe('* a\n* ');
      expect(applyMarkdownListContinuation('+ a', '+ a\n').content).toBe('+ a\n+ ');
    });

    test('有序列表递增序号并保留分隔符', () => {
      expect(applyMarkdownListContinuation('1. 一', '1. 一\n').content).toBe(
        '1. 一\n2. ',
      );
      expect(applyMarkdownListContinuation('9. 九', '9. 九\n').content).toBe(
        '9. 九\n10. ',
      );
      expect(applyMarkdownListContinuation('3) 三', '3) 三\n').content).toBe(
        '3) 三\n4) ',
      );
    });

    test('任务列表回车续写未勾选任务', () => {
      const result = applyMarkdownListContinuation('- [x] 完成', '- [x] 完成\n');
      expect(result.content).toBe('- [x] 完成\n- [ ] ');
    });

    test('引用回车续写 > 前缀', () => {
      const result = applyMarkdownListContinuation('> 引用', '> 引用\n');
      expect(result.content).toBe('> 引用\n> ');
    });

    test('空列表项回车退出列表（移除标记），保持前置行', () => {
      expect(applyMarkdownListContinuation('- ', '- \n')).toEqual({
        content: '',
        selection: 0,
      });
      expect(applyMarkdownListContinuation('- [ ] ', '- [ ] \n')).toEqual({
        content: '',
        selection: 0,
      });
      expect(applyMarkdownListContinuation('上文\n- ', '上文\n- \n')).toEqual({
        content: '上文\n',
        selection: '上文\n'.length,
      });
      expect(
        applyMarkdownListContinuation('上文\n1. ', '上文\n1. \n'),
      ).toEqual({
        content: '上文\n',
        selection: '上文\n'.length,
      });
    });

    test('代码围栏内不续写列表；非单字符换行/非列表行不改写', () => {
      expect(
        applyMarkdownListContinuation('- a\n```\n- x', '- a\n```\n- x\n'),
      ).toBeNull();
      expect(applyMarkdownListContinuation('普通文本', '普通文本\n')).toBeNull();
      // 粘贴多行不是单字符换行
      expect(applyMarkdownListContinuation('- a', '- a\nb')).toBeNull();
      // 删除字符不处理
      expect(applyMarkdownListContinuation('- ab', '- a')).toBeNull();
      // 非换行插入不处理
      expect(applyMarkdownListContinuation('- a', '- ab')).toBeNull();
    });

    test('在行中间换行时只给新行加标记，保留后半行文本', () => {
      const result = applyMarkdownListContinuation('- ab', '- a\nb');
      expect(result).toEqual({
        content: '- a\n- b',
        selection: '- a\n- '.length,
      });
    });
  });

  describe('normalizeOpenableMarkdownLink', () => {
    test('允许 http/https/mailto 并去除首尾空白', () => {
      expect(normalizeOpenableMarkdownLink(' https://example.com/a?b=1 ')).toBe(
        'https://example.com/a?b=1',
      );
      expect(normalizeOpenableMarkdownLink('http://example.com')).toBe(
        'http://example.com',
      );
      expect(normalizeOpenableMarkdownLink('mailto:a@example.com')).toBe(
        'mailto:a@example.com',
      );
      expect(normalizeOpenableMarkdownLink('HTTPS://EXAMPLE.COM')).toBe(
        'HTTPS://EXAMPLE.COM',
      );
    });

    test('拒绝危险/相对/空链接', () => {
      expect(normalizeOpenableMarkdownLink(['java', 'script:alert(1)'].join(''))).toBeNull();
      expect(normalizeOpenableMarkdownLink('file:///etc/passwd')).toBeNull();
      expect(normalizeOpenableMarkdownLink('data:text/html,x')).toBeNull();
      expect(normalizeOpenableMarkdownLink('/relative/path')).toBeNull();
      expect(normalizeOpenableMarkdownLink('example.com')).toBeNull();
      expect(normalizeOpenableMarkdownLink('')).toBeNull();
      expect(normalizeOpenableMarkdownLink(null)).toBeNull();
    });
  });
});
