/**
 * 分页笔记页缩略图模型（NA-PAGED-09）。
 *
 * 原生 `exportNote` 已把每页的笔迹点/文本/图片坐标交给 JS，本模块把一页内容
 * 等比映射到缩略图大小，生成可直接交给 react-native-svg 的路径/文本/矩形；
 * 内嵌图片（bitmapBase64）生成 data URI 供 RN Image 覆盖层预览，无位图或
 * 超限时退回灰色占位。为控制开销，单条笔迹最多采样 MAX_THUMBNAIL_POINTS 个点。
 */

export const THUMBNAIL_WIDTH = 64;
export const THUMBNAIL_HEIGHT = 88;
export const THUMBNAIL_PADDING = 5;
export const MAX_THUMBNAIL_POINTS = 80;
// 单张内嵌图片超过约 1.5MB 时退回灰色占位：缩略图只有几十像素宽，
// 继续解码大 base64 只会拖慢缩略图条，收益为零。
export const MAX_THUMBNAIL_IMAGE_BASE64 = 1500000;

const isFiniteNumber = value => Number.isFinite(Number(value));

const validPoint = point =>
  point && isFiniteNumber(point.x) && isFiniteNumber(point.y);

const normalizeColor = value => {
  const color = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#333333';
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const collectBounds = strokes => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x, y) => {
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
      return;
    }
    minX = Math.min(minX, Number(x));
    minY = Math.min(minY, Number(y));
    maxX = Math.max(maxX, Number(x));
    maxY = Math.max(maxY, Number(y));
  };

  strokes.forEach(stroke => {
    if (!stroke || typeof stroke !== 'object') {
      return;
    }
    if (stroke.type === 'text') {
      expand(stroke.x, stroke.y);
      return;
    }
    if (stroke.type === 'image') {
      expand(stroke.x, stroke.y);
      expand(Number(stroke.x) + Number(stroke.w || 0), Number(stroke.y) + Number(stroke.h || 0));
      return;
    }
    if (Array.isArray(stroke.points)) {
      stroke.points.forEach(point => {
        if (validPoint(point)) {
          expand(point.x, point.y);
        }
      });
    }
  });

  if (!Number.isFinite(minX)) {
    return null;
  }
  return { minX, minY, maxX, maxY };
};

/**
 * 把一页内容映射为缩略图绘制命令。
 * @returns {{width:number,height:number,items:Array}}
 */
export const buildPageThumbnail = (page, options = {}) => {
  const width = isFiniteNumber(options.width) && Number(options.width) > 0
    ? Number(options.width)
    : THUMBNAIL_WIDTH;
  const height = isFiniteNumber(options.height) && Number(options.height) > 0
    ? Number(options.height)
    : THUMBNAIL_HEIGHT;
  const padding = isFiniteNumber(options.padding) && Number(options.padding) >= 0
    ? Number(options.padding)
    : THUMBNAIL_PADDING;

  const strokes = Array.isArray(page && page.strokes)
    ? page.strokes.filter(item => item && typeof item === 'object')
    : [];
  const bounds = collectBounds(strokes);
  if (!bounds) {
    return { width, height, items: [] };
  }

  const usableWidth = Math.max(width - padding * 2, 1);
  const usableHeight = Math.max(height - padding * 2, 1);
  const spanX = Math.max(bounds.maxX - bounds.minX, 1);
  const spanY = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.min(usableWidth / spanX, usableHeight / spanY);
  const offsetX = padding + (usableWidth - spanX * scale) / 2 - bounds.minX * scale;
  const offsetY = padding + (usableHeight - spanY * scale) / 2 - bounds.minY * scale;

  const project = (x, y) => ({
    x: Number(x) * scale + offsetX,
    y: Number(y) * scale + offsetY,
  });

  const items = [];

  strokes.forEach(stroke => {
    if (stroke.type === 'text') {
      const text = String(stroke.text || '').trim();
      if (!text || !isFiniteNumber(stroke.x) || !isFiniteNumber(stroke.y)) {
        return;
      }
      const point = project(stroke.x, stroke.y);
      items.push({
        kind: 'text',
        x: point.x,
        y: point.y,
        text: text.length > 14 ? `${text.slice(0, 14)}…` : text,
        fontSize: clamp((Number(stroke.fontSize) || 16) * 0.45, 6, 9),
        color: normalizeColor(stroke.color),
      });
      return;
    }

    if (stroke.type === 'image') {
      if (!isFiniteNumber(stroke.x) || !isFiniteNumber(stroke.y)) {
        return;
      }
      const point = project(stroke.x, stroke.y);
      const base64 = typeof stroke.bitmapBase64 === 'string'
        ? stroke.bitmapBase64
        : '';
      const canPreview = base64.length > 0
        && base64.length <= MAX_THUMBNAIL_IMAGE_BASE64;
      items.push({
        kind: canPreview ? 'image' : 'rect',
        x: point.x,
        y: point.y,
        width: Math.max(Number(stroke.w || 0) * scale, 2),
        height: Math.max(Number(stroke.h || 0) * scale, 2),
        uri: canPreview ? `data:image/png;base64,${base64}` : null,
      });
      return;
    }

    const points = Array.isArray(stroke.points)
      ? stroke.points.filter(validPoint)
      : [];
    if (points.length < 2) {
      return;
    }
    const step = Math.max(1, Math.ceil(points.length / MAX_THUMBNAIL_POINTS));
    const sampled = points.filter((_, index) => index % step === 0);
    if (sampled[sampled.length - 1] !== points[points.length - 1]) {
      sampled.push(points[points.length - 1]);
    }
    const [first, ...rest] = sampled;
    const start = project(first.x, first.y);
    const d = rest.reduce((path, point) => {
      const projected = project(point.x, point.y);
      return `${path}L${projected.x.toFixed(1)} ${projected.y.toFixed(1)}`;
    }, `M${start.x.toFixed(1)} ${start.y.toFixed(1)}`);
    items.push({
      kind: 'path',
      d,
      color: normalizeColor(stroke.color),
      strokeWidth: clamp(Number(stroke.strokeWidth) || 1.2, 0.6, 2.2),
      opacity: clamp(Number(stroke.alpha ?? stroke.opacity ?? 1), 0.15, 1),
    });
  });

  return { width, height, items };
};

export default { buildPageThumbnail, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT, MAX_THUMBNAIL_IMAGE_BASE64 };
