/**
 * 本地标签目录（NA-ORG-01/02/07）
 *
 * 口径：笔记 `Note.tags` 存的是标签名称（服务端 UUID ↔ 名称的翻译在
 * `services/notes/noteTags.js`），`Tag` 表只提供颜色/受管记录。
 * 标签管理页与编辑器里的标签选择器共用本模块，避免两处统计口径漂移。
 */

export const LOCAL_TAG_NOTES_QUERY =
  'is_deleted == false AND is_archived == false AND (user_id == $0 OR user_id == nil OR user_id == "")';

export const normalizeTagName = value => String(value == null ? '' : value).trim();

/**
 * 统计当前用户笔记里的标签名称，并合并 Tag 表记录。
 *
 * @param {Object} realm
 * @param {string} userId
 * @returns {Array<{id: string, name: string, color: string, count: number, managed: boolean, isSynced: boolean, depth: number, parentId: string|null, parentName: string|null}>}
 */
export const buildTagCatalog = (realm, userId) => {
  const notes = realm.objects('Note').filtered(LOCAL_TAG_NOTES_QUERY, String(userId));

  const counts = new Map();
  for (const note of notes) {
    // Realm.List 不是 Array，必须统一走 Array.from；否则标签统计恒为 0。
    const names = new Set(
      Array.from(note.tags || [])
        .map(normalizeTagName)
        .filter(Boolean),
    );
    names.forEach(name => {
      counts.set(name, (counts.get(name) || 0) + 1);
    });
  }

  const managed = new Map();
  const idToName = new Map();
  try {
    for (const tag of realm.objects('Tag').filtered('is_deleted == false')) {
      const name = normalizeTagName(tag.name);
      if (name) {
        const parentId = tag.parent_id ? String(tag.parent_id) : null;
        managed.set(name, {
          id: tag._id,
          color: tag.color,
          isSynced: tag.is_synced === true,
          parentId,
        });
        idToName.set(String(tag._id), name);
      }
    }
  } catch (tagSchemaError) {
    console.warn('tagCatalog: 读取 Tag 表失败，仅使用笔记标签名:', tagSchemaError);
  }

  const names = new Set([...counts.keys(), ...managed.keys()]);
  const baseByName = new Map();
  const childrenByParent = new Map();
  const roots = [];

  // NA-ORG-11：父标签只在「受管 Tag 记录」里存在；父 id 解析不到名称时按顶级处理。
  names.forEach(name => {
    const record = managed.get(name);
    const parentId = record ? record.parentId : null;
    const parentName = parentId ? idToName.get(parentId) || null : null;
    baseByName.set(name, {
      id: record ? record.id : name,
      name,
      color: (record && record.color) || '#2196F3',
      count: counts.get(name) || 0,
      managed: Boolean(record),
      isSynced: Boolean(record && record.isSynced),
      parentId: parentName ? parentId : null,
      parentName: parentName && parentName !== name ? parentName : null,
    });
    if (parentName && parentName !== name && names.has(parentName)) {
      const siblings = childrenByParent.get(parentName) || [];
      siblings.push(name);
      childrenByParent.set(parentName, siblings);
    } else {
      roots.push(name);
    }
  });

  const byName = (left, right) => left.localeCompare(right, 'zh-CN');
  const ordered = [];
  const visited = new Set();
  const visit = (name, depth, parentName) => {
    if (visited.has(name) || depth > 5) {
      return;
    }
    visited.add(name);
    const item = baseByName.get(name);
    if (!item) {
      return;
    }
    ordered.push({
      ...item,
      depth,
      parentName: parentName || null,
    });
    const children = (childrenByParent.get(name) || []).slice().sort(byName);
    children.forEach(child => visit(child, depth + 1, name));
  };

  roots.slice().sort(byName).forEach(name => visit(name, 0, null));
  // 循环或超深的记录不隐藏：以顶级形式补在末尾，保证标签仍可管理。
  Array.from(names)
    .filter(name => !visited.has(name))
    .sort(byName)
    .forEach(name => visit(name, 0, null));

  return ordered;

};

/**
 * 从 Realm 读取标签目录。
 * @param {Object} realm
 * @param {string} userId
 */
export const loadLocalTagCatalog = async (realm, userId) =>
  buildTagCatalog(realm, String(userId));

export default {
  LOCAL_TAG_NOTES_QUERY,
  normalizeTagName,
  buildTagCatalog,
  loadLocalTagCatalog,
};
