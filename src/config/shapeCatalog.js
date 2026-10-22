/**
 * 形状清单（唯一来源）。
 *
 * 为什么必须只有一份：此前工具栏（AllInOneToolbar 的 SHAPES，12 项）、
 * 形状选择器（ShapeToolSelector 的 ShapeTypes，16 项）与两端原生 if-else 分支
 * 各写一份，四处互不相同。用户在面板里能选到、原生却没有分支的形状会被静默画成直线。
 *
 * 现在工具栏与选择器都从这里派生，源码级契约测试
 * （src/config/__tests__/shapeCatalog.test.js）守着清单与原生分支的一致性。
 *
 * surfaces 记录「该形状在各表面上是否已有真实绘制分支」，是实况而非期望值：
 *  - paged / infinite：Android 分页与无限画布
 *  - pdf：Android PDF 与 iOS 三个视图共有的子集
 * nativePending 只用于让契约测试与排查能一眼看出「原生还没落地」的形状，
 * **不影响可选性**：清单里所有形状都对用户可选，原生本轮补齐后立即生效。
 */

const SHAPE_CATALOG = Object.freeze({
  // ---- 基础 ----
  line: { label: '直线', category: 'basic', surfaces: { paged: true, infinite: true, pdf: true } },
  rectangle: { label: '矩形', category: 'basic', surfaces: { paged: true, infinite: true, pdf: true } },
  rounded_rect: { label: '圆角矩形', category: 'basic', surfaces: { paged: true, infinite: true, pdf: false } },
  circle: { label: '圆形', category: 'basic', surfaces: { paged: true, infinite: true, pdf: true } },
  ellipse: { label: '椭圆', category: 'basic', surfaces: { paged: true, infinite: true, pdf: false } },
  triangle: { label: '三角形', category: 'basic', surfaces: { paged: true, infinite: true, pdf: true } },

  // ---- 高级 ----
  arrow: { label: '箭头', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: true } },
  double_arrow: { label: '双向箭头', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: false } },
  diamond: { label: '菱形', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: true } },
  parallelogram: { label: '平行四边形', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: false } },
  pentagon: { label: '五边形', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: false } },
  hexagon: { label: '六边形', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: false } },
  polygon: { label: '多边形', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: false } },
  star: { label: '五角星', category: 'advanced', surfaces: { paged: true, infinite: true, pdf: true } },

  // ---- 特殊 ----
  heart: { label: '心形', category: 'special', surfaces: { paged: true, infinite: true, pdf: false } },
  arc: { label: '弧形', category: 'special', surfaces: { paged: true, infinite: true, pdf: false } },
  curve: { label: '曲线', category: 'special', surfaces: { paged: true, infinite: true, pdf: false } },

  // 云朵 / 对话框 / 标注：两端原生本轮补齐绘制分支。
  // nativePending 只是给契约测试与排查留的标记，用户侧仍然可选。
  cloud: { label: '云朵', category: 'special', nativePending: true, surfaces: { paged: false, infinite: false, pdf: false } },
  speech_bubble: { label: '对话框', category: 'special', nativePending: true, surfaces: { paged: false, infinite: false, pdf: false } },
  callout: { label: '标注', category: 'special', nativePending: true, surfaces: { paged: false, infinite: false, pdf: false } },
});

/** 全部形状 id（顺序即 UI 展示顺序），全部可选。 */
const SHAPE_IDS = Object.freeze(Object.keys(SHAPE_CATALOG));

/** 原生尚未落地绘制分支的形状 id（仅为契约测试与排查留痕，不影响可选性）。 */
const NATIVE_PENDING_SHAPE_IDS = Object.freeze(SHAPE_IDS.filter((id) => !!SHAPE_CATALOG[id].nativePending));

/** 原生是否已实现该形状的绘制分支。 */
const isShapeSupported = (shapeId) => !!SHAPE_CATALOG[shapeId] && !SHAPE_CATALOG[shapeId].nativePending;

/** 该形状在指定表面上是否有真实绘制分支。 */
const isShapeSupportedOn = (shapeId, surface) => {
  const entry = SHAPE_CATALOG[shapeId];
  if (!entry || entry.nativePending) {
    return false;
  }
  return !!entry.surfaces?.[surface];
};

/** 选择器分组（顺序即展示顺序）。 */
const SHAPE_CATEGORIES = Object.freeze({
  basic: '基础形状',
  advanced: '高级形状',
  special: '特殊形状',
});

/** 按分类聚合的全部形状，供选择器直接渲染。 */
const getShapesByCategory = () => {
  const grouped = {};
  Object.keys(SHAPE_CATEGORIES).forEach((key) => {
    grouped[key] = [];
  });

  SHAPE_IDS.forEach((id) => {
    const entry = SHAPE_CATALOG[id];
    if (grouped[entry.category]) {
      grouped[entry.category].push({ id, name: entry.label, category: entry.category });
    }
  });

  return grouped;
};

module.exports = {
  SHAPE_CATALOG,
  SHAPE_IDS,
  NATIVE_PENDING_SHAPE_IDS,
  SHAPE_CATEGORIES,
  getShapesByCategory,
  isShapeSupported,
  isShapeSupportedOn,
};
