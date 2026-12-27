/**
 * 全量归档（数据自由）：JSON/ZIP 导出与导入，以及 Obsidian/Notion Markdown ZIP 迁移。
 *
 * 设计目标：
 * - JSON 归档保留笔记正文、标签、时间、扩展字段与附件元数据（可选内嵌本地附件 base64）；
 * - ZIP 归档同时包含 `zeroisle-archive.json`（完整恢复用）与 `markdown/*.md`（人类可读/可迁移）；
 * - 导入统一走 notesApi.createNote，自动获得 owner、离线队列、上行与搜索索引；
 * - 对损坏条目逐条降级并返回失败清单，不因单条失败丢掉整批数据。
 */
import JSZip from 'jszip';
import RNFS from 'react-native-fs';
import notesApi from '../api/notesApi';
import realmService from '../database/realmService';
import { getCurrentSyncUserId, isOwnedByUser } from '../sync/syncOwner';

export const ARCHIVE_FORMAT = 'zeroisle-notes-archive';
export const ARCHIVE_VERSION = 1;
export const ARCHIVE_JSON_NAME = 'zeroisle-archive.json';
export const MAX_ARCHIVE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ARCHIVE_TOTAL_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_ARCHIVE_IMPORT_NOTES = 2000;
export const MAX_MARKDOWN_ARCHIVE_FILE_BYTES = 2 * 1024 * 1024;

const EXTENDED_NOTE_FIELDS = [
  'pages',
  'pdfText',
  'pdfAnnotations',
  'pdfBookmarks',
  'strokeData',
  'viewport',
  'canvasStyle',
  'noteStyle',
  'pageStyle',
  'currentPage',
  'totalPages',
  'cardStyle',
  'cardData',
  'audioFiles',
  'word_count',
  'file_name',
  'file_type',
];

const toIso = value => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
};

const toList = value => {
  if (Array.isArray(value)) {
    return value;
  }
  if (value && typeof value.length === 'number') {
    try {
      return Array.from(value);
    } catch (error) {
      return [];
    }
  }
  return [];
};

export const sanitizeArchiveFileName = (name, fallback = '未命名') => {
  const cleaned = String(name === null || name === undefined ? '' : name)
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 100);
  return cleaned || fallback;
};

const toArchiveAttachment = attachment => {
  if (!attachment || typeof attachment !== 'object') {
    return null;
  }
  return {
    _id: attachment._id ? String(attachment._id) : undefined,
    name: String(attachment.name || attachment.file_name || '附件'),
    type: String(attachment.type || attachment.mimeType || ''),
    url: attachment.url ? String(attachment.url) : '',
    local_path: attachment.local_path || attachment.localPath || null,
    size: Number.isFinite(Number(attachment.size)) ? Number(attachment.size) : null,
    created_at: toIso(attachment.created_at),
    updated_at: toIso(attachment.updated_at),
  };
};

/**
 * Realm/普通笔记对象 → 可移植归档条目（纯函数）。
 */
export const toArchiveNote = note => {
  if (!note || typeof note !== 'object') {
    return null;
  }
  const type = String(note.type || note.noteType || 'markdown');
  const entry = {
    id: String(note._id !== undefined && note._id !== null ? note._id : note.id || ''),
    title: String(note.title || ''),
    content: String(note.content || ''),
    type,
    noteType: String(note.noteType || type),
    tags: toList(note.tags).map(String),
    color: note.color || null,
    is_favorite: note.is_favorite === true,
    is_pinned: note.is_pinned === true,
    is_archived: note.is_archived === true,
    is_public: note.is_public === true,
    created_at: toIso(note.created_at),
    updated_at: toIso(note.updated_at || note.updatedAt),
    metadata: typeof note.metadata === 'string' ? note.metadata : '{}',
    attachments: toList(note.attachments)
      .map(toArchiveAttachment)
      .filter(Boolean),
  };
  EXTENDED_NOTE_FIELDS.forEach(field => {
    if (note[field] !== undefined && note[field] !== null) {
      entry[field] = note[field];
    }
  });
  return entry;
};

