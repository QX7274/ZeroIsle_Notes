/**
 * 空白文本/Markdown 笔记创建服务（NA-HOME-02）。
 *
 * 首页此前只能创建分页手写笔记；「新建笔记」入口永远打开纸张样式选择，
 * 文本/Markdown 笔记只能靠导入。这里统一走 notesApi.createNote，
 * 保证 owner、OfflineQueue、上行与本地索引与普通笔记一致。
 */
import notesApi from '../api/notesApi';

export const DEFAULT_TEXT_NOTE_TITLE = '未命名笔记';

const resolveCreatedData = created =>
  created && created.data ? created.data : created;

/**
 * @param {Object} [options]
 * @param {string} [options.title]
 * @param {string} [options.content]
 * @param {'text'|'markdown'} [options.noteType] 笔记类型（复制 Markdown 笔记时保留）
 * @param {Array<string>} [options.tags] 标签名数组（默认为空）
 * @param {string|null} [options.categoryId] 分类 id
 * @param {string|null} [options.color] 笔记颜色
 * @param {Object} [deps]
 * @param {Object} [deps.api] 注入 notesApi（测试用）
 * @returns {Promise<{id:string,title:string,note:Object}>}
 */
export const createBlankTextNote = async (
  {
    title = DEFAULT_TEXT_NOTE_TITLE,
    content = '',
    noteType = 'text',
    tags = [],
    categoryId = null,
    color = null,
  } = {},
  { api = notesApi } = {},
) => {
  const finalTitle = String(title || '').trim() || DEFAULT_TEXT_NOTE_TITLE;
  const finalType = noteType === 'markdown' ? 'markdown' : 'text';
  const created = await api.createNote({
    title: finalTitle,
    content: String(content || ''),
    type: finalType,
    noteType: finalType,
    tags: Array.isArray(tags) ? tags : [],
    ...(categoryId ? { category_id: categoryId } : {}),
    ...(color ? { color } : {}),
  });

  const data = resolveCreatedData(created);
  const id = data && (data._id || data.id);
  if (!id) {
    throw new Error('创建文本笔记失败：服务未返回笔记 ID');
  }

  return {
    id: String(id),
    title: data.title || finalTitle,
    note: data,
  };
};

export default { DEFAULT_TEXT_NOTE_TITLE, createBlankTextNote };
