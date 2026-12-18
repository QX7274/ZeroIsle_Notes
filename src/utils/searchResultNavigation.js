/**
 * 搜索结果 → 本地笔记 → 正确页面。
 *
 * 背景（NA-SEARCH-01/02）：
 * - 在线搜索结果是 SearchIndex 文档，`id` 是索引 id，真正对象 id 在 `object_id`；
 * - 离线搜索结果是 `{_id: entity_id}`，没有 `id`，旧 keyExtractor 直接崩溃；
 * - 结果类型只有 `note`，但真实笔记可能是文本/Markdown/卡片/分页/画布/PDF，
 *   旧 switch 把所有 note 都送进 FluidPagedNote。
 *
 * 本模块先按 id/server_id 找到本地 Note，再用本地 `noteType/type` 决定页面；
 * 找不到本地 Note 时退回结果自身字段。
 */
import { parseNoteMetadata } from './noteMetadata';

const asLower = value => String(value || '').toLowerCase();

const nonEmpty = value =>
  value !== undefined && value !== null && String(value) !== '';

export const getSearchResultEntityId = result => {
  if (!result) {
    return null;
  }
  const id =
    result.object_id ??
    result.objectId ??
    result._id ??
    result.entity_id ??
    result.id;
  return nonEmpty(id) ? String(id) : null;
};

// NA-SEARCH-17：结果类型必须按真实笔记类型显示。
// 旧渲染只区分 note/tag/其它，其余一律显示「知识点」，
// 于是 PDF/画布/分页手写结果都被标成知识点。
const SEARCH_RESULT_TYPE_LABELS = Object.freeze({
  tag: '标签',
  category: '分类',
  knowledge: '知识点',
  knowledge_node: '知识点',
  text: '文本笔记',
  markdown: 'Markdown 笔记',
  md: 'Markdown 笔记',
  card: '卡片笔记',
  paged_note: '分页手写',
  paged: '分页手写',
  fluid_paged: '分页手写',
  canvas: '无限画布',
  pdf: 'PDF',
  doc: 'Word 文档',
  docx: 'Word 文档',
  word: 'Word 文档',
  ppt: 'PPT 演示',
  pptx: 'PPT 演示',
  image: '图片',
  audio: '音频',
  video: '视频',
  file: '文件',
  note: '笔记',
  transcription: '语音转写',
  community_post: '社区帖子',
  community_comment: '社区评论',
});

/**
 * 搜索结果的中文类型标签。
 * @param {Object} result 搜索结果
 * @returns {string}
 */
export const getSearchResultTypeLabel = result => {
  // 子类型优先：在线索引常见 `{type:'note', note_type:'pdf'}`，
  // 先读 type 会把具体类型吞成「笔记」。
  const type = asLower(
    result?.noteType ||
      result?.note_type ||
      result?.type ||
      result?.entity_type ||
      result?.sourceType,
  );
  return SEARCH_RESULT_TYPE_LABELS[type] || '笔记';
};

/** 在线结果只有服务端 id；本地笔记的 metadata.server_id 才是桥。 */
export const findLocalNoteForSearchResult = (realm, result) => {
  if (!realm || !result) {
    return null;
  }

  const directId = nonEmpty(result._id)
    ? String(result._id)
    : nonEmpty(result.entity_id)
      ? String(result.entity_id)
      : null;
  if (directId) {
    try {
      const hit = realm.objectForPrimaryKey?.('Note', directId);
      if (hit) {
        return hit;
      }
    } catch (error) {
      // objectForPrimaryKey 在精简 mock 中可能不存在，继续按 server_id 找。
    }
  }

  const serverId = nonEmpty(result.object_id)
    ? String(result.object_id)
    : nonEmpty(result.objectId)
      ? String(result.objectId)
      : null;
  if (!serverId) {
    return null;
  }

  try {
    const candidates = realm.objects('Note').filtered('metadata CONTAINS $0', serverId);
    for (const note of candidates) {
      if (String(parseNoteMetadata(note.metadata).server_id || '') === serverId) {
        return note;
      }
    }
  } catch (error) {
    // Realm 查询不可用时退回结果自身字段。
  }

  return null;
};

const pickNoteId = (result, localNote) => {
  const candidates = [
    localNote?._id,
    result?._id,
    result?.entity_id,
    result?.object_id,
    result?.objectId,
    result?.id,
  ];
  const found = candidates.find(nonEmpty);
  return found == null ? null : String(found);
};

const pickUri = (result, localNote) => {
  const candidates = [
    localNote?.file_uri,
    localNote?.uri,
    localNote?.file_path,
    localNote?.path,
    localNote?.pdfPath,
    localNote?.url,
    result?.file_uri,
    result?.uri,
    result?.file_path,
    result?.path,
    result?.url,
  ];
  const found = candidates.find(nonEmpty);
  return found == null ? null : String(found);
};

