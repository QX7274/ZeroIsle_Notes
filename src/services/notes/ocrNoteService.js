import notesApi from '../api/notesApi';

/**
 * 把 PDF 手写识别结果转成一条 Markdown 笔记（NA-FILE-07）。
 *
 * 统一走 notesApi.createNote：本地落库、待同步标记、OfflineQueue 与搜索索引
 * 都由该路径负责，避免旧 enhancedNoteService 路径「显示已同步但本地查不到」。
 */
export const buildOcrNoteDraft = ({ pdfTitle, page, text } = {}) => {
  const sourceTitle = pdfTitle || 'PDF';
  return {
    title: `来自 ${sourceTitle} 的笔记`,
    content: `> 来源: ${sourceTitle} (第 ${page} 页)\n\n${text || ''}`,
    type: 'markdown',
    noteType: 'markdown',
    tags: [],
  };
};

export const createNoteFromRecognition = async (params = {}, { api = notesApi } = {}) => {
  const created = await api.createNote(buildOcrNoteDraft(params));
  const data = created && created.data ? created.data : created;
  const id = data && (data._id || data.id);
  if (!id) {
    throw new Error('创建笔记失败：服务未返回笔记 ID');
  }
  return { id: String(id), note: data };
};
