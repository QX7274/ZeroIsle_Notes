/**
 * 双向链接图谱的确定性径向布局（纯函数）。
 *
 * 输入 `buildWikiLinkGraph` 的结果，输出可直接交给 react-native-svg 的坐标：
 * - 连接度最高的节点放中心（白板/图谱的视觉焦点）；
 * - 其余节点按连接度降序分布到 1~N 层同心圆环上；
 * - 节点数超过 maxNodes 时只展示连接度最高的一批，并标记 truncated。
 */

const RING_CAPACITY_FIRST = 6;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const nodeDegree = node =>
  (Number(node?.incoming) || 0) +
  (Number(node?.outgoing) || 0) +
  (Number(node?.unresolved) || 0);

export const layoutLinkGraph = (graph, options = {}) => {
  const width = clamp(Number(options.width) || 320, 120, 2000);
  const height = clamp(Number(options.height) || 260, 120, 2000);
  const maxNodes = Math.max(1, Number(options.maxNodes) || 40);
  const padding = clamp(Number(options.padding) || 30, 8, Math.min(width, height) / 3);
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];

  const ranked = [...nodes]
    .filter(node => node && node.id !== undefined && node.id !== null)
    .sort((a, b) => {
      const degreeDiff = nodeDegree(b) - nodeDegree(a);
      if (degreeDiff !== 0) {
        return degreeDiff;
      }
      const incomingDiff = (Number(b.incoming) || 0) - (Number(a.incoming) || 0);
      if (incomingDiff !== 0) {
        return incomingDiff;
      }
      return String(a.title || '').localeCompare(String(b.title || ''));
    });

  const selected = ranked.slice(0, maxNodes);
  const truncated = ranked.length > selected.length;
  if (selected.length === 0) {
    return {
      width,
      height,
      nodes: [],
      edges: [],
      truncated: false,
      totalNodes: ranked.length,
    };
  }

  const centerX = width / 2;
  const centerY = height / 2;
  const maxRadius = Math.max(18, Math.min(width / 2, height / 2) - padding);
  const laidOut = [];
  const positions = new Map();

  const pushNode = (node, x, y, ring) => {
    const degree = nodeDegree(node);
    const radius = clamp(6 + degree * 1.4, 7, Math.min(18, maxRadius / 2.5));
    const safeX = clamp(x, radius + 2, width - radius - 2);
    const safeY = clamp(y, radius + 2, height - radius - 2);
    const laid = {
      ...node,
      x: safeX,
      y: safeY,
      r: radius,
      degree,
      ring,
    };
    positions.set(String(node.id), laid);
    laidOut.push(laid);
  };

  // 中心节点
  pushNode(selected[0], centerX, centerY, 0);

  const rest = selected.slice(1);
  if (rest.length > 0) {
    const ringSizes = [];
    let remaining = rest.length;
    let ring = 1;
    while (remaining > 0) {
      const capacity = RING_CAPACITY_FIRST * ring;
      const size = Math.min(remaining, capacity);
      ringSizes.push(size);
      remaining -= size;
      ring += 1;
    }
    const ringCount = ringSizes.length;
    let cursor = 0;
    ringSizes.forEach((size, ringIndex) => {
      const ringNumber = ringIndex + 1;
      const ratio =
        ringCount === 1 ? 1 : 0.52 + (0.48 * ringNumber) / ringCount;
      const radius = maxRadius * ratio;
      const offset = ringNumber % 2 === 0 ? Math.PI / size : 0;
      for (let i = 0; i < size; i += 1) {
        const angle = (2 * Math.PI * i) / size - Math.PI / 2 + offset;
        pushNode(
          rest[cursor],
          centerX + Math.cos(angle) * radius,
          centerY + Math.sin(angle) * radius,
          ringNumber,
        );
        cursor += 1;
      }
    });
  }

  const visibleEdges = [];
  edges.forEach((edge, index) => {
    if (!edge) {
      return;
    }
    const from = positions.get(String(edge.from));
    const to = positions.get(String(edge.to));
    if (!from || !to) {
      return;
    }
    visibleEdges.push({
      key: `${from.id}->${to.id}-${index}`,
      from: String(edge.from),
      to: String(edge.to),
      fromTitle: edge.fromTitle || from.title || '',
      toTitle: edge.toTitle || to.title || '',
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
    });
  });

  return {
    width,
    height,
    nodes: laidOut,
    edges: visibleEdges,
    truncated,
    totalNodes: ranked.length,
  };
};

export default { layoutLinkGraph };
