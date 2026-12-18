/**
 * 笔记分类的服务端映射（NA-ORG-08）
 *
 * 本地历史分类的 `_id` 是 Mongo ObjectId 十六进制串，而服务端
 * `Category.id` / `Note.category` 引用是 UUID。直接把本地 id 塞进
 * `category_id` 会被 DRF `UUIDField` 判 400，`/sync/notes/` 则会因字段
 * 不在白名单里被静默丢弃，于是「本地有分类、服务端/管理后台看不到」。
 *
 * 本模块按**分类名称**把本地分类翻译成服务端 UUID（服务端对同一用户
 * 的 `name` 有唯一索引，名称可作为稳定锚点）：
 * - 已是 UUID：原样返回；
 * - 服务端已有同名分类：复用其 UUID；
 * - 服务端没有：用本地名称/颜色/父级创建后再返回。
 *
 * 失败策略与 `noteTags` 一致：网络/接口失败直接抛错，让笔记上行失败并
 * 留在离线队列重试；绝不把 ObjectId 当 UUID 发给服务端，也不静默清空分类。
 */
import { unwrapResponse } from '../api/unwrapResponse';
import realmService from '../database/realmService';
import { logService } from '../../utils/logService';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_PARENT_DEPTH = 3;

let cache = {
  byName: new Map(),
  byLocalId: new Map(),
  loadedAt: 0,
};

/** 测试/登出时清空缓存。 */
export const resetServerCategoryCache = () => {
  cache = {byName: new Map(), byLocalId: new Map(), loadedAt: 0};
};

export const isServerCategoryId = value =>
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
  for (const category of list) {
    if (!category) {
      continue;
    }
    const id = category.id != null ? category.id : category._id;
    const name = category.name;
    if (id == null || name == null) {
      continue;
    }
    const text = String(id).trim();
    if (!isServerCategoryId(text)) {
      continue;
    }
    cache.byName.set(String(name).trim(), text);
  }
  cache.loadedAt = Date.now();
};

/**
 * 拉取服务端分类目录（名称 → UUID），默认 5 分钟内复用缓存。
 * @param {{force?: boolean}} options
 * @returns {Promise<Map<string, string>>}
 */
export const fetchServerCategoryNameToId = async ({force = false} = {}) => {
  if (!force && cache.loadedAt && Date.now() - cache.loadedAt < CACHE_TTL_MS) {
    return cache.byName;
  }
  // 延迟 require：apiClient 在模块加载时注册网络监听，部分单测只 mock 了
  // networkService 的少量方法，顶层导入会让这些套件在 require 阶段直接崩溃。
  const apiClient = require('../api/apiClient').default;
  const response = await apiClient.get('/notes/categories/');
  remember(extractList(response));
  return cache.byName;
};

const loadLocalCategory = async categoryId => {
  try {
    const realm = await realmService.getRealm();
    if (!realm || typeof realm.objectForPrimaryKey !== 'function') {
      return null;
    }
    return realm.objectForPrimaryKey('Category', String(categoryId)) || null;
  } catch (error) {
    logService.warn(`读取本地分类失败: ${categoryId}`, error);
    return null;
  }
};

const toPlainLocalCategory = category => {
  if (!category) {
    return null;
  }
  try {
    return {
      name: category.name != null ? String(category.name).trim() : '',
      color: category.color != null ? String(category.color) : null,
      parent_id:
        category.parent_id != null && String(category.parent_id) !== ''
          ? String(category.parent_id)
          : null,
    };
  } catch (error) {
    logService.warn('读取本地分类字段失败', error);
    return null;
  }
};

const createServerCategory = async (localCategory, depth) => {
  const name = localCategory.name;
  if (!name) {
    return null;
  }

  let parentId = null;
  if (localCategory.parent_id && depth < MAX_PARENT_DEPTH) {
    try {
      parentId = await resolveServerCategoryId(localCategory.parent_id, depth + 1);
    } catch (error) {
      // 父分类无法映射时不阻断当前分类：宁可短暂丢失层级，也不丢整条分类。
      logService.warn(`父分类映射失败，按顶级分类创建: ${localCategory.parent_id}`, error);
    }
  }

  const body = {name};
  if (localCategory.color) {
    body.color = localCategory.color;
  }
  if (parentId) {
    body.parent = parentId;
  }

  try {
    const apiClient = require('../api/apiClient').default;
    const response = await apiClient.post('/notes/categories/', body);
    const created = unwrapResponse(response);
    const id = created && (created.id != null ? created.id : created._id);
    if (id == null || !isServerCategoryId(String(id))) {
      throw new Error(`创建分类失败：${name}`);
    }
    cache.byName.set(name, String(id));
    cache.loadedAt = Date.now();
    return String(id);
  } catch (error) {
    // 同名分类已存在（并发创建/上次创建后未回填）：刷新目录后复用。
    if (error && error.response && error.response.status === 400) {
      await fetchServerCategoryNameToId({force: true});
      const existing = cache.byName.get(name);
      if (existing) {
        return existing;
      }
    }
    throw error;
  }
};

/**
 * 本地分类 id / 名称 → 服务端分类 UUID。
 *
 * @param {string|null|undefined} categoryId 本地 ObjectId、服务端 UUID 或空值
 * @param {{depth?: number}} options
 * @returns {Promise<string|null>} 无法映射（本地分类已不存在/无名称）时为 null
 */
export const resolveServerCategoryId = async (categoryId, options = {}) => {
  if (categoryId == null || String(categoryId).trim() === '') {
    return null;
  }
  const raw = String(categoryId).trim();
  if (isServerCategoryId(raw)) {
    return raw;
  }
  if (cache.byLocalId.has(raw)) {
    return cache.byLocalId.get(raw);
  }

  const local = toPlainLocalCategory(await loadLocalCategory(raw));
  if (!local) {
    logService.warn(`本地分类不存在，无法映射到服务端: ${raw}`);
    return null;
  }
  if (!local.name) {
    logService.warn(`本地分类缺少名称，无法映射到服务端: ${raw}`);
    return null;
  }

  await fetchServerCategoryNameToId();
  let serverId = cache.byName.get(local.name) || null;
  if (!serverId) {
    serverId = await createServerCategory(
      local,
      Number.isFinite(options.depth) ? Number(options.depth) : 0,
    );
  }
  if (serverId) {
    cache.byLocalId.set(raw, serverId);
  }
  return serverId;
};

export default {
  resetServerCategoryCache,
  isServerCategoryId,
  fetchServerCategoryNameToId,
  resolveServerCategoryId,
};
