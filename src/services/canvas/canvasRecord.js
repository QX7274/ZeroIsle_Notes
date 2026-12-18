/**
 * 无限画布记录映射（AUD-G-015）。
 *
 * 运行时 Realm 只注册了 `canvases`（CanvasCollectionSchema），并没有注册
 * `InfiniteCanvas` 模型；旧代码却调用 `realm.create('InfiniteCanvas', ...)`
 * 以及不存在的 `realmService.saveData/updateData/...`，导致画布保存整体失败。
 *
 * 这里把画布数据映射到真实存在的 `canvases` 字段：
 * - elements/layers 以 JSON 字符串落库（runtime schema 的约定）
 * - 画笔路径、图片、视口与样式放进 viewState JSON，读取时再展开，
 *   保持 `infiniteCanvasStorage` 旧的扁平返回形状不变。
 */

const parseJson = (value, fallback) => {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === 'object') {
    return value;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
};

const toRealmDate = value => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date();
};

const toIsoString = value => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return value;
};

/**
 * 把内存中的画布数据映射为 `canvases` 记录。
 * @param {Object} canvasData 画布数据（兼容 id/_id、created_at/createdAt）
 * @param {Object|null} existing 已存在的画布（由 canvasFromRecord 转换后的形状）
 */
export const buildCanvasRecord = (canvasData, existing = null) => {
  if (!canvasData) {
    throw new Error('画布数据无效');
  }

  const rawId = canvasData._id || canvasData.id;
  if (!rawId) {
    throw new Error('画布数据无效：缺少ID');
  }
  const id = String(rawId);

  const viewState = {
    canvasStyle: canvasData.canvasStyle ?? existing?.canvasStyle ?? 'white',
    scale: canvasData.scale ?? existing?.scale ?? 1,
    translateX: canvasData.translateX ?? existing?.translateX ?? 0,
    translateY: canvasData.translateY ?? existing?.translateY ?? 0,
    paths: canvasData.paths ?? existing?.paths ?? [],
    images: canvasData.images ?? existing?.images ?? [],
    viewport: canvasData.viewport ?? existing?.viewport,
  };

  const record = {
    _id: id,
    id,
    title: canvasData.title || '无标题画布',
    description: canvasData.description || '',
    elements: JSON.stringify(canvasData.elements ?? existing?.elements ?? []),
    layers: JSON.stringify(canvasData.layers ?? existing?.layers ?? []),
    activeLayer: canvasData.activeLayer || 'default',
    viewState: JSON.stringify(viewState),
    is_deleted: false,
    is_synced: Boolean(canvasData.is_synced ?? existing?.is_synced),
    created_at: toRealmDate(
      canvasData.created_at ?? canvasData.createdAt ?? existing?.created_at,
    ),
    updated_at: new Date(),
  };

  const userId = canvasData.user_id ?? existing?.user_id;
  if (userId) {
    record.user_id = String(userId);
  }

  return record;
};

/**
 * 把 `canvases` 记录还原为 `infiniteCanvasStorage` 历史上的扁平形状。
 */
export const canvasFromRecord = record => {
  if (!record) {
    return null;
  }

  const viewState = parseJson(record.viewState, {});
  const elements = parseJson(record.elements, []);
  const layers = parseJson(record.layers, []);

  return {
    ...record,
    id: record.id || record._id,
    elements: Array.isArray(elements) ? elements : [],
    layers: Array.isArray(layers) ? layers : [],
    canvasStyle: viewState.canvasStyle || 'white',
    scale: typeof viewState.scale === 'number' ? viewState.scale : 1,
    translateX:
      typeof viewState.translateX === 'number' ? viewState.translateX : 0,
    translateY:
      typeof viewState.translateY === 'number' ? viewState.translateY : 0,
    paths: Array.isArray(viewState.paths) ? viewState.paths : [],
    images: Array.isArray(viewState.images) ? viewState.images : [],
    viewport: viewState.viewport,
    created_at: toIsoString(record.created_at),
    updated_at: toIsoString(record.updated_at),
  };
};
