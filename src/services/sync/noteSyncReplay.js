/**
 * 笔记离线重放的服务端 ID 推导与结果判定（AUD-F-001）。
 *
 * 旧实现直接把本地 `_id`（24 位 ObjectId）当 `_id` 发给 `/sync/notes/`，
 * 后端判为非法 UUID 记 failed，但整体仍返回 `success: true`，前端便把队列项
 * 全部标记 synced 并移除——服务端没有笔记，本地却显示「已同步」。
 *
 * 这里把「服务端 ID 如何得到」与「哪些队列项算成功」拆成纯函数，便于单测：
 * - 优先 metadata.server_id（noteUplink 回写的真实服务端 ID）；
 * - 本地 _id 本身是 UUID（notePull 落库的服务端笔记）则直接使用；
 * - 其他情况用 noteUplink 的确定性派生，保证同一本地笔记每次都映射到同一 UUID。
 */
import { getNoteServerId } from '../../utils/noteMetadata';
import { toServerNoteId } from '../notes/noteUplink';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = value => UUID_RE.test(String(value == null ? '' : value));

export const resolveServerNoteId = (entityId, localNote) => {
  const stored = getNoteServerId(localNote);
  if (stored && isUuid(stored)) {
    return String(stored);
  }
  const raw = String(entityId == null ? '' : entityId);
  if (isUuid(raw)) {
    return raw;
  }
  return toServerNoteId(raw);
};

/**
 * 解析 `/sync/notes/` 的返回：
 * - failed 明细 → 该 id 必须留在队列（可重试）；
 * - conflict_ignored（服务端获胜，本地改动未被采纳）→ 标 conflict，不再重试；
 * - 只有 failed 计数、没有明细 → 无法判断是哪一条，整批按失败保留（保守，避免静默丢数据）。
 */
export const classifyNoteSyncResult = result => {
  const data = (result && result.data) || {};
  const details = Array.isArray(data.details) ? data.details : [];
  const failedCount = Number(data.failed) || 0;
  const conflictCount = Number(data.conflicts) || 0;

  const rejected = new Map();
  let failedDetails = 0;

  for (const detail of details) {
    if (!detail || detail.id == null) {
      continue;
    }
    const id = String(detail.id);
    if (detail.conflict === true || detail.status === 'conflict_ignored') {
      rejected.set(id, {
        status: 'conflict',
        message: detail.reason || '服务端存在更新，本次本地改动未被采纳',
      });
    } else if (detail.status === 'failed') {
      failedDetails += 1;
      rejected.set(id, {
        status: 'failed',
        message: detail.error || '同步失败',
      });
    }
  }

  return {
    rejected,
    failedCount,
    conflictCount,
    // 后端只在批量写入异常等场景只加计数不写明细；此时不能把任何一项当成功。
    hasUndetailedFailure: failedCount > 0 && failedDetails === 0,
  };
};

/**
 * 给每个待重放操作生成处置动作：
 * - mark_synced：服务端已接受；
 * - mark_conflict：服务端拒绝采纳本地改动，保留记录但不再自动重试；
 * - retry：本次失败，留在队列等待下次同步。
 *
 * @param {Array<{id:string, serverId:string}>} operations
 * @param {Object} result `/sync/notes/` 返回体
 */
export const planNoteSyncOutcome = (operations, result) => {
  const classification = classifyNoteSyncResult(result);

  return (operations || []).map(operation => {
    if (classification.hasUndetailedFailure) {
      return {
        ...operation,
        action: 'retry',
        rejection: {
          status: 'failed',
          message: `服务端未接受 ${classification.failedCount} 条笔记，已保留队列等待重试`,
        },
      };
    }

    const rejection = classification.rejected.get(String(operation.serverId));
    if (!rejection) {
      return { ...operation, action: 'mark_synced', rejection: null };
    }
    if (rejection.status === 'conflict') {
      return { ...operation, action: 'mark_conflict', rejection };
    }
    return { ...operation, action: 'retry', rejection };
  });
};

export default {
  isUuid,
  resolveServerNoteId,
  classifyNoteSyncResult,
  planNoteSyncOutcome,
};
