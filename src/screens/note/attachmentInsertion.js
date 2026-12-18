/**
 * 附件插入 Markdown（NA-EDIT-18）
 *
 * 编辑器插入图片/附件时统一生成 Markdown；服务端已返回 url 用 url，
 * 离线入队（无 url）时退回本地 uri，至少在本机可预览，联网上传成功后
 * Note.attachments 里会有服务端地址。
 */

export const isImageAttachment = attachment => {
  const type = String(attachment?.type || '').toLowerCase();
  const name = String(attachment?.name || attachment?.fileName || '').toLowerCase();
  return type.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/.test(name);
};

/** Markdown 链接里的括号/空格会截断 URL，统一转义。 */
const normalizeHref = href =>
  String(href)
    .trim()
    .replace(/ /g, '%20')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');

export const buildAttachmentMarkdown = (attachment = {}) => {
  const href = attachment.url || attachment.localUri || attachment.uri || '';
  if (!href) {
    return '';
  }
  const isImage = isImageAttachment(attachment);
  const label = String(
    attachment.name || attachment.fileName || (isImage ? '图片' : '附件'),
  ).replace(/[[\]]/g, '');
  const safeHref = normalizeHref(href);
  return isImage ? `![${label}](${safeHref})` : `[${label}](${safeHref})`;
};

export const appendAttachmentMarkdown = (content, attachment) => {
  const snippet = buildAttachmentMarkdown(attachment);
  if (!snippet) {
    return content || '';
  }
  const base = String(content || '').replace(/\s+$/, '');
  return base ? `${base}\n\n${snippet}\n` : `${snippet}\n`;
};

export default {
  isImageAttachment,
  buildAttachmentMarkdown,
  appendAttachmentMarkdown,
};
