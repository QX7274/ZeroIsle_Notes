/**
 * NA-SYNC-14：注释离线重放的字段映射与本地/服务端 id 映射。
 */
const {
  resolveAnnotationNoteServerId,
  buildAnnotationServerPayload,
  buildAnnotationUpdatePayload,
  loadAnnotationIdMap,
  saveAnnotationIdMap,
  applyAnnotationIdMappings,
  rewritePendingAnnotationQueues,
  findPendingAnnotationCreate,
  mergeAnnotationIntoQueueItem,
} = require('../annotationSync');
const { toServerNoteId } = require('../noteServerId');

const SERVER_NOTE_ID = '11111111-1111-5111-8111-111111111111';
const SERVER_ANNOTATION_ID = '22222222-2222-5222-8222-222222222222';

const makeRealm = (storageItems = [], queueItems = []) => {
  const collections = {
    StorageItem: storageItems,
    OfflineQueue: queueItems,
  };
  return {
    objects: schema => collections[schema] || [],
    write: callback => callback(),
    create: (schema, data) => {
      collections[schema] = collections[schema] || [];
      collections[schema].push(data);
      return data;
    },
  };
};

describe('annotationSync 字段与 id 映射', () => {
  test('本地笔记 id 映射为确定性 UUID，服务端 UUID 原样保留', () => {
    expect(resolveAnnotationNoteServerId({ note_id: 'note-local-1' })).toBe(
      toServerNoteId('note-local-1'),
    );
    expect(resolveAnnotationNoteServerId({ noteId: SERVER_NOTE_ID })).toBe(SERVER_NOTE_ID);
    expect(resolveAnnotationNoteServerId({ note: { id: SERVER_NOTE_ID } })).toBe(SERVER_NOTE_ID);
    expect(resolveAnnotationNoteServerId({})).toBeNull();
  });

  test('创建 payload 转换 snake_case 字段并去掉本地 id', () => {
    const payload = buildAnnotationServerPayload({
      id: 'local-annotation-1',
      note_id: 'note-local-1',
      page: 3,
      type: 'highlight',
      content: '重点',
      position: { x: 1, y: 2 },
      pathData: { points: [1, 2, 3] },
      color: '#ffcc00',
      strokeWidth: 4,
      offlineId: 'ignored',
    });

    expect(payload).toEqual({
      note: toServerNoteId('note-local-1'),
      page: 3,
      type: 'highlight',
      content: '重点',
      position: { x: 1, y: 2 },
      path_data: { points: [1, 2, 3] },
      color: '#ffcc00',
      stroke_width: 4,
    });
  });

  test('更新 payload 只提交改过的字段，不带 note 与本地 id', () => {
    expect(
      buildAnnotationUpdatePayload({ id: 'local-annotation-1', content: '新内容' }),
    ).toEqual({ content: '新内容' });
  });

  test('缺少页/类型或类型非法时抛错，避免服务端 400 被吞成假成功', () => {
    expect(() =>
      buildAnnotationServerPayload({ note_id: SERVER_NOTE_ID, page: 1 }),
    ).toThrow('不支持的注释类型');
    expect(() =>
      buildAnnotationServerPayload({ note_id: SERVER_NOTE_ID, type: 'text' }),
    ).toThrow('注释缺少页码');
    expect(() => buildAnnotationServerPayload({ page: 1, type: 'text' })).toThrow(
      '注释缺少笔记 id',
    );
    expect(() =>
      buildAnnotationServerPayload({ note_id: SERVER_NOTE_ID, page: 1, type: 'unknown' }),
    ).toThrow('不支持的注释类型');
  });

  test('id 映射可持久化读取', () => {
    const realm = makeRealm();
    expect(loadAnnotationIdMap(realm)).toEqual({});

    saveAnnotationIdMap(realm, { 'local-annotation-1': SERVER_ANNOTATION_ID });

    expect(loadAnnotationIdMap(realm)).toEqual({
      'local-annotation-1': SERVER_ANNOTATION_ID,
    });
  });

  test('create 成功后把本地注释缓存替换为服务端 id', () => {
    const storageItem = {
      key: 'annotations_note-local-1',
      value: JSON.stringify([
        { id: 'local-annotation-1', note_id: 'note-local-1', page: 1, type: 'text' },
        { id: 'local-annotation-2', note_id: 'note-local-1', page: 2, type: 'text' },
      ]),
      updated_at: null,
    };
    const realm = makeRealm([storageItem]);

    const updated = applyAnnotationIdMappings(realm, {
      'local-annotation-1': {
        id: SERVER_ANNOTATION_ID,
        annotation: { id: SERVER_ANNOTATION_ID, page: 1, type: 'text', content: '服务端' },
      },
    });

    expect(updated).toBe(1);
    const annotations = JSON.parse(storageItem.value);
    expect(annotations[0]).toMatchObject({
      id: SERVER_ANNOTATION_ID,
      note_id: 'note-local-1',
      content: '服务端',
    });
    expect(annotations[1].id).toBe('local-annotation-2');
  });

  test('create 成功后改写队列里引用本地注释 id 的后续操作', () => {
    const queueItem = {
      entity_id: 'local-annotation-1',
      entity_type: 'annotation',
      operation: 'update',
      status: 'pending',
      data: JSON.stringify({ id: 'local-annotation-1', content: '待更新' }),
      updated_at: null,
    };
    const realm = makeRealm([], [queueItem]);

    const rewritten = rewritePendingAnnotationQueues(
      realm,
      'local-annotation-1',
      SERVER_ANNOTATION_ID,
    );

    expect(rewritten).toBe(1);
    expect(queueItem.entity_id).toBe(SERVER_ANNOTATION_ID);
    expect(JSON.parse(queueItem.data).id).toBe(SERVER_ANNOTATION_ID);
  });

  test('findPendingAnnotationCreate + merge 把 update 合并进未上行的 create', () => {
    const createItem = {
      entity_id: 'local-annotation-1',
      entity_type: 'annotation',
      operation: 'create',
      status: 'pending',
      data: JSON.stringify({
        id: 'local-annotation-1',
        note_id: 'note-local-1',
        page: 1,
        type: 'text',
        content: '旧内容',
      }),
      updated_at: null,
    };
    const realm = makeRealm([], [createItem]);

    const found = findPendingAnnotationCreate(realm, 'local-annotation-1');
    expect(found).toBe(createItem);

    mergeAnnotationIntoQueueItem(realm, found, {
      id: 'local-annotation-1',
      content: '新内容',
    });

    expect(JSON.parse(createItem.data)).toMatchObject({
      note_id: 'note-local-1',
      page: 1,
      type: 'text',
      content: '新内容',
    });
  });

  test('Realm 提供 filtered 时优先下推过滤，避免全表物化', () => {
    const filteredItems = [
      { key: 'annotation_id_map', value: JSON.stringify({ local: 'server' }) },
    ];
    const filtered = jest.fn((query, ...args) => filteredItems);
    const objects = jest.fn(() => ({ filtered }));
    const realm = { objects, write: cb => cb() };

    expect(loadAnnotationIdMap(realm)).toEqual({ local: 'server' });
    expect(filtered).toHaveBeenCalledWith('key == $0', 'annotation_id_map');
    expect(objects).toHaveBeenCalledWith('StorageItem');
  });
});
