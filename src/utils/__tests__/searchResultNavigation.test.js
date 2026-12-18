/**
 * 搜索结果跳转（NA-SEARCH-01/02）：
 * - 离线结果没有 id，只有 _id；在线结果的实体 id 在 object_id；
 * - 真正的页面由本地笔记 noteType/type 决定，不能把所有 note 都送进分页笔记。
 */
const {
  getSearchResultEntityId,
  findLocalNoteForSearchResult,
  buildSearchResultNavigation,
  getSearchResultTypeLabel,
} = require('../searchResultNavigation');

const makeRealm = notes => ({
  objectForPrimaryKey: (schema, id) => notes.find(note => note._id === id) || null,
  objects: () => ({
    filtered: (predicate, value) =>
      notes.filter(note => String(note.metadata || '').includes(String(value))),
  }),
});

describe('searchResultNavigation', () => {
  test('在线结果优先使用 object_id，而不是 SearchIndex 的 id', () => {
    expect(getSearchResultEntityId({
      id: 'index-id',
      object_id: 'note-server-id',
      type: 'note',
    })).toBe('note-server-id');
    expect(getSearchResultEntityId({ _id: 'local-id', type: 'note' })).toBe('local-id');
  });

  test('按本地 metadata.server_id 找到在线结果对应的本地笔记', () => {
    const localNote = {
      _id: 'local-1',
      metadata: JSON.stringify({ server_id: 'server-1' }),
      noteType: 'paged_note',
      title: '分页笔记',
    };
    const realm = makeRealm([localNote]);

    expect(findLocalNoteForSearchResult(realm, { object_id: 'server-1', type: 'note' })).toBe(localNote);
    expect(findLocalNoteForSearchResult(realm, { object_id: 'missing', type: 'note' })).toBeNull();
  });

  test('离线结果按本地 noteType 进入正确页面', () => {
    const result = { _id: 'local-1', type: 'note', title: '卡片' };

    expect(buildSearchResultNavigation(result, { _id: 'local-1', noteType: 'card' })).toMatchObject({
      screen: 'CardNote',
      params: { noteId: 'local-1' },
    });
    expect(buildSearchResultNavigation(result, { _id: 'local-1', noteType: 'paged_note' }).screen).toBe('FluidPagedNote');
    expect(buildSearchResultNavigation(result, { _id: 'local-1', noteType: 'canvas' }).screen).toBe('InfiniteCanvas');
    expect(buildSearchResultNavigation(result, { _id: 'local-1', noteType: 'markdown' }).screen).toBe('NoteEditor');
  });

  test('在线结果用本地 id 打开，旧 type=note 也能按真实类型分流', () => {
    const localNote = {
      _id: 'local-1',
      metadata: JSON.stringify({ server_id: 'server-1' }),
      noteType: 'canvas',
      title: '画布',
    };
    const target = buildSearchResultNavigation(
      { id: 'index-id', object_id: 'server-1', type: 'note', title: '画布' },
      localNote,
    );

    expect(target).toMatchObject({
      screen: 'InfiniteCanvas',
      params: { noteId: 'local-1' },
    });
  });

  test('PDF 笔记需要本地文件地址；缺少地址返回 null', () => {
    expect(buildSearchResultNavigation(
      { _id: 'pdf-1', type: 'note', title: '文档' },
      { _id: 'pdf-1', noteType: 'pdf', file_uri: 'file:///tmp/a.pdf' },
    )).toMatchObject({
      screen: 'PDFViewer',
      params: { uri: 'file:///tmp/a.pdf', noteId: 'pdf-1' },
    });

    expect(buildSearchResultNavigation(
      { _id: 'pdf-1', type: 'note', title: '文档' },
      { _id: 'pdf-1', noteType: 'pdf' },
    )).toBeNull();
  });

  test('文件型结果按扩展名选择查看器', () => {
    expect(buildSearchResultNavigation(
      { _id: 'f-1', type: 'file', file_name: 'a.docx', file_uri: 'file:///tmp/a.docx' },
      null,
    ).screen).toBe('DocViewer');

    expect(buildSearchResultNavigation(
      { _id: 'f-2', type: 'file', file_name: 'b.pdf', file_uri: 'file:///tmp/b.pdf' },
      null,
    ).screen).toBe('PDFViewer');
  });

  test('在线结果本机没有对应笔记时返回 null，不盲开分页笔记', () => {
    expect(buildSearchResultNavigation(
      { id: 'index-id', object_id: 'server-missing', type: 'note', title: '云端笔记' },
      null,
    )).toBeNull();

    // 离线结果带本地 `_id`，仍允许按本地 id 打开。
    expect(buildSearchResultNavigation(
      { _id: 'local-offline', type: 'note', title: '离线笔记' },
      null,
    )).toMatchObject({
      screen: 'FluidPagedNote',
      params: { noteId: 'local-offline' },
    });
  });

  test('标签与知识节点不当作笔记打开', () => {
    expect(buildSearchResultNavigation(
      { object_id: 'tag-1', type: 'tag', title: '工作' },
      null,
    )).toMatchObject({ screen: 'TagNotes', params: { tagId: 'tag-1', tagName: '工作' } });

    expect(buildSearchResultNavigation(
      { object_id: 'node-1', type: 'knowledge_node', title: '概念' },
      null,
    )).toMatchObject({ screen: 'NodeDetail', params: { nodeId: 'node-1' } });
  });

  test('结果类型标签按真实笔记类型显示（NA-SEARCH-17）', () => {
    expect(getSearchResultTypeLabel({ type: 'paged_note' })).toBe('分页手写');
    expect(getSearchResultTypeLabel({ type: 'note', note_type: 'pdf' })).toBe('PDF');
    expect(getSearchResultTypeLabel({ type: 'note', noteType: 'canvas' })).toBe('无限画布');
    expect(getSearchResultTypeLabel({ type: 'card' })).toBe('卡片笔记');
    expect(getSearchResultTypeLabel({ type: 'tag' })).toBe('标签');
    expect(getSearchResultTypeLabel({ type: 'knowledge_node' })).toBe('知识点');
    // 未知类型不再误标成「知识点」，按普通笔记显示。
    expect(getSearchResultTypeLabel({ type: 'unknown_type' })).toBe('笔记');
    expect(getSearchResultTypeLabel(null)).toBe('笔记');
  });
});
