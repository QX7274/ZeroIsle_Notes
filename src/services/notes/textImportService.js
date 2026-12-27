/**
 * Markdown/TXT 文件导入：把文件正文读成文本笔记。
 *
 * 此前导入只创建一条 content 为空、仅保存 file_uri 的文件笔记，
 * 编辑器、搜索、版本对比都拿不到正文。这里在文件可读且不过大时走
 * notesApi.createNote（owner + OfflineQueue + 上行 + 预览元数据），
 * 读取失败由调用方回退到文件笔记，不阻断导入。
 */
import RNFS from 'react-native-fs';
import notesApi from '../api/notesApi';

export const MAX_TEXT_IMPORT_BYTES = 2 * 1024 * 1024;

export const isTextImportFile = fileName =>
  /\.(md|markdown|txt)$/i.test(String(fileName || ''));

export const decodeTextContent = raw =>
  String(raw == null ? '' : raw)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

export const deriveImportedTitle = fileName => {
  const base = String(fileName || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.(md|markdown|txt)$/i, '')
    .trim();
  return base || '导入的笔记';
};

/**
 * 读取文本导入文件。
 * @param {string} uri
 * @param {{fs?: Object, maxBytes?: number}} [options]
 * @returns {Promise<string>}
 */
export const readTextImportFile = async (
  uri,
  { fs = RNFS, maxBytes = MAX_TEXT_IMPORT_BYTES } = {},
) => {
  if (!uri) {
    throw new Error('缺少可读取的文件路径');
  }

  let size = null;
  if (fs && typeof fs.stat === 'function') {
    try {
      const info = await fs.stat(uri);
      size = Number(info && info.size);
    } catch (error) {
      size = null;
    }
  }
  if (Number.isFinite(size) && size > maxBytes) {
    throw new Error(
      `文件超过 ${Math.round(maxBytes / 1024 / 1024)}MB，已改为按文件导入`,
    );
  }

  if (!fs || typeof fs.readFile !== 'function') {
    throw new Error('当前环境不支持读取文本文件');
  }
  const raw = await fs.readFile(uri, 'utf8');
  return decodeTextContent(raw);
};

/**
 * 创建文本笔记；调用方在抛错时回退到文件笔记。
 * @param {Object} file DocumentPicker 结果项
 * @param {{api?: Object, fs?: Object, maxBytes?: number}} [options]
 * @returns {Promise<{id: string, title: string, content: string, note: Object}>}
 */
export const createNoteFromTextFile = async (
  file,
  { api = notesApi, fs = RNFS, maxBytes = MAX_TEXT_IMPORT_BYTES } = {},
) => {
  const fileName = String((file && (file.name || file.uri)) || '');
  if (!isTextImportFile(fileName)) {
    throw new Error('仅支持 Markdown/TXT 文件');
  }

  const uri = file && (file.uri || file.fileCopyUri || file.path);
  const content = await readTextImportFile(uri, { fs, maxBytes });
  const title = deriveImportedTitle(fileName);

  const created = await api.createNote({
    title,
    content,
    type: 'markdown',
    noteType: 'markdown',
    tags: [],
    metadata: {
      importedFrom: fileName,
      fileSize:
        file && Number.isFinite(Number(file.size)) ? Number(file.size) : null,
    },
  });

  const data = created && created.data ? created.data : created;
  const id = data && (data._id || data.id);
  if (!id) {
    throw new Error('导入笔记创建失败：服务未返回笔记 ID');
  }

  return {
    id: String(id),
    title,
    content,
    note: data,
  };
};

/**
 * 批量导入 Markdown/TXT（NA-DATA-12）。
 *
 * 选择器支持多选后，单个文件失败不能中断其余文件；返回逐条 created/failed，
 * 调用方据此给出汇总提示，并对失败文件单独回退为「文件笔记」。
 *
 * @param {Array<Object>} files DocumentPicker 结果项
 * @param {{create?: Function, onProgress?: Function}} [options]
 * @returns {Promise<{total:number, created:Array, failed:Array}>}
 */
export const importTextFiles = async (
  files,
  { create = createNoteFromTextFile, onProgress } = {},
) => {
  const list = Array.isArray(files) ? files : [];
  const created = [];
  const failed = [];

  for (let index = 0; index < list.length; index += 1) {
    const file = list[index];
    const label = file?.name || `第 ${index + 1} 个文件`;
    try {
      const imported = await create(file);
      if (!imported || !imported.note) {
        throw new Error('导入笔记创建失败：服务未返回笔记');
      }
      created.push(imported);
    } catch (error) {
      failed.push({ file, name: label, error });
    }
    if (typeof onProgress === 'function') {
      onProgress({
        index: index + 1,
        total: list.length,
        created: created.length,
        failed: failed.length,
      });
    }
  }

  return { total: list.length, created, failed };
};

export default {
  MAX_TEXT_IMPORT_BYTES,
  isTextImportFile,
  decodeTextContent,
  deriveImportedTitle,
  readTextImportFile,
  createNoteFromTextFile,
  importTextFiles,
};
