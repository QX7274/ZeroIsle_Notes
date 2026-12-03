/**
 * 运行时 Realm 的 Note.metadata 是 JSON 字符串（见 src/services/database/realmModels.js:45），
 * 但历史代码里多处把它当对象读写。统一在这里解析/序列化，避免：
 * - 读 note.metadata.server_id 永远 undefined；
 * - 把对象写进 string 字段导致 Realm 抛错、server_id 无法回写。
 */

export const parseNoteMetadata = raw => {
  if (!raw) {
    return {};
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
};

export const serializeNoteMetadata = value => {
  const obj = parseNoteMetadata(value);
  try {
    return JSON.stringify(obj);
  } catch (error) {
    return '{}';
  }
};

export const getNoteServerId = note => {
  const metadata = parseNoteMetadata(note && note.metadata);
  return metadata.server_id || null;
};

export default { parseNoteMetadata, serializeNoteMetadata, getNoteServerId };