const normalizeImportedNote = raw => {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const title = String(raw.title === null || raw.title === undefined ? '' : raw.title).trim();
  const type = String(raw.noteType || raw.type || 'markdown');
  const note = {
    id: String(raw.id || raw._id || ''),
    title: title || '未命名笔记',
    content: String(raw.content === null || raw.content === undefined ? '' : raw.content),
    type,
    noteType: type,
    tags: toList(raw.tags).map(tag => String(tag).trim()).filter(Boolean),
    color: raw.color || null,
    is_favorite: raw.is_favorite === true,
    is_pinned: raw.is_pinned === true,
    is_archived: raw.is_archived === true,
    is_public: raw.is_public === true,
    created_at: raw.created_at || null,
    updated_at: raw.updated_at || null,
    metadata: typeof raw.metadata === 'string' ? raw.metadata : '{}',
    attachments: toList(raw.attachments)
      .filter(item => item && typeof item === 'object')
      .map(item => ({
        _id: item._id ? String(item._id) : undefined,
        name: String(item.name || item.file_name || '附件'),
        type: String(item.type || ''),
        url: item.url ? String(item.url) : '',
        local_path: item.local_path || null,
        size: Number.isFinite(Number(item.size)) ? Number(item.size) : null,
        created_at: item.created_at || null,
        updated_at: item.updated_at || null,
        dataBase64: typeof item.dataBase64 === 'string' ? item.dataBase64 : undefined,
      })),
  };
  EXTENDED_NOTE_FIELDS.forEach(field => {
    if (raw[field] !== undefined && raw[field] !== null) {
      note[field] = raw[field];
    }
  });
  return note;
};

/** 校验并解析归档 JSON（字符串或对象）。 */
export const parseArchiveDocument = input => {
  let doc = input;
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input);
    } catch (error) {
      throw new Error('归档文件不是有效的 JSON');
    }
  }
  if (!doc || typeof doc !== 'object' || doc.format !== ARCHIVE_FORMAT) {
    throw new Error('不支持的归档格式（缺少 zeroisle-notes-archive 标识）');
  }
  const version = Number(doc.version);
  if (!Number.isFinite(version) || version < 1) {
    throw new Error('归档版本无效');
  }
  if (version > ARCHIVE_VERSION) {
    throw new Error('归档版本较新，请升级应用后再导入');
  }
  if (!Array.isArray(doc.notes)) {
    throw new Error('归档缺少 notes 列表');
  }
  const notes = [];
  doc.notes.forEach(raw => {
    const normalized = normalizeImportedNote(raw);
    if (normalized) {
      notes.push(normalized);
    }
  });
  return {
    format: ARCHIVE_FORMAT,
    version,
    exportedAt: doc.exportedAt || null,
    notes,
  };
};

/** 构建归档文档。 */
export const buildArchiveDocument = (archiveNotes, { exportedAt = new Date() } = {}) => {
  const notes = (Array.isArray(archiveNotes) ? archiveNotes : []).filter(Boolean);
  return {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    exportedAt: toIso(exportedAt),
    noteCount: notes.length,
    notes,
  };
};

const localFilePath = value => {
  const text = String(value || '').trim();
  if (!text) {
    return null;
  }
  if (/^https?:\/\//i.test(text)) {
    return null;
  }
  return text.startsWith('file://') ? decodeURIComponent(text.slice(7)) : text;
};

