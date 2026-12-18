/**
 * 分享链接工具。
 *
 * 后端 `NoteShareSerializer.get_share_url()` 返回相对路径（`/share/<code>`），
 * 展示/复制时需要拼上公开页域名。域名由 `config.SHARE_BASE_URL` 提供，可用
 * `ZEROISLE_SHARE_URL` 覆盖；不要把域名再硬编码回组件里。
 */
import { SHARE_BASE_URL } from '../config';

/**
 * 把服务端返回的相对分享路径拼成完整 URL。
 * - 已是 http(s) 绝对地址时原样返回；
 * - 域名/路径之间的多余斜杠会被归一；
 * - 空路径返回空字符串。
 *
 * @param {string} sharePath 形如 `/share/AbC123`
 * @param {string} [baseUrl] 公开页域名，默认取配置
 * @returns {string}
 */
export const buildShareUrl = (sharePath, baseUrl = SHARE_BASE_URL) => {
  const path = String(sharePath || '').trim();
  if (!path) {
    return '';
  }
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) {
    return path.startsWith('/') ? path : `/${path}`;
  }
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
};

export default { buildShareUrl };
