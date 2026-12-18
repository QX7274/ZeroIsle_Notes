/**
 * Edit history（撤销/重做）纯状态机。
 *
 * 语义：
 * - 连续输入按 coalesceMs 合并为一次撤销点（只在停顿后的第一次修改前压栈）；
 * - undo/redo 后下一次输入会开启新的历史段；
 * - limit 防止大文档编辑时无限增长；
 * - replace 用于保存后的规范化回写（加 block id），不产生新的撤销点。
 */
export const DEFAULT_HISTORY_LIMIT = 50;
export const DEFAULT_COALESCE_MS = 700;

export const createEditHistory = ({
  limit = DEFAULT_HISTORY_LIMIT,
  coalesceMs = DEFAULT_COALESCE_MS,
} = {}) => {
  let current = '';
  let lastChangeAt = 0;
  let undoStack = [];
  let redoStack = [];

  const normalize = value => String(value == null ? '' : value);

  const pushUndo = value => {
    undoStack.push(value);
    if (undoStack.length > limit) {
      undoStack.splice(0, undoStack.length - limit);
    }
  };

  return {
    reset(value) {
      current = normalize(value);
      lastChangeAt = 0;
      undoStack = [];
      redoStack = [];
    },

    replace(value) {
      current = normalize(value);
      lastChangeAt = 0;
    },

    record(value, now = Date.now()) {
      const next = normalize(value);
      if (next === current) {
        return false;
      }
      const shouldSnapshot =
        undoStack.length === 0 || now - lastChangeAt > coalesceMs;
      if (shouldSnapshot) {
        pushUndo(current);
        redoStack = [];
      }
      current = next;
      lastChangeAt = now;
      return true;
    },

    undo() {
      if (undoStack.length === 0) {
        return null;
      }
      redoStack.push(current);
      current = undoStack.pop();
      lastChangeAt = 0;
      return current;
    },

    redo() {
      if (redoStack.length === 0) {
        return null;
      }
      pushUndo(current);
      current = redoStack.pop();
      lastChangeAt = 0;
      return current;
    },

    getValue() {
      return current;
    },

    canUndo() {
      return undoStack.length > 0;
    },

    canRedo() {
      return redoStack.length > 0;
    },

    getStacks() {
      return { undo: [...undoStack], redo: [...redoStack] };
    },
  };
};

export default createEditHistory;
