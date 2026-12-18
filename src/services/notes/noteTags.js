/**
 * 笔记标签的服务端映射（AUD-A-010）
 *
 * 历史问题：
 * - 本地 `Note.tags` 存的是**标签名称**（便于列表直接展示），而服务端
 *   `Note.tags` 是 `ListField(ReferenceField(Tag))`，上行只接受**标签 UUID**；
 * - `noteUplink` 的 payload 完全省略 tags，`notePull` 也不映射 tags，
 *   于是「本地打标 → 编辑一次笔记 → 标签丢失 / 服务端标签永远不同步」。
 *
 * 本模块负责两端翻译：
 * - `resolveServerTagIds(tags)`：名称 → 服务端 UUID（缺失标签按名称创建）；
 * - `getServerTagNameMap()`：服务端 UUID → 名称（下行拉取时还原本地标签名）。
 *
 * 失败策略：解析失败直接抛错，由上层的「笔记上行失败 → 离线队列重试」兜底，
 * 绝不把名称当 UUID 上行（后端会把未识别的 ID 过滤掉，等价于静默清空标签）。
 */
import apiClient from '../api/apiClient';
import { unwrapResponse } from '../api/unwrapResponse';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;

let cache = {
  byName: new Map(),
  loadedAt: 0,
};

/** 测试/登出时清空缓存。 */
export const resetServerTagCache = () => {
  cache = {byName: new Map(), loadedAt: 0};
};

export const isServerTagId = value =>
  typeof value === 'string' && UUID_PATTERN.test(value.trim());

const extractList = response => {
  const payload = unwrapResponse(response);
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && Array.isArray(payload.data)) {
    return payload.data;
  }
  return [];
};

const remember = list => {
  for (const tag of list) {
    if (!tag) {
      continue;
    }
    const id = tag.id ?? tag._id;
    const name = tag.name;
    if (id && name != null) {
      cache.byName.set(String(name), String(id));
    }
  }
  cache.loadedAt = Date.now();
};

/**
 * 拉取服务端标签目录（名称 → UUID），默认 5 分钟内复用缓存。
 * @param {{force?: boolean}} options
 * @returns {Promise<Map<string, string>>}
 */
export const fetchServerTagNameToId = async ({force = false} = {}) => {
  if (!force && cache.loadedAt && Date.now() - cache.loadedAt < CACHE_TTL_MS) {
    return cache.byName;
  }
  const response = await apiClient.get('/notes/tags/');
  remember(extractList(response));
  return cache.byName;
};

/**
 * 服务端 UUID → 名称（下行映射用）。
 * @returns {Promise<Map<string, string>>}
 */
export const getServerTagNameMap = async () => {
  const byName = await fetchServerTagNameToId();
  const byId = new Map();
  for (const [name, id] of byName.entries()) {
    byId.set(id, name);
  }
  return byId;
};

const createServerTag = async name => {
  try {
    const response = await apiClient.post('/notes/tags/', {name});
    const created = unwrapResponse(response);
    const id = created && (created.id || created._id);
    if (!id) {
      throw new Error(`创建标签失败：${name}`);
    }
    cache.byName.set(name, String(id));
    cache.loadedAt = Date.now();
    return String(id);
  } catch (error) {
    // 同名标签已存在（并发创建）：刷新目录后复用服务端已有的标签
    if (error && error.response && error.response.status === 400) {
      await fetchServerTagNameToId({force: true});
      const existing = cache.byName.get(name);
      if (existing) {
        return existing;
      }
    }
    throw error;
  }
};

/**
 * 把本地标签（名称或已是 UUID）解析为服务端标签 UUID 列表。
 * @param {Array<string>} tags
 * @returns {Promise<Array<string>>}
 */
export const resolveServerTagIds = async tags => {
  const values = Array.from(
    new Set(
      (Array.isArray(tags) ? tags : [])
        .map(value => (value == null ? '' : String(value).trim()))
        .filter(Boolean),
    ),
  );

  const ids = [];
  const names = [];
  for (const value of values) {
    if (isServerTagId(value)) {
      ids.push(value);
    } else {
      names.push(value);
    }
  }

  if (names.length === 0) {
    return ids;
  }

  await fetchServerTagNameToId();
  for (const name of names) {
    let id = cache.byName.get(name);
    if (!id) {
      id = await createServerTag(name);
    }
    if (!ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
};

export default {
  resetServerTagCache,
  isServerTagId,
  fetchServerTagNameToId,
  getServerTagNameMap,
  resolveServerTagIds,
};
