/**
 * 本地笔记 id → 服务端确定性 UUID。
 *
 * 单独成模块，避免仅需要 id 映射的调用方（enhancedNoteService /
 * offlineSyncService）引入 noteUplink → apiClient 的初始化副作用。
 */
import CryptoJS from 'crypto-js';

/** 由本地笔记 id 派生确定性的 UUID（v5 形式），幂等。 */
export const toServerNoteId = localId => {
  const hex = CryptoJS.SHA1(`zeroisle:note:${String(localId)}`).toString();
  const chars = hex.slice(0, 32).split('');
  chars[12] = '5';
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const h = chars.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

export default { toServerNoteId };
