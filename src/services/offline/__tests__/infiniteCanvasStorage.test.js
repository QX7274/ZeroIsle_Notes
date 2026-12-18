/**
 * 无限画布存储回归（AUD-G-015）。
 *
 * 旧实现调用不存在的 realmService.saveData/getData/...，并写未注册的
 * `InfiniteCanvas` schema；这里验证修复后落库/读取/更新/删除都走
 * 运行时真实存在的 `canvases`。
 */
jest.mock('../../database/realmService', () => ({
  __esModule: true,
  default: {
    initialize: jest.fn().mockResolvedValue(),
    findById: jest.fn(),
    create: jest.fn(),
    find: jest.fn(),
    update: jest.fn(),
    deleteById: jest.fn(),
  },
}));

import realmService from '../../database/realmService';
import infiniteCanvasStorage from '../infiniteCanvasStorage';

describe('infiniteCanvasStorage（AUD-G-015）', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    realmService.findById.mockResolvedValue(null);
    realmService.create.mockResolvedValue({});
    realmService.find.mockResolvedValue([]);
    realmService.update.mockResolvedValue({});
    realmService.deleteById.mockResolvedValue(true);
  });

  test('保存画布写入 canvases，路径/图片/样式进入 viewState', async () => {
    await infiniteCanvasStorage.saveCanvas({
      id: 'canvas-1',
      title: '草图',
      canvasStyle: 'dark',
      scale: 2,
      translateX: 10,
      translateY: 20,
      paths: [{ points: [{ x: 1, y: 2 }] }],
      images: ['image-1.png'],
      elements: [{ id: 'element-1', type: 'text' }],
      created_at: '2026-12-01T00:00:00.000Z',
    });

    expect(realmService.create).toHaveBeenCalledTimes(1);
    const [schemaName, record] = realmService.create.mock.calls[0];
    expect(schemaName).toBe('canvases');
    expect(record._id).toBe('canvas-1');
    expect(record.id).toBe('canvas-1');
    expect(record.title).toBe('草图');
    expect(record.created_at).toBeInstanceOf(Date);
    expect(record.created_at.toISOString()).toBe('2026-12-01T00:00:00.000Z');

    const elements = JSON.parse(record.elements);
    expect(elements).toEqual([{ id: 'element-1', type: 'text' }]);

    const viewState = JSON.parse(record.viewState);
    expect(viewState.canvasStyle).toBe('dark');
    expect(viewState.scale).toBe(2);
    expect(viewState.translateX).toBe(10);
    expect(viewState.translateY).toBe(20);
    expect(viewState.paths).toEqual([{ points: [{ x: 1, y: 2 }] }]);
    expect(viewState.images).toEqual(['image-1.png']);
  });

  test('读取画布还原扁平字段与 JSON 内容', async () => {
    const createdAt = new Date('2026-12-01T00:00:00.000Z');
    const updatedAt = new Date('2026-12-02T00:00:00.000Z');
    realmService.findById.mockResolvedValue({
      _id: 'canvas-1',
      id: 'canvas-1',
      title: '草图',
      elements: '[{"id":"element-1"}]',
      layers: '[]',
      activeLayer: 'default',
      viewState: JSON.stringify({
        canvasStyle: 'dark',
        scale: 1.5,
        translateX: 3,
        translateY: 4,
        paths: [{ points: [] }],
        images: ['image-1.png'],
      }),
      created_at: createdAt,
      updated_at: updatedAt,
    });

    const canvas = await infiniteCanvasStorage.getCanvas('canvas-1');

    expect(realmService.findById).toHaveBeenCalledWith('canvases', 'canvas-1');
    expect(canvas.elements).toEqual([{ id: 'element-1' }]);
    expect(canvas.canvasStyle).toBe('dark');
    expect(canvas.scale).toBe(1.5);
    expect(canvas.translateX).toBe(3);
    expect(canvas.translateY).toBe(4);
    expect(canvas.paths).toEqual([{ points: [] }]);
    expect(canvas.images).toEqual(['image-1.png']);
    expect(canvas.created_at).toBe(createdAt.toISOString());
    expect(canvas.updated_at).toBe(updatedAt.toISOString());
  });

  test('更新画布保留已有 created_at 与未显式传入的路径', async () => {
    const createdAt = new Date('2026-12-01T00:00:00.000Z');
    realmService.findById.mockResolvedValue({
      _id: 'canvas-1',
      id: 'canvas-1',
      title: '旧标题',
      elements: '[{"id":"element-1"}]',
      layers: '[]',
      viewState: JSON.stringify({
        canvasStyle: 'white',
        scale: 1,
        paths: [{ points: [{ x: 9, y: 9 }] }],
        images: [],
      }),
      created_at: createdAt,
      updated_at: createdAt,
    });

    await infiniteCanvasStorage.updateCanvas('canvas-1', { title: '新标题' });

    expect(realmService.update).toHaveBeenCalledTimes(1);
    const [schemaName, id, record] = realmService.update.mock.calls[0];
    expect(schemaName).toBe('canvases');
    expect(id).toBe('canvas-1');
    expect(record.title).toBe('新标题');
    expect(record.created_at.toISOString()).toBe(createdAt.toISOString());
    expect(JSON.parse(record.elements)).toEqual([{ id: 'element-1' }]);
    expect(JSON.parse(record.viewState).paths).toEqual([
      { points: [{ x: 9, y: 9 }] },
    ]);
  });

  test('删除画布使用 deleteById', async () => {
    await infiniteCanvasStorage.deleteCanvas('canvas-1');
    expect(realmService.deleteById).toHaveBeenCalledWith(
      'canvases',
      'canvas-1',
    );
  });

  test('清空画布逐条删除 canvases 记录', async () => {
    realmService.find.mockResolvedValue([{ _id: 'a' }, { _id: 'b' }]);

    await infiniteCanvasStorage.clearAllCanvases();

    expect(realmService.deleteById).toHaveBeenCalledTimes(2);
    expect(realmService.deleteById).toHaveBeenNthCalledWith(1, 'canvases', 'a');
    expect(realmService.deleteById).toHaveBeenNthCalledWith(2, 'canvases', 'b');
  });
});
