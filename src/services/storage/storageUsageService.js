import RNFS from 'react-native-fs';

/**
 * 本地存储占用统计（NA-DATA-14）。
 *
 * 只统计用户可感知的目录：附件、卡片图片、Markdown 插图与本机备份；
 * 缓存目录仍由 cacheService 负责。目录不存在/读取失败按 0 处理，避免设置页崩溃。
 */
export const getStorageDirs = () => ({
  attachments: `${RNFS.DocumentDirectoryPath}/attachments`,
  cardImages: `${RNFS.DocumentDirectoryPath}/card_images`,
  mdImages: `${RNFS.DocumentDirectoryPath}/md_images`,
  backups: `${RNFS.DocumentDirectoryPath}/realm_backups`,
});

async function directorySize(dir, depth = 0) {
  if (depth > 4) {return 0;}
  try {
    const entries = await RNFS.readDir(dir);
    let total = 0;
    for (const entry of entries || []) {
      if (typeof entry?.isFile === 'function' && entry.isFile()) {
        total += Number(entry.size) || 0;
      } else if (
        typeof entry?.isDirectory === 'function' &&
        entry.isDirectory() &&
        entry.path
      ) {
        total += await directorySize(entry.path, depth + 1);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export async function getStorageBreakdown() {
  const dirs = getStorageDirs();
  const [attachments, cardImages, mdImages, backups] = await Promise.all([
    directorySize(dirs.attachments),
    directorySize(dirs.cardImages),
    directorySize(dirs.mdImages),
    directorySize(dirs.backups),
  ]);
  return {
    attachments,
    cardImages,
    mdImages,
    backups,
    // 附件类合计数：图片/录音附件 + 卡片图片 + Markdown 插图。
    userFiles: attachments + cardImages + mdImages,
  };
}

export function formatStorageBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {return '0 MB';}
  if (value < 1024) {return `${value} B`;}
  if (value < 1024 * 1024) {return `${(value / 1024).toFixed(1)} KB`;}
  if (value < 1024 * 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default { getStorageBreakdown, formatStorageBytes, getStorageDirs };
