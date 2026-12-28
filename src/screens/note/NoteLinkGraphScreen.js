import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import Svg, { Circle, G, Line, Text as SvgText } from 'react-native-svg';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import realmService from '../../services/database/realmService';
import { loadLinkGraph } from '../../services/notes/linkService';
import { layoutLinkGraph } from '../../utils/linkGraphLayout';

/**
 * 本地双向链接图谱：汇总枢纽笔记（被引用最多）、未解析链接与孤立笔记。
 * 数据全部来自本地 Realm（不访问网络），点击条目可打开对应笔记。
 */
const NoteLinkGraphScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const styles = getStyles(colors);
  const [graph, setGraph] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const realm = await realmService.getRealm();
      setGraph(loadLinkGraph(realm));
    } catch (loadError) {
      setError(loadError?.message || '读取链接图谱失败');
      setGraph(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const hubs = useMemo(() => {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    return nodes
      .filter(node => node.incoming > 0)
      .sort((a, b) => b.incoming - a.incoming || b.outgoing - a.outgoing)
      .slice(0, 10);
  }, [graph]);

  const orphans = useMemo(() => {
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    return nodes.filter(node => node.isOrphan).slice(0, 20);
  }, [graph]);

  const graphLayout = useMemo(
    () => layoutLinkGraph(graph, { width: 320, height: 260, maxNodes: 40 }),
    [graph],
  );

  const openNote = nodeId => {
    if (nodeId) {
      navigation.navigate('NoteEditor', { noteId: String(nodeId) });
    }
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.linkGraph"
    >
      <View style={styles.header}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.linkGraph.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>双向链接图谱</Text>
        <TouchableOpacity
          style={styles.refreshButton}
          onPress={load}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="刷新链接图谱"
          testID="action.linkGraph.refresh"
        >
          <Icon name="refresh" size={20} color={colors.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerState} testID="state.linkGraph.loading">
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.stateText, { color: colors.textSecondary }]}>正在分析链接关系…</Text>
        </View>
      ) : error ? (
        <View style={styles.centerState} testID="state.linkGraph.error">
          <Icon name="error-outline" size={32} color={colors.error || '#DC2626'} />
          <Text style={[styles.stateText, { color: colors.error || '#DC2626' }]}>{error}</Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
            onPress={load}
            accessibilityRole="button"
            accessibilityLabel="重试读取链接图谱"
            testID="action.linkGraph.retry"
          >
            <Text style={styles.retryButtonText}>重试</Text>
          </TouchableOpacity>
        </View>
      ) : !graph || graph.stats.notes === 0 ? (
        <View style={styles.centerState} testID="state.linkGraph.empty">
          <Icon name="hub" size={32} color={colors.textSecondary} />
          <Text style={[styles.stateText, { color: colors.textSecondary }]}>
            还没有笔记可分析。创建笔记并用 [[双链]] 连接它们后再来看。
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.statsGrid}>
            <View style={[styles.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValue, { color: colors.text }]} testID="text.linkGraph.stats.notes">
                {graph.stats.notes}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>笔记</Text>
            </View>
            <View style={[styles.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValue, { color: colors.text }]} testID="text.linkGraph.stats.edges">
                {graph.stats.resolvedEdges}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>已解析引用</Text>
            </View>
            <View style={[styles.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValue, { color: colors.text }]} testID="text.linkGraph.stats.unresolved">
                {graph.stats.unresolvedTargets}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>未解析目标</Text>
            </View>
            <View style={[styles.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <Text style={[styles.statValue, { color: colors.text }]} testID="text.linkGraph.stats.orphans">
                {graph.stats.orphans}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>孤立笔记</Text>
            </View>
          </View>

          <Text style={[styles.sectionTitle, { color: colors.text }]}>关系图</Text>
          <View
            style={[
              styles.graphCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            testID="section.linkGraph.canvas"
          >
            <Svg width="100%" height={260} viewBox="0 0 320 260">
              {graphLayout.edges.map(edge => (
                <Line
                  key={edge.key}
                  x1={edge.x1}
                  y1={edge.y1}
                  x2={edge.x2}
                  y2={edge.y2}
                  stroke={colors.border || '#DDDDDD'}
                  strokeWidth={1.2}
                  opacity={0.9}
                />
              ))}
              {graphLayout.nodes.map(node => (
                <G
                  key={node.id}
                  onPress={() => openNote(node.id)}
                  testID={`node.linkGraph.${node.id}`}
                >
                  <Circle
                    cx={node.x}
                    cy={node.y}
                    r={node.r}
                    fill={
                      node.isOrphan
                        ? colors.textSecondary || '#999999'
                        : colors.primary || '#1D4ED8'
                    }
                    fillOpacity={0.86}
                    stroke={colors.card || '#FFFFFF'}
                    strokeWidth={1.5}
                  />
                  <SvgText
                    x={node.x}
                    y={node.y + node.r + 10}
                    fontSize={9}
                    fill={colors.text || '#111111'}
                    textAnchor="middle"
                  >
                    {String(node.title || '').slice(0, 8)}
                  </SvgText>
                </G>
              ))}
            </Svg>
            <Text style={[styles.graphHint, { color: colors.textSecondary }]}>
              {graphLayout.truncated
                ? `仅展示连接度最高的 ${graphLayout.nodes.length}/${graphLayout.totalNodes} 篇笔记；点击节点可打开笔记。`
                : '点击节点可打开笔记；中心为连接度最高的枢纽笔记。'}
            </Text>
          </View>

          <Text style={[styles.sectionTitle, { color: colors.text }]}>核心枢纽</Text>
          {hubs.length === 0 ? (
            <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
              暂时没有笔记被其他笔记引用。
            </Text>
          ) : (
            hubs.map((node, index) => (
              <TouchableOpacity
                key={`hub-${node.id}`}
                style={[styles.itemCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={() => openNote(node.id)}
                accessibilityRole="button"
                accessibilityLabel={`打开枢纽笔记 ${node.title}`}
                testID={`item.linkGraph.hub.${node.id}`}
              >
                <View style={styles.itemRow}>
                  <Text style={[styles.itemIndex, { color: colors.primary }]}>{index + 1}</Text>
                  <Text style={[styles.itemTitle, { color: colors.text }]} numberOfLines={1}>
                    {node.title}
                  </Text>
                </View>
                <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                  被引用 {node.incoming} 次 · 出链 {node.outgoing} 个
                  {node.unresolved > 0 ? ` · 未解析 ${node.unresolved}` : ''}
                </Text>
              </TouchableOpacity>
            ))
          )}

          <Text style={[styles.sectionTitle, { color: colors.text }]}>未解析链接</Text>
          {graph.unresolved.length === 0 ? (
            <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
              所有 [[双链]] 都指向了已有笔记。
            </Text>
          ) : (
            graph.unresolved.map((item, index) => (
              <View
                key={`unresolved-${item.normalizedTarget}-${index}`}
                style={[styles.itemCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                testID={`item.linkGraph.unresolved.${index}`}
              >
                <View style={styles.itemRow}>
                  <Icon name="link-off" size={16} color={colors.warning || '#B45309'} />
                  <Text style={[styles.itemTitle, { color: colors.text }]} numberOfLines={1}>
                    {item.target}
                  </Text>
                </View>
                <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                  被引用 {item.count} 次 · 来源：{item.sources.map(source => source.title).join('、')}
                </Text>
              </View>
            ))
          )}

          <Text style={[styles.sectionTitle, { color: colors.text }]}>孤立笔记</Text>
          {orphans.length === 0 ? (
            <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
              没有孤立笔记，所有笔记都参与了链接网络。
            </Text>
          ) : (
            orphans.map(node => (
              <TouchableOpacity
                key={`orphan-${node.id}`}
                style={[styles.itemCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={() => openNote(node.id)}
                accessibilityRole="button"
                accessibilityLabel={`打开孤立笔记 ${node.title}`}
                testID={`item.linkGraph.orphan.${node.id}`}
              >
                <Text style={[styles.itemTitle, { color: colors.text }]} numberOfLines={1}>
                  {node.title}
                </Text>
                <Text style={[styles.itemMeta, { color: colors.textSecondary }]}>
                  无入链、出链或未解析链接
                </Text>
              </TouchableOpacity>
            ))
          )}
          {graph.stats.orphans > orphans.length ? (
            <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
              仅显示前 {orphans.length} 篇孤立笔记，共 {graph.stats.orphans} 篇。
            </Text>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
};

const getStyles = colors =>
  StyleSheet.create({
    container: {
      flex: 1,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    headerTitle: {
      flex: 1,
      fontSize: 18,
      fontWeight: '700',
      marginLeft: 10,
    },
    refreshButton: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 12,
    },
    content: {
      padding: 16,
      paddingBottom: 40,
    },
    centerState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 32,
      gap: 10,
    },
    stateText: {
      fontSize: 14,
      textAlign: 'center',
      lineHeight: 20,
    },
    retryButton: {
      marginTop: 6,
      paddingHorizontal: 18,
      minHeight: 40,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    retryButtonText: {
      color: colors.onPrimary || '#FFFFFF',
      fontSize: 14,
      fontWeight: '600',
    },
    statsGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
      marginBottom: 8,
    },
    statCard: {
      flexGrow: 1,
      flexBasis: '22%',
      minWidth: 72,
      paddingVertical: 10,
      paddingHorizontal: 8,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: 'center',
    },
    statValue: {
      fontSize: 20,
      fontWeight: '700',
    },
    statLabel: {
      fontSize: 11,
      marginTop: 2,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: '700',
      marginTop: 18,
      marginBottom: 8,
    },
    graphCard: {
      borderWidth: 1,
      borderRadius: 12,
      paddingTop: 6,
      paddingHorizontal: 6,
      paddingBottom: 8,
      marginBottom: 4,
    },
    graphHint: {
      fontSize: 11,
      lineHeight: 16,
      textAlign: 'center',
      paddingHorizontal: 8,
      marginTop: 4,
    },
    emptyHint: {
      fontSize: 12,
      lineHeight: 18,
      marginBottom: 4,
    },
    itemCard: {
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginBottom: 8,
    },
    itemRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    itemIndex: {
      fontSize: 13,
      fontWeight: '700',
      minWidth: 18,
    },
    itemTitle: {
      flex: 1,
      fontSize: 14,
      fontWeight: '600',
    },
    itemMeta: {
      fontSize: 12,
      marginTop: 4,
      lineHeight: 17,
    },
  });

export default NoteLinkGraphScreen;
