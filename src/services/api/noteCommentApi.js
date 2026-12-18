/**
 * 笔记评论 API（NA-EXT-01）
 *
 * 真实后端契约（backend/notes/urls.py:34 → backend/notes/views/comment.py）：
 *   list     GET    /notes/comments/?note_id=<serverUuid>&page=&page_size=
 *   create   POST   /notes/comments/                 body {note, content, parent?}
 *   detail   GET    /notes/comments/{id}/
 *   update   PUT    /notes/comments/{id}/            body {content}
 *   delete   DELETE /notes/comments/{id}/            （服务端软删除）
 *   reply    POST   /notes/comments/{id}/reply/      body {content}
 *   mine     GET    /notes/comments/my_comments/
 *   like     POST   /notes/comments/{id}/like/
 *   unlike   POST   /notes/comments/{id}/unlike/
 *
 * 序列化字段见 backend/notes/serializers/comment.py:9-46：
 *   note 是服务端 Note UUID，本地笔记 id 是 Mongo ObjectId，故先经
 *   noteUplink.toServerNoteId 确定性派生；已是 UUID 原样使用。
 *
 * 分页响应为 DRF + StandardResultsSetPagination：
 *   {count, next, previous, results, current_page, total_pages, page_size}
 * 这里统一归一化为 {items, total, page, pageSize, totalPages}，页面不再猜字段。
 */

import apiClient from './apiClient';
import unwrapResponse from './unwrapResponse';
import { toServerNoteId } from '../notes/noteUplink';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 本地笔记 id → 服务端 UUID；已是 UUID 则原样返回。 */
export const resolveNoteId = noteId => {
  if (noteId === undefined || noteId === null || noteId === '') {
    return noteId;
  }
  const value = String(noteId);
  return UUID_RE.test(value) ? value : toServerNoteId(value);
};

const wrapError = error => {
  const code = error?.code || error?.response?.status || 'API_ERROR';
  const message =
    error?.response?.data?.detail ||
    error?.response?.data?.error ||
    error?.message ||
    '请求失败';
  return Object.assign(new Error(message), {code});
};

export const normalizeComment = raw => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  return {
    id: raw.id,
    noteId: raw.note,
    userId: raw.user,
    username: raw.username || '匿名用户',
    avatar: raw.user_avatar || null,
    content: raw.content || '',
    parentId: raw.parent || null,
    createdAt: raw.created_at || null,
    updatedAt: raw.updated_at || null,
    likesCount: Number.isFinite(raw.likes_count) ? raw.likes_count : 0,
    repliesCount: Number.isFinite(raw.replies_count) ? raw.replies_count : 0,
    isReply: Boolean(raw.is_reply) || Boolean(raw.parent),
  };
};

export const normalizeCommentPage = payload => {
  const response = unwrapResponse(payload);
  if (response && Array.isArray(response.results)) {
    const pageSize = response.page_size || response.results.length || 20;
    const total = Number.isFinite(response.count) ? response.count : response.results.length;
    const totalPages =
      Number.isFinite(response.total_pages) && response.total_pages > 0
        ? response.total_pages
        : Math.max(1, Math.ceil(total / pageSize));
    return {
      items: response.results.map(normalizeComment).filter(Boolean),
      total,
      page: response.current_page || response.page || 1,
      pageSize,
      totalPages,
    };
  }
  const items = Array.isArray(response)
    ? response.map(normalizeComment).filter(Boolean)
    : [];
  return {items, total: items.length, page: 1, pageSize: items.length, totalPages: 1};
};

/**
 * 拉取某条笔记的评论。
 * @param {string} noteId 本地 ObjectId 或服务端 UUID
 * @param {{page?:number,pageSize?:number,signal?:AbortSignal}} options
 */
export async function getComments(noteId, {page = 1, pageSize = 20, signal} = {}) {
  if (!noteId) {
    throw Object.assign(new Error('缺少笔记ID'), {code: 'MISSING_NOTE_ID'});
  }
  try {
    const response = await apiClient.get('/notes/comments/', {
      params: {note_id: resolveNoteId(noteId), page, page_size: pageSize},
      signal,
    });
    return normalizeCommentPage(response);
  } catch (error) {
    throw wrapError(error);
  }
}

/**
 * 创建评论或回复。
 * @param {{note:string, content:string, parent?:string}} payload
 */
