/**
 * 笔记附件上行共用逻辑。
 *
 * 背景：
 * - PDF/图片/Word/PPT 导入与富文本离线插图都需要把文件本体传到
 *   `POST /notes/attachments/`，只同步 Note 元数据换机后仍然没有文件；
 * - 在线失败/离线时不能伪装成功，必须进入 OfflineQueue 等联网重试；
 * - 服务端返回的是 `{id, file_name, file_type, file_size, file, ...}`，
 *   本地 Attachment 需要映射为 `{_id, name, type, url, local_path, size, 时间}`。
 */
import realmService from '../database/realmService';

const isPresent = value => value !== undefined && value !== null && String(value) !== '';

/** 兼容 apiClient 直接返回数据或 `{data: ...}` 两种形态。 */
export const normalizeAttachmentResponse = response => {
  const attachment = response?.data && typeof response.data === 'object' && !response.file
    ? response.data
    : response;
  const url = attachment?.url || attachment?.file_url || attachment?.file || attachment?.uri;
  if (!url) {
    throw new Error('上传成功但服务端未返回文件地址');
  }
  return { success: true, url: String(url), attachment };
};

/** 服务端附件 → 本地 Attachment（Realm 对象字段）。 */
export const buildAttachmentRecord = (normalized, {localUri = null} = {}) => {
  const attachment = normalized?.attachment || {};
  const url = normalized?.url;
  if (!isPresent(url)) {
    return null;
  }
  const id = attachment?.id ?? attachment?._id;
  const size = attachment?.file_size ?? attachment?.size;
  const createdAt = attachment?.created_at ? new Date(attachment.created_at) : new Date();
  const updatedAt = attachment?.updated_at ? new Date(attachment.updated_at) : new Date();
  return {
    _id: isPresent(id) ? String(id) : String(realmService.createObjectId()),
    name: String(attachment?.file_name || attachment?.name || ''),
    type: String(attachment?.file_type || attachment?.type || ''),
    url: String(url),
    local_path: localUri ? String(localUri) : null,
    size: Number.isFinite(Number(size)) ? Number(size) : null,
    created_at: createdAt,
    updated_at: updatedAt,
  };
};

/**
 * 把上传成功的附件写回 Note，并把正文里的本地 URI 替换为服务端 URL。
 * 返回 false 表示 Note 已不存在（调用方不应把队列标记为完成）。
 */
export const appendAttachmentToNote = (realm, note, record, {replaceUri = null, url = null} = {}) => {
  if (!realm || !note || !record) {
    return false;
  }
  realm.write(() => {
    const existing = Array.from(note.attachments || []);
    const deduped = existing.filter(item => String(item?._id) !== String(record._id));
    note.attachments = [...deduped, record];
    if (replaceUri && url) {
      note.content = String(note.content || '').split(String(replaceUri)).join(String(url));
    }
    note.is_synced = false;
    note.syncStatus = 'pending';
    note.updated_at = new Date();
  });
  return true;
};
