/**
 * 画布库服务（NA-CANVAS-09）。
 * 列表合并/过滤/排序、复制字段与标题、重命名/删除走 notesApi。
 */

const mockRealmService = {
  getRealm: jest.fn(),
  findById: jest.fn(),
  createObjectId: jest.fn(() => 'new-canvas-id'),
};
const mockNotesApi = {
  createNote: jest.fn(),
  updateNote: jest.fn(),
  deleteNote: jest.fn(),
};
const mockBridge = {
  createNote: jest.fn(),
};

jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: mockRealmService,
  realmService: mockRealmService,
}));
jest.mock('../../api/notesApi', () => ({
  __esModule: true,
  default: mockNotesApi,
}));
jest.mock('../../../native/permanentStorageBridge', () => ({
  __esModule: true,
  default: mockBridge,
}));

const {
  CANVAS_STYLES,
  canvasStyleName,
  isCanvasNote,
  listCanvases,
  duplicateCanvas,
  renameCanvas,
  deleteCanvas,
} = require('../canvasLibraryService');

const makeNote = (overrides = {}) => ({
  _id: 'canvas-1',
  title: '画布一',
  type: 'canvas',
  canvasStyle: 'grid',
  is_deleted: false,
  created_at: new Date('2026-12-01T08:00:00Z'),
  updated_at: new Date('2026-12-10T08:00:00Z'),
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockRealmService.createObjectId.mockReturnValue('new-canvas-id');
  mockBridge.createNote.mockResolvedValue(undefined);
});

const setRealmCanvases = notes => {
  const filtered = jest.fn(() => notes);
  mockRealmService.getRealm.mockResolvedValue({
    objects: jest.fn(() => ({ filtered })),
  });
  return filtered;
};

describe('listCanvases', () => {
  test('按 type/noteType 过滤画布、去重并按更新时间倒序', async () => {
    const filtered = setRealmCanvases([
      makeNote(),
      makeNote({
        _id: 'canvas-2',
        title: '画布二',
        updated_at: new Date('2026-12-11T09:00:00Z'),
      }),
      makeNote({noteType: 'canvas', type: null}),
    ]);

    const canvases = await listCanvases();

    expect(filtered).toHaveBeenCalledWith(
      'type == $0 OR noteType == $1',
      'canvas',
      'canvas',
    );
    expect(canvases.map(item => item.id)).toEqual(['canvas-2', 'canvas-1']);
    expect(canvases[1].styleName).toBe('方格纸');
  });

  test('过滤软删除与归档画布', async () => {
    setRealmCanvases([
      makeNote({_id: 'keep'}),
      makeNote({_id: 'deleted', is_deleted: true}),
      makeNote({_id: 'archived', is_archived: true}),
      makeNote({_id: 'text-note', type: 'text', noteType: 'text'}),
    ]);

    const canvases = await listCanvases();

    expect(canvases.map(item => item.id)).toEqual(['keep']);
  });
});

describe('duplicateCanvas', () => {
  test('复制画布字段并生成新 ID，标题追加「副本」', async () => {
    mockRealmService.findById.mockResolvedValue(
      makeNote({
        content: '画布内容',
        strokeData: '["stroke-1"]',
        viewport: '{"x":10,"y":20,"scale":2}',
        paths: '["path-1"]',
        tags: ['标签A'],
        category_id: 'cat-1',
      }),
    );
    mockNotesApi.createNote.mockResolvedValue({success: true, data: {}});

    const result = await duplicateCanvas('canvas-1');

    expect(mockRealmService.findById).toHaveBeenCalledWith('Note', 'canvas-1');
    expect(mockNotesApi.createNote).toHaveBeenCalledTimes(1);
    const payload = mockNotesApi.createNote.mock.calls[0][0];
    expect(payload._id).toBe('new-canvas-id');
    expect(payload.id).toBe('new-canvas-id');
    expect(payload.title).toBe('画布一 副本');
    expect(payload.type).toBe('canvas');
    expect(payload.noteType).toBe('canvas');
    expect(payload.canvasStyle).toBe('grid');
    expect(payload.strokeData).toBe('["stroke-1"]');
    expect(payload.viewport).toBe('{"x":10,"y":20,"scale":2}');
    expect(payload.tags).toEqual(['标签A']);
    expect(payload.category_id).toBe('cat-1');
    expect(payload.is_synced).toBe(false);
    expect(result).toEqual({id: 'new-canvas-id', title: '画布一 副本'});

    expect(mockBridge.createNote).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: 'new-canvas-id',
        type: 'canvas',
        strokeData: '["stroke-1"]',
      }),
    );
  });

  test('源画布不存在或不是画布时拒绝复制', async () => {
    mockRealmService.findById.mockResolvedValueOnce(null);
    await expect(duplicateCanvas('missing')).rejects.toThrow('画布不存在');

    mockRealmService.findById.mockResolvedValueOnce(
      makeNote({type: 'text', noteType: 'text'}),
    );
    await expect(duplicateCanvas('text-note')).rejects.toThrow('画布不存在');

    mockRealmService.findById.mockResolvedValueOnce(
      makeNote({is_deleted: true}),
    );
    await expect(duplicateCanvas('deleted')).rejects.toThrow(
      '画布已删除，无法复制',
    );
    expect(mockNotesApi.createNote).not.toHaveBeenCalled();
  });

  test('原生永久存储复制失败不阻断复制', async () => {
    mockRealmService.findById.mockResolvedValue(makeNote());
    mockNotesApi.createNote.mockResolvedValue({success: true});
    mockBridge.createNote.mockRejectedValue(new Error('native unavailable'));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(duplicateCanvas('canvas-1')).resolves.toEqual({
      id: 'new-canvas-id',
      title: '画布一 副本',
    });

    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('renameCanvas / deleteCanvas', () => {
  test('重命名前 trim，空标题直接拒绝', async () => {
    mockNotesApi.updateNote.mockResolvedValue({success: true});

    await expect(renameCanvas('canvas-1', '  新标题  ')).resolves.toBe('新标题');
    expect(mockNotesApi.updateNote).toHaveBeenCalledWith('canvas-1', {
      title: '新标题',
    });

    await expect(renameCanvas('canvas-1', '   ')).rejects.toThrow(
      '画布标题不能为空',
    );
  });

  test('删除走 notesApi 软删除', async () => {
    mockNotesApi.deleteNote.mockResolvedValue({success: true});

    await expect(deleteCanvas('canvas-1')).resolves.toEqual({success: true});
    expect(mockNotesApi.deleteNote).toHaveBeenCalledWith('canvas-1');
  });
});

describe('画布类型与样式辅助', () => {
  test('isCanvasNote 兼容 type/noteType 两种历史写法', () => {
    expect(isCanvasNote({type: 'canvas'})).toBe(true);
    expect(isCanvasNote({noteType: 'canvas'})).toBe(true);
    expect(isCanvasNote({type: 'text'})).toBe(false);
    expect(isCanvasNote(null)).toBe(false);
  });

  test('四种纸张样式与未知样式回退', () => {
    expect(CANVAS_STYLES.map(item => item.id)).toEqual([
      'white',
      'yellow',
      'grid',
      'lines',
    ]);
    expect(canvasStyleName('lines')).toBe('横线纸');
    expect(canvasStyleName('custom')).toBe('custom');
    expect(canvasStyleName(undefined)).toBe('白色纸张');
  });
});
