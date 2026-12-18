/**
 * 同步数据归属（owner）解析
 *
 * 背景（AUD-F-007）：OfflineQueue/SyncInfo 过去恒写 `user_id: null`，
 * 登出换账号后仍会把上一账号的待重放操作发给新账号。
 * 这里集中解析「当前登录用户 ID」，供同步队列写入与重放过滤共用。
 */

import realmService from '../database/realmService';

/**
 * 把用户对象/ID 归一化为字符串 ID。
 * @param {*} value
 * @returns {string|null}
 */
export const normalizeUserId = value => {
  if (!value) {
    return null;
  }
  if (typeof value === 'string') {
    return value || null;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  const id = value.id || value._id || value.user_id;
  return id ? String(id) : null;
};

const readUserIdFromStore = () => {
  try {
    // 延迟 require，避免 store ↔ services 的模块初始化环。
    const storeModule = require('../../redux/store');
    const store = storeModule.default || storeModule;
    const user = store.getState?.()?.auth?.user;
    return normalizeUserId(user);
  } catch (error) {
    return null;
  }
};

/**
 * 获取当前登录用户 ID。
 * 优先 Redux auth.user（登录态权威来源）；
 * 退路仅在 Realm 中恰好只有一个用户时采用，避免多账号时取错人。
 * @returns {Promise<string|null>}
 */
export const getCurrentSyncUserId = async () => {
  const fromStore = readUserIdFromStore();
  if (fromStore) {
    return fromStore;
  }

  try {
    const users = await realmService.find('User', {});
    if (Array.isArray(users) && users.length === 1) {
      return normalizeUserId(users[0]);
    }
  } catch (error) {
    // Realm 未初始化或测试环境精简 mock 时忽略
  }

  return null;
};

/**
 * 判断一条本地记录是否属于当前用户。
 * 无归属（user_id 为空）视为旧数据，保留兼容；有归属且不一致则隔离。
 * @param {Object} item
 * @param {string|null} currentUserId
 * @returns {boolean}
 */
export const isOwnedByUser = (item, currentUserId) => {
  if (!currentUserId) {
    return true;
  }
  const ownerId = normalizeUserId(item?.user_id);
  return !ownerId || ownerId === currentUserId;
};

export default {
  normalizeUserId,
  getCurrentSyncUserId,
  isOwnedByUser,
};
