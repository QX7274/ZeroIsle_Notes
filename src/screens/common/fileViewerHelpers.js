export const buildFileInfo = ({ processedUri, name, stats, fileType }) => ({
  uri: processedUri,
  name: name || stats?.name || '未命名文件',
  size: stats?.size || 0,
  type: fileType,
  lastModified: stats?.mtime,
});

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'heic',
  'heif',
]);
const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'aac',
  'wav',
  'ogg',
  'oga',
  'amr',
  'flac',
]);
const WORD_EXTENSIONS = new Set(['doc', 'docx']);
const PPT_EXTENSIONS = new Set(['ppt', 'pptx']);
const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown']);
const TEXT_EXTENSIONS = new Set(['txt', 'text']);

const getExtension = (...candidates) => {
  for (const candidate of candidates) {
    const value = String(candidate || '').split('?')[0];
    const match = value.match(/\.([a-z0-9]+)$/i);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  return '';
};

const fromExtension = extension => {
  if (extension === 'pdf') {return 'pdf';}
  if (IMAGE_EXTENSIONS.has(extension)) {return 'image';}
  if (AUDIO_EXTENSIONS.has(extension)) {return 'audio';}
  if (WORD_EXTENSIONS.has(extension)) {return extension === 'docx' ? 'docx' : 'doc';}
  if (PPT_EXTENSIONS.has(extension)) {return 'powerpoint';}
  if (MARKDOWN_EXTENSIONS.has(extension)) {return 'markdown';}
  if (TEXT_EXTENSIONS.has(extension)) {return 'text';}
  return '';
};

const fromMimeType = mime => {
  const value = String(mime || '').toLowerCase();
  if (!value.includes('/')) {return '';}
  if (value.startsWith('image/')) {return 'image';}
  if (value.startsWith('audio/')) {return 'audio';}
  if (value === 'application/pdf') {return 'pdf';}
  if (value.includes('wordprocessingml')) {return 'docx';}
  if (value === 'application/msword') {return 'doc';}
  if (value.includes('presentationml') || value === 'application/vnd.ms-powerpoint') {
    return 'powerpoint';
  }
  if (value === 'text/markdown' || value === 'text/x-markdown') {return 'markdown';}
  if (value.startsWith('text/')) {return 'text';}
  return '';
};

/**
 * NA-DATA-13：把路由传入的 type（可能是 MIME、扩展名或内部类型）与文件名
 * 归一成 FileViewerScreen 可渲染的类型。图片/音频此前落到 unknown。
 */
export const resolveFileViewerType = ({ type, name, uri } = {}) => {
  const rawType = String(type || '').toLowerCase();
  const mimeType = fromMimeType(rawType);
  if (mimeType) {
    return mimeType;
  }

  const extension = getExtension(name, uri, rawType);
  const byExtension = fromExtension(extension) || fromExtension(rawType);
  if (byExtension) {
    return byExtension;
  }
  if (rawType) {
    return rawType;
  }
  return 'unknown';
};
