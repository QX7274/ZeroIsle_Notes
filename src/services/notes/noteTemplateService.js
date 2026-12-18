/**
 * 笔记模板创建服务。
 *
 * 模板新建此前直接在 HomeScreen 写 Realm：没有 owner、没有 OfflineQueue、
 * 也不会上行；随后又跳 CardNote，把 markdown 模板改成 card 类型。
 * 这里统一走 notesApi.createNote，保证模板笔记与普通笔记同一条写路径。
 */
import notesApi from '../api/notesApi';

export const applyTemplateVariables = (content, now = new Date()) =>
  String(content || '').replace(/\{\{date\}\}/g, now.toLocaleDateString());

const resolveCreatedNoteId = created => {
  const data = created && created.data ? created.data : created;
  return data && (data._id || data.id);
};

/**
 * @param {Object} template {id,title,content}
 * @param {Object} [options]
 * @param {Object} [options.api] 注入 notesApi（测试用）
 * @param {Date} [options.now] 模板变量时间
 * @returns {Promise<{id:string,title:string,content:string}>}
 */
export const createNoteFromTemplate = async (template, { api = notesApi, now = new Date() } = {}) => {
  if (!template || typeof template !== 'object') {
    throw new Error('模板不存在');
  }
  const title = String(template.title || '').trim();
  if (!title) {
    throw new Error('模板标题不能为空');
  }

  const content = applyTemplateVariables(template.content, now);
  const created = await api.createNote({
    title,
    content,
    type: 'markdown',
    noteType: 'markdown',
    tags: [],
  });

  const createdId = resolveCreatedNoteId(created);
  if (!createdId) {
    throw new Error('模板笔记创建失败：服务未返回笔记 ID');
  }

  return {
    id: String(createdId),
    title,
    content,
    // 供首页立刻加入 Redux 列表，避免返回首页后要等下一次冷启动才看到新笔记。
    note: created && created.data ? created.data : created,
  };
};

export default { applyTemplateVariables, createNoteFromTemplate };
