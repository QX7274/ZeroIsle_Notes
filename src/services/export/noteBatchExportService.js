/**
 * 批量导出笔记（NA-DATA-08）。
 *
 * 后端虽有 `export_notes_batch`，但笔记正文可能只存在本地（离线创建/未上行），
 * 因此这里在客户端逐条取正文、格式化并打包 ZIP，离线也能导出。
 * ZIP 依赖 react-native-fs 写文件与 react-native-share 交付；纯逻辑可注入替身测试。
 */
import JSZip from 'jszip';
import RNFS from 'react-native-fs';
import {
  buildExportFileName,
  formatNoteContent,
} from './noteExportService';

const EXPORT_FORMAT_EXTENSION = {
  md: 'md',
  markdown: 'md',
  txt: 'txt',
  text: 'txt',
  html: 'html',
};

/** 同一标题/文件名在同一个 ZIP 内追加序号，避免互相覆盖。 */
export const dedupeExportFileNames = entries => {
  const used = new Map();
  entries.forEach(entry => {
    const key = entry.name.toLowerCase();
    const count = (used.get(key) || 0) + 1;
    used.set(key, count);
    if (count > 1) {
      const dot = entry.name.lastIndexOf('.');
      const base = dot > 0 ? entry.name.slice(0, dot) : entry.name;
      const extension = dot > 0 ? entry.name.slice(dot) : '';
      entry.name = `${base} (${count})${extension}`;
    }
  });
  return entries;
};

/**
 * 逐条读取正文并格式化；单条失败不阻断其余笔记。
 * @param {Array<Object>} notes
 * @param {{format?: string, resolveContent?: Function}} [options]
 */
export const collectBatchExportEntries = async (
  notes,
  { format = 'md', resolveContent } = {},
) => {
  const list = Array.isArray(notes) ? notes : [];
  const entries = [];
  const failed = [];

  for (const note of list) {
    try {
      const rawContent =
        typeof resolveContent === 'function'
          ? await resolveContent(note)
          : note?.content || '';
      entries.push({
        name: buildExportFileName(note, format),
        content: formatNoteContent(note, rawContent, format),
      });
    } catch (error) {
      failed.push({ note, error });
    }
  }

  return { entries: dedupeExportFileNames(entries), failed };
};

/**
 * 把条目写成 ZIP 文件。
 * @param {Array<{name:string,content:string}>} entries
 * @param {{zipName?: string, zipImpl?: Object, fs?: Object, directory?: string}} [options]
 * @returns {Promise<string>} ZIP 绝对路径
 */
export const writeBatchExportZip = async (
  entries,
  {
    zipName = '笔记导出.zip',
    zipImpl = JSZip,
    fs = RNFS,
    directory,
  } = {},
) => {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) {
    throw new Error('没有可导出的笔记');
  }
  const zip = new zipImpl();
  list.forEach(entry => {
    zip.file(entry.name, entry.content);
  });
  const base64 = await zip.generateAsync({ type: 'base64' });
  const targetDirectory = directory || `${fs.DocumentDirectoryPath}/exports`;
  if (fs && typeof fs.mkdir === 'function') {
    try {
      await fs.mkdir(targetDirectory);
    } catch (error) {
      // 已存在目录是正常情况；其余错误交给写文件阶段暴露。
    }
  }
  const safeZipName = String(zipName)
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim() || '笔记导出.zip';
  const path = `${targetDirectory}/${safeZipName}`;
  await fs.writeFile(path, base64, 'base64');
  return path;
};

/**
 * 批量导出为 ZIP（可直接交给系统分享面板）。
 * @param {Array<Object>} notes
 * @param {Object} [options]
 * @returns {Promise<{path:string, count:number, failed:Array, format:string}>}
 */
export const exportNotesAsZip = async (
  notes,
  { format = 'md', resolveContent, zipName, ...zipOptions } = {},
) => {
  const { entries, failed } = await collectBatchExportEntries(notes, {
    format,
    resolveContent,
  });
  if (entries.length === 0) {
    throw new Error('没有可导出的笔记');
  }
  const extension = EXPORT_FORMAT_EXTENSION[format] || 'md';
  const finalZipName = zipName || `笔记导出-${entries.length}条.${extension}.zip`;
  const path = await writeBatchExportZip(entries, {...zipOptions, zipName: finalZipName});
  return { path, count: entries.length, failed, format };
};

export default {
  dedupeExportFileNames,
  collectBatchExportEntries,
  writeBatchExportZip,
  exportNotesAsZip,
};
