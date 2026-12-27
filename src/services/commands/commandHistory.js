/**
 * 命令面板最近使用记录（AsyncStorage 持久化）。
 * 存储异常时静默降级，不影响命令执行。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const RECENT_COMMANDS_STORAGE_KEY = '@zeroisle/command_palette_recent_v1';
export const MAX_RECENT_COMMANDS = 6;

const parseIds = raw => {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(item => typeof item === 'string' && item.trim())
      .slice(0, MAX_RECENT_COMMANDS);
  } catch (error) {
    return [];
  }
};

export const loadRecentCommandIds = async (storage = AsyncStorage) => {
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return [];
    }
    return parseIds(await storage.getItem(RECENT_COMMANDS_STORAGE_KEY));
  } catch (error) {
    return [];
  }
};

export const recordRecentCommandId = async (commandId, storage = AsyncStorage) => {
  const id = String(commandId || '').trim();
  if (!id) {
    return [];
  }
  try {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return [id];
    }
    const previous = parseIds(await storage.getItem(RECENT_COMMANDS_STORAGE_KEY));
    const next = [id, ...previous.filter(item => item !== id)].slice(0, MAX_RECENT_COMMANDS);
    await storage.setItem(RECENT_COMMANDS_STORAGE_KEY, JSON.stringify(next));
    return next;
  } catch (error) {
    return [id];
  }
};

export const clearRecentCommandIds = async (storage = AsyncStorage) => {
  try {
    if (storage && typeof storage.removeItem === 'function') {
      await storage.removeItem(RECENT_COMMANDS_STORAGE_KEY);
    } else if (storage && typeof storage.setItem === 'function') {
      await storage.setItem(RECENT_COMMANDS_STORAGE_KEY, '[]');
    }
    return true;
  } catch (error) {
    return false;
  }
};

export default {
  RECENT_COMMANDS_STORAGE_KEY,
  MAX_RECENT_COMMANDS,
  loadRecentCommandIds,
  recordRecentCommandId,
  clearRecentCommandIds,
};