export async function createComment({note, content, parent} = {}) {
  if (!note) {
    throw Object.assign(new Error('缺少笔记ID'), {code: 'MISSING_NOTE_ID'});
  }
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw Object.assign(new Error('评论内容不能为空'), {code: 'EMPTY_CONTENT'});
  }
  const body = {note: resolveNoteId(note), content: text};
  if (parent) {
    body.parent = parent;
  }
  try {
    const response = await apiClient.post('/notes/comments/', body);
    return normalizeComment(unwrapResponse(response));
  } catch (error) {
    throw wrapError(error);
  }
}

/** 回复某条评论：POST /notes/comments/{id}/reply/ */
export async function replyComment(commentId, content) {
  if (!commentId) {
    throw Object.assign(new Error('缺少评论ID'), {code: 'MISSING_COMMENT_ID'});
  }
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw Object.assign(new Error('回复内容不能为空'), {code: 'EMPTY_CONTENT'});
  }
  try {
    const response = await apiClient.post(`/notes/comments/${commentId}/reply/`, {
      content: text,
    });
    return normalizeComment(unwrapResponse(response));
  } catch (error) {
    throw wrapError(error);
  }
}

/** 更新自己的评论：PUT /notes/comments/{id}/（views.comment 只实现 update→PUT） */
export async function updateComment(commentId, content) {
  if (!commentId) {
    throw Object.assign(new Error('缺少评论ID'), {code: 'MISSING_COMMENT_ID'});
  }
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw Object.assign(new Error('评论内容不能为空'), {code: 'EMPTY_CONTENT'});
  }
  try {
    const response = await apiClient.put(`/notes/comments/${commentId}/`, {
      content: text,
    });
    return normalizeComment(unwrapResponse(response));
  } catch (error) {
    throw wrapError(error);
  }
}

/** 删除自己的评论（服务端软删除）：DELETE /notes/comments/{id}/ */
export async function deleteComment(commentId) {
  if (!commentId) {
    throw Object.assign(new Error('缺少评论ID'), {code: 'MISSING_COMMENT_ID'});
  }
  try {
    const response = await apiClient.delete(`/notes/comments/${commentId}/`);
    return unwrapResponse(response);
  } catch (error) {
    throw wrapError(error);
  }
}

/** 点赞：POST /notes/comments/{id}/like/，返回 {status, likesCount} */
export async function likeComment(commentId) {
  try {
    const response = await apiClient.post(`/notes/comments/${commentId}/like/`);
    const payload = unwrapResponse(response) || {};
    return {
      status: payload.status,
      likesCount: Number.isFinite(payload.likes_count) ? payload.likes_count : undefined,
    };
  } catch (error) {
    throw wrapError(error);
  }
}

/** 取消点赞：POST /notes/comments/{id}/unlike/，返回 {status, likesCount} */
export async function unlikeComment(commentId) {
  try {
    const response = await apiClient.post(`/notes/comments/${commentId}/unlike/`);
    const payload = unwrapResponse(response) || {};
    return {
      status: payload.status,
      likesCount: Number.isFinite(payload.likes_count) ? payload.likes_count : undefined,
    };
  } catch (error) {
    throw wrapError(error);
  }
}

/**
 * 批量获取笔记评论数（NA-EXT-08）。
 *
 * GET /notes/comments/counts/?note_ids=<uuid>,<uuid>（后端单次最多 100 条）
 * 返回 {serverNoteId: count}；无权查看的笔记不会出现在结果里。
 * @param {Array<string>} noteIds 本地 ObjectId 或服务端 UUID
 * @returns {Promise<Object<string, number>>}
 */
export async function getCommentCounts(noteIds) {
  const list = Array.isArray(noteIds) ? noteIds : [];
  const resolved = [];
  list.forEach(noteId => {
    const value = resolveNoteId(noteId);
    if (value && !resolved.includes(value)) {
      resolved.push(value);
    }
  });
  if (resolved.length === 0) {
    return {};
  }

  const counts = {};
  for (let index = 0; index < resolved.length; index += 100) {
    const chunk = resolved.slice(index, index + 100);
    try {
      const response = await apiClient.get('/notes/comments/counts/', {
        params: {note_ids: chunk.join(',')},
      });
      const payload = unwrapResponse(response) || {};
      const raw = payload.counts || {};
      Object.keys(raw).forEach(key => {
        const value = Number(raw[key]);
        counts[key] = Number.isFinite(value) && value > 0 ? value : 0;
      });
    } catch (error) {
      throw wrapError(error);
    }
  }
  return counts;
}

export default {
  getComments,
  getCommentCounts,
  createComment,
  replyComment,
  updateComment,
  deleteComment,
  likeComment,
  unlikeComment,
};