const readLocalAttachment = async (
  attachment,
  { fs, maxFileBytes, remainingBytes },
) => {
  const base = { ...attachment };
  const path = localFilePath(
    attachment.local_path || attachment.localPath || attachment.path || attachment.uri,
  );
  if (
    !path ||
    !fs ||
    typeof fs.readFile !== 'function' ||
    !base.url && !path
  ) {
    return { attachment: base, bytes: 0, skipped: false };
  }
  try {
    let size = base.size;
    if (typeof fs.stat === 'function') {
      try {
        const info = await fs.stat(path);
        if (info && Number.isFinite(Number(info.size))) {
          size = Number(info.size);
        }
      } catch (error) {
        // stat 失败时继续尝试读取；读取失败会落入 skip。
      }
    }
    if (Number.isFinite(size) && size > maxFileBytes) {
      return { attachment: base, bytes: 0, skipped: true };
    }
    if (Number.isFinite(size) && size > remainingBytes) {
      return { attachment: base, bytes: 0, skipped: true };
    }
    const base64 = await fs.readFile(path, 'base64');
    if (typeof base64 !== 'string' || base64.length === 0) {
      return { attachment: base, bytes: 0, skipped: true };
    }
    const estimatedBytes = Math.floor((base64.length * 3) / 4);
    if (estimatedBytes > maxFileBytes || estimatedBytes > remainingBytes) {
      return { attachment: base, bytes: 0, skipped: true };
    }
    return {
      attachment: { ...base, dataBase64: base64, size: size || estimatedBytes },
      bytes: estimatedBytes,
      skipped: false,
    };
  } catch (error) {
    return { attachment: base, bytes: 0, skipped: true };
  }
};

const ensureDirectory = async (fs, directory) => {
  if (!fs || typeof fs.mkdir !== 'function' || !directory) {
    return;
  }
  try {
    await fs.mkdir(directory);
  } catch (error) {
    // 目录已存在是正常情况。
  }
};

const defaultExportDirectory = fs =>
  `${(fs && (fs.DocumentDirectoryPath || fs.CachesDirectoryPath)) || ''}/exports`;

const timestampName = now => toIso(now).replace(/[:.]/g, '-');

/**
 * 导出当前账号全部未删除笔记的全量归档。
 * @param {Object} [options]
 */
export const exportLibraryArchive = async ({
  format = 'json',
  realm,
  fs = RNFS,
  zipImpl = JSZip,
  currentUserId,
  includeAttachments = false,
  directory,
  fileName,
  now = new Date(),
  maxAttachmentBytes = MAX_ARCHIVE_ATTACHMENT_BYTES,
  maxTotalAttachmentBytes = MAX_ARCHIVE_TOTAL_ATTACHMENT_BYTES,
} = {}) => {
  const realmInstance = realm || (await realmService.getRealm());
  const ownerId = currentUserId === undefined ? await getCurrentSyncUserId() : currentUserId;
  let rows = [];
  try {
    rows = Array.from(realmInstance.objects('Note').filtered('is_deleted == false') || []);
  } catch (error) {
    throw new Error('读取本地笔记失败，无法导出归档');
  }
  const notes = rows.filter(
    note => note && note.is_deleted !== true && isOwnedByUser(note, ownerId),
  );

  const archiveNotes = [];
  let skippedAttachments = 0;
  let remainingAttachmentBytes = maxTotalAttachmentBytes;

  for (let i = 0; i < notes.length; i += 1) {
    const exported = toArchiveNote(notes[i]);
    if (!exported) {
      continue;
    }
    if (includeAttachments && exported.attachments.length > 0) {
      const processed = [];
      for (let j = 0; j < exported.attachments.length; j += 1) {
        const result = await readLocalAttachment(exported.attachments[j], {
          fs,
          maxFileBytes: maxAttachmentBytes,
          remainingBytes: remainingAttachmentBytes,
        });
        remainingAttachmentBytes -= result.bytes;
        if (result.skipped) {
          skippedAttachments += 1;
        }
        processed.push(result.attachment);
      }
      exported.attachments = processed;
    }
    archiveNotes.push(exported);
  }

  const document = buildArchiveDocument(archiveNotes, { exportedAt: now });
  const baseDirectory = directory || defaultExportDirectory(fs);
  await ensureDirectory(fs, baseDirectory);
  const stamp = timestampName(now);

  if (format === 'zip') {
    const zip = new zipImpl();
    zip.file(ARCHIVE_JSON_NAME, JSON.stringify(document, null, 2));
    const usedNames = new Map();
    archiveNotes.forEach((note, index) => {
      const baseName = sanitizeArchiveFileName(note.title, `笔记-${index + 1}`);
      const count = (usedNames.get(baseName.toLowerCase()) || 0) + 1;
      usedNames.set(baseName.toLowerCase(), count);
      const fileBase = count > 1 ? `${baseName} (${count})` : baseName;
      const extension = note.noteType === 'text' || note.noteType === 'txt' ? 'txt' : 'md';
      zip.file(`markdown/${fileBase}.${extension}`, note.content || '');
      if (includeAttachments && Array.isArray(note.attachments)) {
        note.attachments.forEach((attachment, attachmentIndex) => {
          if (attachment && typeof attachment.dataBase64 === 'string') {
            zip.file(
              `attachments/${sanitizeArchiveFileName(note.id || `note-${index + 1}`)}/${sanitizeArchiveFileName(attachment.name, `附件-${attachmentIndex + 1}`)}`,
              attachment.dataBase64,
              { base64: true },
            );
          }
        });
      }
    });
    const base64 = await zip.generateAsync({ type: 'base64' });
    const name = fileName || `zeroisle-archive-${stamp}.zip`;
    const path = `${baseDirectory}/${sanitizeArchiveFileName(name, `zeroisle-archive-${stamp}.zip`)}`;
    await fs.writeFile(path, base64, 'base64');
    return {
      path,
      format: 'zip',
      notesCount: archiveNotes.length,
      skippedAttachments,
      document,
    };
  }

  const name = fileName || `zeroisle-archive-${stamp}.json`;
  const path = `${baseDirectory}/${sanitizeArchiveFileName(name, `zeroisle-archive-${stamp}.json`)}`;
  const json = JSON.stringify(document, null, 2);
  await fs.writeFile(path, json, 'utf8');
  return {
    path,
    format: 'json',
    notesCount: archiveNotes.length,
    skippedAttachments,
    document,
  };
};

