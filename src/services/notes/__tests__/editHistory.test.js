/**
 * 编辑器撤销/重做状态机。
 */
const { createEditHistory } = require('../editHistory');

describe('createEditHistory', () => {
  test('连续输入合并为一个撤销点，撤销回到输入前', () => {
    const history = createEditHistory({ coalesceMs: 700 });
    history.reset('A');

    expect(history.record('AB', 1000)).toBe(true);
    expect(history.record('ABC', 1200)).toBe(true);
    expect(history.canUndo()).toBe(true);

    expect(history.undo()).toBe('A');
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);
    expect(history.redo()).toBe('ABC');
  });

  test('停顿超过合并窗口后产生新的撤销点', () => {
    const history = createEditHistory({ coalesceMs: 700 });
    history.reset('A');
    history.record('AB', 1000);
    history.record('AB+', 2000);

    expect(history.undo()).toBe('AB');
    expect(history.undo()).toBe('A');
  });

  test('撤销后输入会清空重做栈', () => {
    const history = createEditHistory({ coalesceMs: 700 });
    history.reset('A');
    history.record('AB', 1000);
    expect(history.undo()).toBe('A');
    expect(history.canRedo()).toBe(true);

    history.record('AX', 100000);
    expect(history.canRedo()).toBe(false);
    expect(history.redo()).toBeNull();
  });

  test('历史条数受 limit 限制，保留最近的撤销点', () => {
    const history = createEditHistory({ coalesceMs: 0, limit: 2 });
    history.reset('A');
    history.record('B', 1);
    history.record('C', 2);
    history.record('D', 3);

    expect(history.getStacks().undo).toEqual(['B', 'C']);
    expect(history.undo()).toBe('C');
  });

  test('replace 用于保存后的规范化回写，不产生撤销点', () => {
    const history = createEditHistory({ coalesceMs: 700 });
    history.reset('A');
    history.record('AB ^block1', 1000);
    history.replace('AB ^block1');
    expect(history.canUndo()).toBe(true);
    expect(history.undo()).toBe('A');
  });

  test('reset 清空历史并以新内容为基线', () => {
    const history = createEditHistory({ coalesceMs: 700 });
    history.reset('A');
    history.record('AB', 1000);
    history.reset('版本恢复内容');

    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);
    expect(history.getValue()).toBe('版本恢复内容');
  });
});
