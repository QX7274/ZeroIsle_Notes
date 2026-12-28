import { layoutLinkGraph } from '../linkGraphLayout';

const graph = {
  nodes: [
    { id: 'a', title: 'A', incoming: 0, outgoing: 3, unresolved: 0 },
    { id: 'b', title: 'B', incoming: 2, outgoing: 1, unresolved: 0 },
    { id: 'c', title: 'C', incoming: 1, outgoing: 0, unresolved: 0 },
    { id: 'd', title: 'D', incoming: 0, outgoing: 0, unresolved: 0 },
  ],
  edges: [
    { from: 'a', to: 'b', fromTitle: 'A', toTitle: 'B' },
    { from: 'a', to: 'c', fromTitle: 'A', toTitle: 'C' },
    { from: 'b', to: 'c', fromTitle: 'B', toTitle: 'C' },
    { from: 'a', to: 'missing', fromTitle: 'A', toTitle: 'missing' },
  ],
};

describe('layoutLinkGraph', () => {
  test('连接度最高节点居中，其余节点在画布范围内且边只保留可见节点', () => {
    const layout = layoutLinkGraph(graph, { width: 320, height: 260 });
    expect(layout.nodes).toHaveLength(4);
    expect(layout.truncated).toBe(false);
    const byId = Object.fromEntries(layout.nodes.map(node => [node.id, node]));
    // b 的连接度 = 3（incoming 2 + outgoing 1），应放中心
    expect(byId.b.ring).toBe(0);
    expect(byId.b.x).toBe(160);
    expect(byId.b.y).toBe(130);
    layout.nodes.forEach(node => {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x).toBeLessThanOrEqual(320);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.y).toBeLessThanOrEqual(260);
      expect(node.r).toBeGreaterThanOrEqual(7);
    });
    expect(layout.edges).toHaveLength(3);
    layout.edges.forEach(edge => {
      expect(byId[edge.from]).toBeTruthy();
      expect(byId[edge.to]).toBeTruthy();
      expect(edge.x1).toBe(byId[edge.from].x);
      expect(edge.y2).toBe(byId[edge.to].y);
    });
  });

  test('maxNodes 截断并标记 truncated；空图谱安全返回', () => {
    const layout = layoutLinkGraph(graph, { maxNodes: 2 });
    expect(layout.nodes).toHaveLength(2);
    expect(layout.truncated).toBe(true);
    expect(layout.totalNodes).toBe(4);
    // 截断后只剩 b 在中心、a 在外环；仅 a→b 可见，指向被截断节点 c 的边被过滤
    expect(layout.nodes.map(node => node.id)).toEqual(['b', 'a']);
    expect(layout.edges).toHaveLength(1);
    expect(layout.edges[0]).toMatchObject({ from: 'a', to: 'b' });

    expect(layoutLinkGraph(null)).toMatchObject({
      nodes: [],
      edges: [],
      truncated: false,
      totalNodes: 0,
    });
  });

  test('仅有一个节点时位于画布中心', () => {
    const layout = layoutLinkGraph({ nodes: [graph.nodes[0]], edges: [] });
    expect(layout.nodes[0]).toMatchObject({ x: 160, y: 130, ring: 0 });
  });
});
