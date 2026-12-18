/**
 * 首页统计条（NA-HOME-23）：笔记总数 / 本地正文占用 / 待同步数量。
 *
 * - 首次挂载与 refreshToken 变化时重新统计；
 * - 加载失败或没有数据时不渲染，不占用首页布局；
 * - 纯展示，不提供点击动作。
 */

import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../context/ThemeContext';
import { loadHomeStats } from '../../services/stats/homeStats';

const HomeStatsBar = ({ refreshToken = 0, loadStats = loadHomeStats, testID = 'stats.home.row' }) => {
  const { colors } = useTheme();
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => loadStats())
      .then(result => {
        if (!cancelled) {
          setStats(result && result.noteCount > 0 ? result : null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStats(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadStats, refreshToken]);

  if (!stats) {
    return null;
  }

  const storageText = `本地 ${stats.storageLabel}`;
  const pendingText = `${stats.pendingCount} 待同步`;

  return (
    <View
      style={[styles.container, { backgroundColor: colors.card, borderColor: colors.border }]}
      testID={testID}
      accessible
      accessibilityLabel={`共 ${stats.noteCount} 篇笔记，${storageText}，${pendingText}`}
    >
      <Text style={[styles.item, { color: colors.textSecondary }]} testID="stats.home.notes">
        {`${stats.noteCount} 篇笔记`}
      </Text>
      <Text style={[styles.item, { color: colors.textSecondary }]} testID="stats.home.storage">
        {storageText}
      </Text>
      <Text
        style={[styles.item, styles.pending, { color: stats.pendingCount > 0 ? colors.warning : colors.textSecondary }]}
        testID="stats.home.pending"
      >
        {pendingText}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  item: {
    fontSize: 12,
  },
  pending: {
    marginLeft: 'auto',
  },
});

export default HomeStatsBar;
