/**
 * 编辑器本地草稿（NA-EDIT-24）。
 *
 * 崩溃/强杀时，最后一次自动保存可能还没发生，用户会丢掉 1.2 秒内的编辑。
 * 这里把「脏但未保存」的标题/正文按笔记写到 Realm `StorageItem`，
 * 重新进入同一笔记时提示恢复；保存成功、恢复或放弃后立即清除。
 *
 * 只存标题与正文两个字段（外加时间戳/版本），不含任何凭据或附件内容。
 */

import realmStorage from '../../utils/realmStorage';

export const DRAFT_KEY_PREFIX = 'note_editor_draft_';
export const DRAFT_SCHEMA_VERSION = 1;

export const getDraftKey = noteId => `${DRAFT_KEY_PREFIX}${noteId}`;

const normalizeText = value => (typeof value === 'string' ? value : '');

/**
 * 把任意输入收敛为可持久化草稿；缺 noteId 或标题正文都为空时返回 null。
 */
export const normalizeDraft = (draft, noteId) => {
  if (!draft || typeof draft !== 'object' || !noteId) {
    return null;
  }
  const title = normalizeText(draft.title);
  const content = normalizeText(draft.content);
  if (!title && !content) {
    return null;
  }
  return {
    version: DRAFT_SCHEMA_VERSION,
    noteId: String(noteId),
    title,
    content,
    savedAt: draft.savedAt || new Date().toISOString(),
  };
};

/**
 * 判断草稿是否与当前笔记内容不同（都相同就没有恢复价值）。
 */
export const isDraftDifferent = (draft, {title = '', content = ''} = {}) => {
  if (!draft) {
    return false;
  }
  return (
    normalizeText(draft.title) !== normalizeText(title) ||
    normalizeText(draft.content) !== normalizeText(content)
  );
};

export const saveDraft = async (noteId, draft) => {
  const normalized = normalizeDraft(draft, noteId);
  if (!normalized) {
    return null;
  }
  await realmStorage.setItem(getDraftKey(noteId), JSON.stringify(normalized));
  return normalized;
};

export const loadDraft = async noteId => {
  if (!noteId) {
    return null;
  }
  try {
    const raw = await realmStorage.getItem(getDraftKey(noteId));
    if (!raw) {
      return null;
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return normalizeDraft(parsed, noteId);
  } catch (error) {
    // 损坏的草稿不应阻塞编辑器打开；清掉并返回 null。
    await clearDraft(noteId);
    return null;
  }
};

export const clearDraft = async noteId => {
  if (!noteId) {
    return;
  }
  try {
    await realmStorage.removeItem(getDraftKey(noteId));
  } catch (error) {
    // 清除失败不影响主流程，下次覆盖写即可。
  }
};

export default {
  DRAFT_KEY_PREFIX,
  DRAFT_SCHEMA_VERSION,
  getDraftKey,
  normalizeDraft,
  isDraftDifferent,
  saveDraft,
  loadDraft,
  clearDraft,
};
