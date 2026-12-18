/**
 * 文件夹递归导入（NA-DATA-12）。
 *
 * `react-native-document-picker` 的 `pickDirectory` 在 iOS 直接 reject，
 * Android 也只返回 tree URI、不能列子项。原生模块 `FolderImport` 负责
 * 选目录、递归复制 Markdown/TXT 到应用目录并返回本地路径；这里只做
 * 可用性探测与结果归一化，读取正文仍复用 `textImportService`。
 */

import { NativeModules } from 'react-native';

const TEXT_FILE_PATTERN = /\.(md|markdown|txt)$/i;

export const isFolderImportAvailable = () => {
  const module = NativeModules?.FolderImport;
  return Boolean(module && typeof module.pickFolder === 'function');
};

export const normalizeFolderImportResult = (result = {}) => {
  const folderName = String(result.folderName || '文件夹');
  const rawFiles = Array.isArray(result.files) ? result.files : [];
  const files = rawFiles
    .filter(file => file && file.uri)
    .map(file => {
      const uri = String(file.uri);
      const name = String(
        file.name || uri.split(/[\\/]/).pop() || '未命名.md',
      );
      return {
        uri,
        name,
        size: Number.isFinite(Number(file.size)) ? Number(file.size) : 0,
        relativePath: String(file.relativePath || name),
        fileCopyUri: uri,
      };
    })
    .filter(file => TEXT_FILE_PATTERN.test(file.name));
  const skipped = Number.isFinite(Number(result.skipped))
    ? Math.max(0, Number(result.skipped))
    : 0;
  return {folderName, files, skipped};
};

/**
 * 打开系统文件夹选择器并递归复制 Markdown/TXT。
 * 用户取消时抛出 code=CANCELED；调用方应静默忽略。
 * @returns {Promise<{folderName: string, files: Array, skipped: number}>}
 */
export async function pickTextFolder() {
  const module = NativeModules?.FolderImport;
  if (!module || typeof module.pickFolder !== 'function') {
    const error = new Error('当前安装不支持文件夹导入，请更新应用后重试');
    error.code = 'FOLDER_IMPORT_UNAVAILABLE';
    throw error;
  }
  const result = await module.pickFolder();
  return normalizeFolderImportResult(result);
}