const buildCreatePayload = (entry, attachments) => {
  const payload = {
    title: entry.title || '未命名笔记',
    content: entry.content || '',
    type: entry.noteType || entry.type || 'markdown',
    noteType: entry.noteType || entry.type || 'markdown',
    tags: Array.isArray(entry.tags) ? entry.tags : [],
  };
  if (entry.color) {
    payload.color = entry.color;
  }
  if (entry.is_favorite) {
    payload.is_favorite = true;
  }
  if (entry.is_pinned) {
    payload.is_pinned = true;
  }
  if (entry.is_archived) {
    payload.is_archived = true;
  }
  if (entry.metadata && entry.metadata !== '{}') {
    payload.metadata = entry.metadata;
  }
  EXTENDED_NOTE_FIELDS.forEach(field => {
    if (entry[field] !== undefined && entry[field] !== null) {
      payload[field] = entry[field];
    }
  });
  if (attachments && attachments.length > 0) {
    payload.attachments = attachments;
  }
  return payload;
};

const prepareArchiveAttachments = async (
  entry,
  { fs, directory, now },
) => {
  const rawAttachments = Array.isArray(entry.attachments) ? entry.attachments : [];
  const attachments = [];
  let imported = 0;
  let skipped = 0;
  for (let i = 0; i < rawAttachments.length; i += 1) {
    const raw = rawAttachments[i];
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const name = sanitizeArchiveFileName(raw.name, `附件-${i + 1}`);
    let localPath = null;
    if (typeof raw.dataBase64 === 'string' && raw.dataBase64.length > 0) {
      if (fs && typeof fs.writeFile === 'function') {
        try {
          const targetDirectory =
            directory ||
            `${(fs && (fs.DocumentDirectoryPath || fs.CachesDirectoryPath)) || ''}/archive_attachments`;
          await ensureDirectory(fs, targetDirectory);
          localPath = `${targetDirectory}/${sanitizeArchiveFileName(entry.id, 'note')}-${Date.now()}-${i}-${name}`;
          await fs.writeFile(localPath, raw.dataBase64, 'base64');
          imported += 1;
        } catch (error) {
          localPath = null;
          skipped += 1;
        }
      } else {
        skipped += 1;
      }
    }
    const url = raw.url || (localPath ? `file://${localPath}` : '');
    if (!url) {
      if (!localPath) {
        skipped += 1;
      }
      continue;
    }
    const created = raw.created_at ? new Date(raw.created_at) : now;
    const updated = raw.updated_at ? new Date(raw.updated_at) : now;
    attachments.push({
      _id: String(raw._id || `archive-${Date.now()}-${i}`),
      name,
      type: String(raw.type || ''),
      url: String(url),
      local_path: localPath || raw.local_path || null,
      size: Number.isFinite(Number(raw.size)) ? Number(raw.size) : null,
      created_at: Number.isNaN(created.getTime()) ? now : created,
      updated_at: Number.isNaN(updated.getTime()) ? now : updated,
    });
  }
  return { attachments, imported, skipped };
};

