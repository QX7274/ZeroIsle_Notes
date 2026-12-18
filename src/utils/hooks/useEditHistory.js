/**
 * React 绑定：把 createEditHistory 状态机接到组件 state。
 *
 * 返回值中的 change/undo/redo/reset/replace 全部保持稳定 identity，
 * 可直接进入 useCallback/useEffect 依赖。
 */
import { useCallback, useRef, useState } from 'react';
import { createEditHistory } from '../../services/notes/editHistory';

export const useEditHistory = (initialValue = '', options = {}) => {
  const historyRef = useRef(null);
  if (!historyRef.current) {
    historyRef.current = createEditHistory(options);
    historyRef.current.reset(initialValue);
  }

  const [value, setValue] = useState(initialValue);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const syncAvailability = useCallback(() => {
    setCanUndo(historyRef.current.canUndo());
    setCanRedo(historyRef.current.canRedo());
  }, []);

  const change = useCallback(
    nextValue => {
      const normalized = String(nextValue == null ? '' : nextValue);
      historyRef.current.record(normalized);
      setValue(normalized);
      syncAvailability();
    },
    [syncAvailability],
  );

  const replace = useCallback(nextValue => {
    const normalized = String(nextValue == null ? '' : nextValue);
    historyRef.current.replace(normalized);
    setValue(normalized);
  }, []);

  const reset = useCallback(
    nextValue => {
      const normalized = String(nextValue == null ? '' : nextValue);
      historyRef.current.reset(normalized);
      setValue(normalized);
      syncAvailability();
    },
    [syncAvailability],
  );

  const undo = useCallback(() => {
    const next = historyRef.current.undo();
    if (next == null) {
      return null;
    }
    setValue(next);
    syncAvailability();
    return next;
  }, [syncAvailability]);

  const redo = useCallback(() => {
    const next = historyRef.current.redo();
    if (next == null) {
      return null;
    }
    setValue(next);
    syncAvailability();
    return next;
  }, [syncAvailability]);

  return {
    value,
    change,
    replace,
    reset,
    undo,
    redo,
    canUndo,
    canRedo,
  };
};

export default useEditHistory;
