import { useEffect } from 'react';
import { InteractionManager } from 'react-native';
import { ensureSearchIndexHealthy } from '../../services/search/searchIndexMaintenanceService';

/**
 * 应用启动后的空闲维护任务：检查 SearchIndex 覆盖率，必要时在后台重建。
 * 不渲染 UI、不阻塞启动，也不抛出错误（失败由节流标记避免反复重试）。
 */
const SearchIndexMaintenanceGate = ({ ensure = ensureSearchIndexHealthy, delayMs = 1500 }) => {
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    const schedule = () => {
      if (cancelled) {
        return;
      }
      timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        Promise.resolve()
          .then(() => ensure())
          .catch(() => {});
      }, delayMs);
    };

    if (InteractionManager && typeof InteractionManager.runAfterInteractions === 'function') {
      try {
        const task = InteractionManager.runAfterInteractions(schedule);
        return () => {
          cancelled = true;
          if (task && typeof task.cancel === 'function') {
            try {
              task.cancel();
            } catch (error) {
              // 忽略取消任务异常。
            }
          }
          if (timer) {
            clearTimeout(timer);
          }
        };
      } catch (error) {
        schedule();
        return () => {
          cancelled = true;
          if (timer) {
            clearTimeout(timer);
          }
        };
      }
    }

    schedule();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [ensure, delayMs]);

  return null;
};

export default SearchIndexMaintenanceGate;