const createNoteFromArchiveEntry = async (
  entry,
  { api, fs, directory, now },
) => {
  const attachmentResult = await prepareArchiveAttachments(entry, {
    fs,
    directory,
    now,
  });
  const payload = buildCreatePayload(entry, attachmentResult.attachments);
  const created = await api.createNote(payload);
  const data = created && created.data ? created.data : created;
  const id = data && (data._id || data.id);
  if (!id) {
    throw new Error('导入失败：服务未返回笔记 ID');
  }
  return {
    id: String(id),
    title: payload.title,
    attachmentsImported: attachmentResult.imported,
    attachmentsSkipped: attachmentResult.skipped,
  };
};

/**
 * 导入全量归档（JSON 字符串或对象）。
 */
export const importLibraryDocument = async (
  input,
  { api = notesApi, fs = RNFS, directory, now = new Date(), maxNotes = MAX_ARCHIVE_IMPORT_NOTES } = {},
) => {
  const parsed = parseArchiveDocument(input);
  if (parsed.notes.length > maxNotes) {
    throw new Error(`归档包含 ${parsed.notes.length} 条笔记，超过单次导入上限 ${maxNotes}`);
  }
  const imported = [];
  const failed = [];
  let attachmentsImported = 0;
  let attachmentsSkipped = 0;

  for (let i = 0; i < parsed.notes.length; i += 1) {
    const entry = parsed.notes[i];
    try {
      const result = await createNoteFromArchiveEntry(entry, {
        api,
        fs,
        directory,
        now,
      });
      imported.push(result);
      attachmentsImported += result.attachmentsImported;
      attachmentsSkipped += result.attachmentsSkipped;
    } catch (error) {
      failed.push({ index: i, title: entry.title, error: error?.message || '导入失败' });
    }
  }

  return {
    format: ARCHIVE_FORMAT,
    total: parsed.notes.length,
    imported: imported.length,
    failed: failed.length,
    failures: failed.slice(0, 20),
    importedIds: imported.map(item => item.id),
    attachmentsImported,
    attachmentsSkipped,
  };
};

const stripBomAndNormalize = text =>
  String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

/**
 * 从 Markdown 路径/正文推断标题：
 * - 优先 YAML frontmatter title；
 * - 其次文件名（去掉 Notion 导出的 32 位 hash 与扩展名）；
 * - 最后取首个 H1。
 */
export const deriveMarkdownTitle = (filePath, content) => {
  const text = String(content || '');
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(text);
  if (frontmatter) {
    const titleMatch = /^title:\s*["']?(.+?)["']?\s*$/m.exec(frontmatter[1]);
    if (titleMatch && titleMatch[1].trim()) {
      return titleMatch[1].trim();
    }
  }
  const base = String(filePath || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/\s+[0-9a-f]{32}$/i, '')
    .trim();
  if (base) {
    return base;
  }
  const h1 = /^#\s+(.+)$/m.exec(text);
  return h1 && h1[1].trim() ? h1[1].trim() : '导入的笔记';
};

const extractMarkdownEntries = async (zip, { maxFileBytes = MAX_MARKDOWN_ARCHIVE_FILE_BYTES } = {}) => {
  const entries = [];
  let skipped = 0;
  const names = Object.keys(zip.files || {});
  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    const file = zip.files[name];
    if (!file || file.dir) {
      continue;
    }
    const baseName = name.split('/').pop() || '';
    if (
      name.startsWith('__MACOSX/') ||
      baseName.startsWith('.') ||
      !/\.(md|markdown|txt)$/i.test(baseName)
    ) {
      continue;
    }
    try {
      const raw = await file.async('string');
      const content = stripBomAndNormalize(raw);
      if (content.length > maxFileBytes) {
        skipped += 1;
        continue;
      }
      entries.push({
        path: name,
        title: deriveMarkdownTitle(name, content),
        content,
      });
    } catch (error) {
      skipped += 1;
    }
  }
  return { entries, skipped };
};

