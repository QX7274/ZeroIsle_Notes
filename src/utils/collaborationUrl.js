/**
 * 协作 WebSocket 地址与 ID 校验（NA-EXT-04）。
 *
 * 后端路由是 `/ws/notes/<note_id>/collaborate/`，消费者按服务端 Note UUID
 * 查 `Note`。客户端本地笔记 id 是 Mongo ObjectId，直接传会查不到并以 4003
 * 关闭连接；这里在建立连接前就拒绝，并交给 UI 显示「先同步笔记」。
 */

const SERVER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 是否为服务端 Note UUID（8-4-4-4-12）。 */
export const isServerNoteId = value =>
  SERVER_ID_PATTERN.test(String(value ?? '').trim());

/**
 * 构造协作 WebSocket URL。
 * @param {string} apiUrl API 根地址（http/https，可带端口）
 * @param {string} serverNoteId 服务端 Note UUID
 * @param {string} token 访问令牌
 * @returns {string|null} 参数不合法时返回 null，不生成会被后端 4003 拒绝的地址
 */
export const buildCollaborationUrl = (apiUrl, serverNoteId, token) => {
  if (!apiUrl || !token || !isServerNoteId(serverNoteId)) {
    return null;
  }
  const wsBase = String(apiUrl).replace(/^http/, 'ws').replace(/\/+$/, '');
  if (!wsBase) {
    return null;
  }
  return `${wsBase}/ws/notes/${String(serverNoteId).trim()}/collaborate/?token=${encodeURIComponent(token)}`;
};

export default {isServerNoteId, buildCollaborationUrl};
