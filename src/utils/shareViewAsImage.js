/**
 * 原生视图截图并分享（NA-PAGED-07 / NA-CANVAS-05）。
 *
 * 画布类笔记此前没有图片导出/分享入口；这里把原生绘制视图截成 PNG，
 * 交给系统分享面板另存或发送。失败必须抛出，调用方据此给出可见错误，
 * 不能把「截图失败」当成一次成功的分享。
 */

import { captureRef } from 'react-native-view-shot';
import Share from 'react-native-share';

const ILLEGAL_FILE_CHARS = /[\\/:*?"<>|]/g;

/** 把标题转成安全的分享文件名；空标题回退 fallback。 */
export const buildShareImageFileName = (title, fallback = 'note') => {
  const safe = String(title || '')
    .trim()
    .replace(ILLEGAL_FILE_CHARS, '_');
  return `${safe || fallback}.png`;
};

/**
 * @param {object|number} viewRef 原生视图 ref（或 node handle）
 * @param {{fileName?: string, title?: string}} options
 * @returns {Promise<string>} 截图临时文件路径
 */
export async function shareViewAsImage(viewRef, options = {}) {
  if (!viewRef) {
    throw new Error('视图尚未准备好，无法导出图片');
  }
  const { fileName = 'note.png', title = '分享笔记' } = options;
  const path = await captureRef(viewRef, {
    format: 'png',
    quality: 0.95,
    result: 'tmpfile',
  });
  if (!path) {
    throw new Error('截图失败，未生成图片');
  }
  const url = String(path).startsWith('file://') ? String(path) : `file://${path}`;
  await Share.open({
    url,
    type: 'image/png',
    filename: fileName,
    title,
    failOnCancel: false,
  });
  return path;
}