/**
 * 导入 Markdown 条目列表（Obsidian/Notion 导出的 Markdown 文件）。
 */
export const importMarkdownEntries = async (
  entries,
  { api = notesApi, maxNotes = MAX_ARCHIVE_IMPORT_NOTES, now = new Date() } = {},
) => {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length > maxNotes) {
    throw new Error(`Markdown 文件数量 ${list.length} 超过单次导入上限 ${maxNotes}`);
  }
  const imported = [];
  const failed = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    try {
      const title = String(entry.title || deriveMarkdownTitle(entry.path, entry.content) || '导入的笔记').trim();
      const created = await api.createNote({
        title,
        content: String(entry.content || ''),
        type: 'markdown',
        noteType: 'markdown',
        tags: [],
        metadata: JSON.stringify({ importedFrom: entry.path || title, importKind: 'markdown-archive' }),
      });
      const data = created && created.data ? created.data : created;
      const id = data && (data._id || data.id);
      if (!id) {
        throw new Error('服务未返回笔记 ID');
      }
      imported.push({ id: String(id), title });
    } catch (error) {
      failed.push({ index: i, path: entry.path || '', error: error?.message || '导入失败' });
    }
  }
  return {
    format: 'markdown-archive',
    total: list.length,
    imported: imported.length,
    failed: failed.length,
    failures: failed.slice(0, 20),
    importedIds: imported.map(item => item.id),
  };
};

/**
 * 导入 ZIP：若包含 `zeroisle-archive.json` 则走全量归档恢复；
 * 否则按 Obsidian / Notion 导出的 Markdown 文件逐篇导入。
 */
export const importZipArchive = async (
  base64,
  {
    zipImpl = JSZip,
    api = notesApi,
    fs = RNFS,
    directory,
    now = new Date(),
    maxNotes = MAX_ARCHIVE_IMPORT_NOTES,
    maxFileBytes = MAX_MARKDOWN_ARCHIVE_FILE_BYTES,
  } = {},
) => {
  if (typeof base64 !== 'string' || !base64) {
    throw new Error('缺少 ZIP 文件内容');
  }
  let zip;
  try {
    zip = await zipImpl.loadAsync(base64, { base64: true });
  } catch (error) {
    throw new Error('无法解析 ZIP 文件');
  }
  const names = Object.keys(zip.files || {});
  const archiveName = names.find(
    name => !zip.files[name].dir && /(^|\/)zeroisle-archive\.json$/i.test(name),
  );
  if (archiveName) {
    const text = await zip.files[archiveName].async('string');
    const result = await importLibraryDocument(text, {
      api,
      fs,
      directory,
      now,
      maxNotes,
    });
    return { ...result, source: 'zip-archive' };
  }
  const { entries, skipped } = await extractMarkdownEntries(zip, { maxFileBytes });
  if (entries.length === 0) {
    throw new Error('ZIP 中没有可导入的 Markdown/TXT 文件');
  }
  const result = await importMarkdownEntries(entries, { api, maxNotes, now });
  return { ...result, source: 'markdown-zip', skippedFiles: skipped };
};

export default {
  ARCHIVE_FORMAT,
  ARCHIVE_VERSION,
  ARCHIVE_JSON_NAME,
  MAX_ARCHIVE_ATTACHMENT_BYTES,
  MAX_ARCHIVE_TOTAL_ATTACHMENT_BYTES,
  MAX_ARCHIVE_IMPORT_NOTES,
  sanitizeArchiveFileName,
  toArchiveNote,
  parseArchiveDocument,
  buildArchiveDocument,
  exportLibraryArchive,
  importLibraryDocument,
  deriveMarkdownTitle,
  importMarkdownEntries,
  importZipArchive,
};