const pickName = (result, localNote, fallback) => {
  const candidates = [
    localNote?.file_name,
    localNote?.title,
    result?.file_name,
    result?.fileName,
    result?.title,
    result?.name,
    fallback,
  ];
  const found = candidates.find(nonEmpty);
  return found == null ? '' : String(found);
};

const fileViewerForName = (name, uri, noteId, title) => {
  const lower = asLower(name || uri);
  const extension = lower.includes('.') ? lower.split('.').pop() : '';

  if (extension === 'pdf') {
    return { screen: 'PDFViewer', params: { uri, title, noteId } };
  }
  if (extension === 'doc' || extension === 'docx') {
    return { screen: 'DocViewer', params: { uri, title, noteId } };
  }
  if (extension === 'ppt' || extension === 'pptx') {
    return { screen: 'PPTViewer', params: { uri, title, noteId } };
  }
  if (extension === 'md' || extension === 'markdown') {
    return { screen: 'MarkdownViewer', params: { uri, title, noteId } };
  }
  return {
    screen: 'FileViewer',
    params: { uri, name: name || title, type: extension || 'file', noteId },
  };
};

/**
 * 生成导航目标；非笔记类结果（tag/knowledge）也在这里处理。
 * @param {Object} result 搜索结果
 * @param {Object|null} localNote 本地 Realm Note（可空）
 * @returns {{screen:string, params:Object}|null} null 表示缺少可打开的文件/ID
 */
export const buildSearchResultNavigation = (result, localNote) => {
  if (!result) {
    return null;
  }

  const resultType = asLower(result.type || result.entity_type || result.content_type);
  const title = String(
    result.title || result.displayTitle || result.name || result.file_name || '未命名',
  );

  if (resultType === 'tag') {
    return {
      screen: 'TagNotes',
      params: {
        tagId: getSearchResultEntityId(result),
        tagName: title,
      },
    };
  }

  if (resultType === 'knowledge' || resultType === 'knowledge_node') {
    return {
      screen: 'NodeDetail',
      params: { nodeId: getSearchResultEntityId(result) },
    };
  }

  const noteId = pickNoteId(result, localNote);
  if (!noteId) {
    return null;
  }

  const noteType = asLower(
    localNote?.noteType ||
      localNote?.note_type ||
      localNote?.type ||
      result.note_type ||
      result.noteType ||
      result.type ||
      result.entity_type,
  );
  const uri = pickUri(result, localNote);
  const content = localNote?.content ?? result.content ?? '';
  const name = pickName(result, localNote, title);

  if (noteType === 'paged_note' || noteType === 'paged' || noteType === 'fluid_paged') {
    return {
      screen: 'FluidPagedNote',
      params: { noteId, title, content },
    };
  }

  if (noteType === 'canvas') {
    return {
      screen: 'InfiniteCanvas',
      params: { noteId, title, content },
    };
  }

  if (noteType === 'text' || noteType === 'markdown') {
    // 文本/Markdown 笔记统一进 NoteEditor；文件型 Markdown 由下面 file 分支处理。
    return {
      screen: 'NoteEditor',
      params: { noteId, title, content },
    };
  }

  if (noteType === 'card') {
    return {
      screen: 'CardNote',
      params: { noteId, title, content },
    };
  }

  if (noteType === 'pdf') {
    return uri ? { screen: 'PDFViewer', params: { uri, title, noteId } } : null;
  }

  if (noteType === 'doc' || noteType === 'docx' || noteType === 'word') {
    return uri ? { screen: 'DocViewer', params: { uri, title, noteId } } : null;
  }

  if (noteType === 'ppt' || noteType === 'pptx') {
    return uri ? { screen: 'PPTViewer', params: { uri, title, noteId } } : null;
  }

  if (noteType === 'md') {
    return uri ? { screen: 'MarkdownViewer', params: { uri, title, noteId } } : null;
  }

  if (noteType === 'file') {
    return uri ? fileViewerForName(name, uri, noteId, title) : null;
  }

  if (noteType === 'image' || noteType === 'audio' || noteType === 'video') {
    return uri
      ? {
          screen: 'FileViewer',
          params: { uri, name: name || title, type: noteType, noteId },
        }
      : null;
  }

  if (noteType === 'note' || noteType === '') {
    // 在线结果只有 index_type=note，本地又没找到时，按文件扩展名兜底。
    if (uri) {
      return fileViewerForName(name, uri, noteId, title);
    }
    // 只有服务端 id、本机没有对应 Note：不能盲开 FluidPagedNote（它按本地 id 查）。
    // 离线结果带 `_id`/`entity_id`，仍允许按本地 id 打开。
    if (!localNote && !nonEmpty(result._id) && !nonEmpty(result.entity_id)) {
      return null;
    }
  }

  return {
    screen: 'FluidPagedNote',
    params: { noteId, title, content },
  };
};
