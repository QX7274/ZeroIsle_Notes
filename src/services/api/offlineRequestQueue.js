/**
 * 离线请求队列的统一存储。
 *
 * 背景（AUD-F-002）：
 * - 旧实现里 saveOfflineRequest / processOfflineQueue 通过 authStorage 读写，
 *   而 getOfflineQueue 直接读 Realm；authStorage 在写入失败时会返回 false（异常被吞），
 *   调用方仍提示「请求已保存」，导致请求永久丢失。
 * - 这里把读、写、追加收敛到同一组函数：原生统一走 Realm StorageItem，
 *   Web 统一走 authStorage（localStorage），任何写入失败都抛错，由调用方如实提示。
 *
 * 注意：写动作全部串行化，避免多个并发拦截器同时「读到旧队列 → 各自追加 → 后写覆盖前写」。
 */
import { Platform } from 'react-native';
import realmService from '../database/realmService';
import authStorage from '../auth/authStorage';

export const OFFLINE_QUEUE_KEY = 'offline_queue';

/** 把存储里的原始值解析成请求数组；坏数据按空队列处理，避免整个重放流程崩溃。 */
export const parseOfflineQueue = raw => {
  if (!raw) {
    return [];
  }
  if (Array.isArray(raw)) {
    return raw;
  }
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
};

const isWeb = () => Platform.OS === 'web';

/** 读取离线请求队列（原生 Realm StorageItem / Web authStorage）。 */
export const readOfflineQueue = async () => {
  if (isWeb()) {
    const raw = await authStorage.getItem(OFFLINE_QUEUE_KEY);
    return parseOfflineQueue(raw);
  }

  const realm = await realmService.getRealm();
  if (!realm) {
    return [];
  }
  const items = realm
    .objects('StorageItem')
    .filtered('key = $0', OFFLINE_QUEUE_KEY);
  return items.length > 0 ? parseOfflineQueue(items[0].value) : [];
};

/** 覆盖写入离线请求队列；失败时抛错，绝不静默吞掉。 */
export const writeOfflineQueue = async queue => {
  const value = JSON.stringify(Array.isArray(queue) ? queue : []);

  if (isWeb()) {
    const ok = await authStorage.setItem(OFFLINE_QUEUE_KEY, value);
    if (!ok) {
      throw new Error('离线队列写入失败');
    }
    return true;
  }

  const realm = await realmService.getRealm();
  if (!realm) {
    throw new Error('本地数据库未就绪，无法保存离线队列');
  }
  realm.write(() => {
    const existing = realm
      .objects('StorageItem')
      .filtered('key = $0', OFFLINE_QUEUE_KEY);
    const now = new Date();
    if (existing.length > 0) {
      existing[0].value = value;
      existing[0].updated_at = now;
    } else {
      realm.create('StorageItem', {
        key: OFFLINE_QUEUE_KEY,
        value,
        created_at: now,
        updated_at: now,
      });
    }
  });
  return true;
};

// 串行化所有「读改写」，避免并发请求互相覆盖。
let writeChain = Promise.resolve();

const runSerialized = task => {
  const next = writeChain.then(task, task);
  // 让链条本身不因单次失败而中断，但调用方仍拿到真实结果。
  writeChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

/** 追加一个离线请求（原子读改写）。 */
export const appendOfflineRequest = request =>
  runSerialized(async () => {
    const queue = await readOfflineQueue();
    queue.push(request);
    await writeOfflineQueue(queue);
    return true;
  });

/** 重置内部串行链（仅测试使用）。 */
export const __resetOfflineQueueChain = () => {
  writeChain = Promise.resolve();
};

export default {
  OFFLINE_QUEUE_KEY,
  parseOfflineQueue,
  readOfflineQueue,
  writeOfflineQueue,
  appendOfflineRequest,
};
