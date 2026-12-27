import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import CommandPalette from './CommandPalette';
import { BUILT_IN_COMMANDS } from '../../services/commands/commandRegistry';
import {
  buildCustomPaletteCommands,
  loadCustomCommandRecords,
} from '../../services/commands/customCommands';
import {
  dispatchHomeCommand,
  subscribeOpenCommandPalette,
} from '../../services/commands/commandBus';
import { executeCommand } from '../../services/commands/commandExecutor';
import {
  consumePendingSharedText,
  subscribeShareCapture,
} from '../../services/capture/shareCaptureService';

/**
 * 全局命令面板宿主：挂在 App 根导航容器内，任何页面通过
 * `openCommandPalette()` 都能唤起；命令列表 = 内置命令 + 用户自定义模板命令。
 */
const GlobalCommandPaletteHost = ({ loadCustom = loadCustomCommandRecords }) => {
  const [visible, setVisible] = useState(false);
  const [commands, setCommands] = useState(BUILT_IN_COMMANDS);

  const open = useCallback(async () => {
    setVisible(true);
    try {
      const records = await loadCustom();
      setCommands([...BUILT_IN_COMMANDS, ...buildCustomPaletteCommands(records)]);
    } catch (error) {
      setCommands(BUILT_IN_COMMANDS);
    }
  }, [loadCustom]);

  useEffect(
    () =>
      subscribeOpenCommandPalette(() => {
        open();
      }),
    [open],
  );

  // 系统分享文本（Android ACTION_SEND）→ 预填闪念速记；重复事件 2 秒内去重。
  const lastSharedRef = useRef({ text: '', at: 0 });
  useEffect(() => {
    let active = true;
    const handleSharedText = text => {
      if (!active || !text) {
        return;
      }
      const now = Date.now();
      if (lastSharedRef.current.text === text && now - lastSharedRef.current.at < 2000) {
        return;
      }
      lastSharedRef.current = { text, at: now };
      dispatchHomeCommand({
        type: 'handler',
        handler: 'openQuickCapture',
        initialText: text,
      });
    };
    consumePendingSharedText().then(handleSharedText).catch(() => {});
    const unsubscribe = subscribeShareCapture(handleSharedText);
    let appStateSub = null;
    try {
      if (AppState && typeof AppState.addEventListener === 'function') {
        appStateSub = AppState.addEventListener('change', nextState => {
          if (nextState === 'active') {
            consumePendingSharedText().then(handleSharedText).catch(() => {});
          }
        });
      }
    } catch (error) {
      appStateSub = null;
    }
    return () => {
      active = false;
      unsubscribe();
      if (appStateSub && typeof appStateSub.remove === 'function') {
        appStateSub.remove();
      }
    };
  }, []);

  const handleExecute = useCallback(command => {
    Promise.resolve()
      .then(() => executeCommand(command))
      .catch(error => {
        Alert.alert('命令执行失败', error?.message || '请稍后重试');
      });
  }, []);

  if (!visible) {
    return null;
  }

  return (
    <CommandPalette
      visible
      onClose={() => setVisible(false)}
      commands={commands}
      onExecute={handleExecute}
    />
  );
};

export default GlobalCommandPaletteHost;
