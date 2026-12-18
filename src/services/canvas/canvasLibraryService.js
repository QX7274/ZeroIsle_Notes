/**
 * 画布库（NA-CANVAS-09）。
 *
 * 无限画布此前只能从笔记列表里的画布项进入，没有独立的画布列表、
 * 复制或模板入口。这里把「画布」当作 `Note.type === 'canvas'` 的笔记
 * 统一列出，并复用笔记写路径（notesApi）完成重命名/复制/删除，
 * 保证软删除回收站、待同步队列与搜索索引与笔记保持一致。
 *
 * 原生无限画布的笔迹仍以原生永久存储为渲染来源，复制时额外尝试
 * 同步一份；失败不阻断复制，只在控制台告警。
 */

import realmService from '../database/realmService';
import notesApi from '../api/notesApi';
import permanentStorageBridge from '../../native/permanentStorageBridge';
import { toNoteSummary } from '../../models/utils/noteProjection';

export const CANVAS_TYPE = 'canvas';

export const CANVAS_STYLES = [
  {id: 'white', name: '白色纸张', description: '纯白背景，适合一般绘画'},
  {id: 'yellow', name: '淡黄色纸张', description: '温暖护眼，适合长时间书写'},
  {id: 'grid', name: '方格纸', description: '网格背景，适合图表与几何图形'},
  {id: 'lines', name: '横线纸', description: '横线背景，适合书写笔记'},
];

export const canvasStyleName = style =>
  CANVAS_STYLES.find(item => item.id === style)?.name || style || '白色纸张';

const toTimeMs = value => {
  if (!value) {
    return 0;
  }
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
};

export const isCanvasNote = note =>
  Boolean(note) &&
  (note.type === CANVAS_TYPE || note.noteType === CANVAS_TYPE);

const isHidden = note =>
  Boolean(note) &&
  (note.is_deleted === true ||
    note.is_archived === true ||
    Boolean(note.deleted_at));

const toTagArray = tags => {
  if (!tags) {
    return [];
  }
  try {
    return Array.from(tags)
      .filter(tag => tag !== null && tag !== undefined && String(tag) !== '')
      .map(String);
  } catch (error) {
    return [];
  }
};

export const toCanvasSummary = note => {
  const id = String(note?._id || note?.id || '');
  if (!id) {
    return null;
  }
  return {
    id,
    title: note.title || '未命名画布',
    canvasStyle: note.canvasStyle || 'white',
    styleName: canvasStyleName(note.canvasStyle),
    createdAt: note.created_at || null,
    updatedAt: note.updated_at || note.updatedAt || note.created_at || null,
    updatedAtMs: toTimeMs(
      note.updated_at || note.updatedAt || note.created_at,
    ),
  };
};

/**
 * 列出未删除的画布，按更新时间倒序。
 *
 * 直接在 Realm Results 上按 type/noteType 过滤，再用列表投影只读取
 * 白名单小字段：不 materialize 每条画布的 strokeData/content 大字段。
 */
export const listCanvases = async () => {
  const realm = await realmService.getRealm();
  const results = realm
    .objects('Note')
    .filtered('type == $0 OR noteType == $1', CANVAS_TYPE, CANVAS_TYPE);

  const merged = new Map();
  Array.from(results).forEach(note => {
    const summary = toNoteSummary(note);
    if (!summary || !isCanvasNote(summary) || isHidden(summary)) {
      return;
    }
    const item = toCanvasSummary(summary);
    if (item) {
      merged.set(item.id, item);
    }
  });

  return Array.from(merged.values()).sort(
    (a, b) => b.updatedAtMs - a.updatedAtMs,
  );
};

const pickCanvasFields = source => ({
  content: source.content || '',
  type: CANVAS_TYPE,
  noteType: CANVAS_TYPE,
  canvasStyle: source.canvasStyle || 'white',
  scale: typeof source.scale === 'number' ? source.scale : 1,
  translateX: typeof source.translateX === 'number' ? source.translateX : 0,
  translateY: typeof source.translateY === 'number' ? source.translateY : 0,
  paths: source.paths || '[]',
  images: source.images || '[]',
  strokeData: source.strokeData || '[]',
  viewport: source.viewport || JSON.stringify({x: 0, y: 0, scale: 1}),
  metadata: source.metadata,
  category_id: source.category_id,
  color: source.color,
  tags: toTagArray(source.tags),
});

/**
 * 复制画布：新建一条 canvas 笔记，保留笔迹/元素/样式/分类等字段。
 * @param {string} canvasId 原画布 ID
 * @param {{title?: string}} options 可选标题
 * @returns {Promise<{id: string, title: string}>}
 */
export const duplicateCanvas = async (canvasId, options = {}) => {
  if (!canvasId) {
    throw new Error('画布ID不能为空');
  }

  const source = await realmService.findById('Note', String(canvasId));
  if (!source || !isCanvasNote(source)) {
    throw new Error('画布不存在');
  }
  if (isHidden(source)) {
    throw new Error('画布已删除，无法复制');
  }

  const newId = realmService.createObjectId();
  const title =
    String(options.title || '').trim() ||
    `${source.title || '未命名画布'} 副本`;

  const payload = {
    ...pickCanvasFields(source),
    _id: newId,
    id: newId,
    title,
    user_id: source.user_id,
    created_at: new Date(),
    is_deleted: false,
    is_synced: false,
    syncStatus: 'pending',
  };

  await notesApi.createNote(payload);

  // 原生永久存储是画布笔迹的渲染来源；复制一份保证打开副本能看到内容。
  try {
    if (
      permanentStorageBridge &&
      typeof permanentStorageBridge.createNote === 'function'
    ) {
      await permanentStorageBridge.createNote({
        _id: newId,
        type: CANVAS_TYPE,
        title,
        canvasStyle: payload.canvasStyle,
        viewport: payload.viewport,
        strokeData: payload.strokeData,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  } catch (error) {
    console.warn(
      '[canvasLibraryService] 复制画布到原生存储失败，继续使用本地数据库:',
      error?.message || error,
    );
  }

  return {id: newId, title};
};

export const renameCanvas = async (canvasId, title) => {
  const trimmed = String(title || '').trim();
  if (!canvasId) {
    throw new Error('画布ID不能为空');
  }
  if (!trimmed) {
    throw new Error('画布标题不能为空');
  }
  await notesApi.updateNote(String(canvasId), {title: trimmed});
  return trimmed;
};

export const deleteCanvas = async canvasId => {
  if (!canvasId) {
    throw new Error('画布ID不能为空');
  }
  return notesApi.deleteNote(String(canvasId));
};

export default {
  CANVAS_STYLES,
  canvasStyleName,
  isCanvasNote,
  toCanvasSummary,
  listCanvases,
  duplicateCanvas,
  renameCanvas,
  deleteCanvas,
};
