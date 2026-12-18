/**
 * NA-PAGED-09：页缩略图模型。
 *
 * exportNote 提供每页笔迹点/文本/图片坐标；本套件验证缩放、采样上限与
 * 各类元素的绘制命令，不涉及真实 SVG 渲染。
 */
const {
  buildPageThumbnail,
  THUMBNAIL_WIDTH,
  THUMBNAIL_HEIGHT,
  MAX_THUMBNAIL_POINTS,
  MAX_THUMBNAIL_IMAGE_BASE64,
} = require('../pageThumbnail');

describe('buildPageThumbnail', () => {
  test('空白页只返回白纸尺寸，没有绘制命令', () => {
    const model = buildPageThumbnail({ strokes: [] });
    expect(model).toEqual({ width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT, items: [] });
    expect(buildPageThumbnail(null).items).toEqual([]);
  });

  test('笔迹等比缩放并居中到缩略图内', () => {
    const model = buildPageThumbnail(
      {
        strokes: [
          {
            type: 'stroke',
            color: '#112233',
            strokeWidth: 2,
            points: [
              { x: 0, y: 0 },
              { x: 100, y: 0 },
            ],
          },
          {
            type: 'stroke',
            points: [
              { x: 0, y: 0 },
              { x: 0, y: 100 },
            ],
          },
        ],
      },
      { width: 64, height: 88, padding: 5 },
    );

    // 可用区 54×78，内容 100×100 → scale 0.54，垂直居中偏移 (78-54)/2=12。
    expect(model.items).toHaveLength(2);
    expect(model.items[0]).toMatchObject({ kind: 'path', color: '#112233' });
    expect(model.items[0].d).toBe('M5.0 17.0L59.0 17.0');
    expect(model.items[1].d).toBe('M5.0 17.0L5.0 71.0');
  });

  test('长笔迹按 MAX_THUMBNAIL_POINTS 采样并保留末点', () => {
    const points = Array.from({ length: 400 }, (_, index) => ({
      x: index,
      y: index % 20,
    }));
    const model = buildPageThumbnail({ strokes: [{ type: 'stroke', points }] });
    const path = model.items[0].d;

    expect(path.startsWith('M')).toBe(true);
    expect(path.split('L').length - 1).toBeLessThanOrEqual(MAX_THUMBNAIL_POINTS);
    // 末点必须保留，避免缩略图把最后一笔截断。
    expect(path).toContain('L');
    expect(path.split('L').pop()).toBe('59.0 45.3');
  });

  test('文本截断、字号收敛，图片转灰色占位矩形', () => {
    const model = buildPageThumbnail({
      strokes: [
        { type: 'text', text: '这是一段很长的页面标题用于缩略图', x: 20, y: 30, fontSize: 40, color: '#AA0000' },
        { type: 'image', x: 40, y: 50, w: 60, h: 30 },
      ],
    });

    expect(model.items[0]).toMatchObject({
      kind: 'text',
      text: '这是一段很长的页面标题用于缩…',
      color: '#AA0000',
    });
    expect(model.items[0].fontSize).toBeLessThanOrEqual(9);
    expect(model.items[1].kind).toBe('rect');
    expect(model.items[1].width).toBeCloseTo(40.5);
    expect(model.items[1].height).toBeCloseTo(20.25);
    expect(model.items[1].x).toBeGreaterThan(0);
  });

  test('图片有内嵌位图时渲染真实预览，超限退回占位', () => {
    const model = buildPageThumbnail({
      strokes: [
        {
          type: 'image',
          x: 10,
          y: 10,
          w: 20,
          h: 10,
          bitmapBase64: 'aW1hZ2U=',
        },
      ],
    });
    expect(model.items[0]).toMatchObject({
      kind: 'image',
      uri: 'data:image/png;base64,aW1hZ2U=',
    });

    const oversized = buildPageThumbnail({
      strokes: [
        {
          type: 'image',
          x: 10,
          y: 10,
          w: 20,
          h: 10,
          bitmapBase64: 'x'.repeat(MAX_THUMBNAIL_IMAGE_BASE64 + 1),
        },
      ],
    });
    expect(oversized.items[0]).toMatchObject({kind: 'rect', uri: null});
  });

  test('非法颜色/透明度回退默认值，缺点笔迹被跳过', () => {
    const model = buildPageThumbnail({
      strokes: [
        { type: 'stroke', color: 'red', alpha: 9, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] },
        { type: 'stroke', points: [{ x: 5, y: 5 }] },
        { type: 'stroke', points: [{ x: 'bad', y: 1 }, { x: 2, y: 3 }] },
      ],
    });

    expect(model.items).toHaveLength(1);
    expect(model.items[0].color).toBe('#333333');
    expect(model.items[0].opacity).toBe(1);
    expect(model.items[0].strokeWidth).toBeCloseTo(1.2);
  });
});
