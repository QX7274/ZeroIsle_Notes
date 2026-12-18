/**
 * 自动保存定时器（NA-STACK-08）。
 *
 * 三个画布/卡片编辑器原先各自复制同一段 setTimeout 逻辑，静态契约测试只能
 * 断言源码字符串，无法证明开关真的生效。抽成 hook 后可以直接用假定时器
 * 验证：enabled=false 不排程，enabled=true 在延迟后只触发一次，依赖变化
 * 会重置计时，卸载会清理。
 */
import { useEffect, useRef } from 'react';

export const AUTO_SAVE_DELAY_MS = 3000;

export function useAutoSaveTimer({
  enabled,
  hasUnsavedChanges,
  noteId,
  ready = true,
  onAutoSave,
  delayMs = AUTO_SAVE_DELAY_MS,
}) {
  const timerRef = useRef(null);
  const callbackRef = useRef(onAutoSave);

  useEffect(() => {
    callbackRef.current = onAutoSave;
  }, [onAutoSave]);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!enabled || !hasUnsavedChanges || !noteId || !ready) {
      return undefined;
    }

    const delay = Number.isFinite(Number(delayMs)) && Number(delayMs) >= 0
      ? Number(delayMs)
      : AUTO_SAVE_DELAY_MS;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const callback = callbackRef.current;
      if (typeof callback === 'function') {
        callback();
      }
    }, delay);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [enabled, hasUnsavedChanges, noteId, ready, delayMs]);

  return timerRef;
}

export default useAutoSaveTimer;
