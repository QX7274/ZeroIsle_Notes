import { modalAnimationType } from '../../../utils/motion';
import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { getVersions } from '../../../services/api/noteVersionApi';
import notesApi from '../../../services/api/notesApi';
// 直接从 ScreenState 模块导入，避免经 common/index 的 barrel 把整个工具栏
//（AllInOneToolbar → ColorPicker → AsyncStorage）拖进来，测试与打包都更轻。
import ScreenState, { resolveStateMessage } from '../../../components/common/ScreenState';
import { describeError } from '../../../utils/errorMessage';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../../utils/responsiveLayout';

const versionKey = item =>
  String(item?.version_id || item?.versionId || item?.id || item?._id || '');

const toLocalVersions = items =>
  (items || []).map(item => ({
    ...item,
    source: 'local',
    version_id: versionKey(item),
    id: versionKey(item),
  }));

// NA-VER-02：本地备份快照可能包含整篇正文，列表只需要展示字段。
// 恢复/对比都只按 version_id 重新取数据，因此这里裁掉正文可以避免把
// 大量 NoteBackup 内容常驻在抽屉 state 里。
const toLocalVersionRows = items =>
  toLocalVersions(items).map(item => ({
    version_id: item.version_id,
    id: item.id,
    version_number: item.version_number,
    description: item.description,
    is_auto_save: item.is_auto_save,
    created_at: item.created_at,
    updated_at: item.updated_at,
    source: 'local',
  }));

// 分区并列展示（NA-VER-02）：远程分页照旧，本地备份只在第 1 页出现，
// 默认展示最近 LOCAL_PAGE_SIZE 条并可继续展开，避免一次渲染全部快照。
export const LOCAL_PAGE_SIZE = 20;

export const buildVersionRows = ({
  remoteItems = [],
  localItems = [],
  localVisible = LOCAL_PAGE_SIZE,
  page = 1,
  remoteTotal = 0,
  localTotal = 0,
  localOnly = false,
} = {}) => {
  const rows = [];
  const locals = localItems.map(item => ({
    ...item,
    source: 'local',
    version_id: versionKey(item),
    id: versionKey(item),
  }));
  const remotes = remoteItems.map(item => ({
    ...item,
    source: item.source === 'local' ? 'local' : 'remote',
  }));
  if (localOnly) {
    if (locals.length > 0) {
      rows.push({
        kind: 'section',
        key: 'section-local',
        title: '本地备份',
        subtitle: `共 ${localTotal || locals.length} 条`,
      });
      rows.push(...locals);
    }
    return rows;
  }

  if (remotes.length > 0) {
    rows.push({
      kind: 'section',
      key: 'section-remote',
      title: '远程版本',
      subtitle: remoteTotal > remotes.length
        ? `第 ${page} 页 · 共 ${remoteTotal} 条`
        : `共 ${remoteTotal || remotes.length} 条`,
    });
    rows.push(...remotes);
  }

  if (page === 1 && locals.length > 0) {
    const visible = locals.slice(0, Math.max(0, localVisible));
    rows.push({
      kind: 'section',
      key: 'section-local',
      title: '本地备份',
      subtitle: `共 ${localTotal || locals.length} 条`,
    });
    rows.push(...visible);
    if (locals.length > visible.length) {
      rows.push({
        kind: 'localMore',
        key: 'local-more',
        hiddenCount: locals.length - visible.length,
      });
    }
  }
  return rows;
};

// 选择只允许同一来源的两个版本：远程 id 与本地 id 属于不同命名空间，
// 混选后对比/恢复会打到错误接口。切换分区时用新选择替换旧选择。
export const updateVersionSelection = (selected, id, source) => {
  const current = Array.isArray(selected) ? selected : [];
  const exists = current.some(item => item.id === id && item.source === source);
  if (exists) {
    return current.filter(item => !(item.id === id && item.source === source));
  }
  const sameSource = current.filter(item => item.source === source);
  if (current.length > 0 && sameSource.length !== current.length) {
    return [{ id, source }];
  }
  if (sameSource.length >= 2) {
    return [sameSource[1], { id, source }];
  }
  return [...current, { id, source }];
};

// 单条版本行单独导出：FlatList 在 jestSetup 里是字符串宿主，抽屉整体渲染时
// 不会执行 renderItem，行级主题/无障碍断言只能直接渲染这一层。
export function VersionHistoryRow({ item, isSelected, palette, onToggle, onRestore }) {
  const itemKey = versionKey(item);
  const label = `版本 ${item.version_number}${item.is_auto_save ? '，自动保存' : ''}${item.source === 'local' ? '，本地' : ''}`;
  return (
    <TouchableOpacity
      style={[
        styles.row,
        isSelected && {
          backgroundColor: `${palette.primary}14`,
          borderRadius: 6,
          paddingHorizontal: 6,
        },
      ]}
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(isSelected) }}
      accessibilityLabel={label}
      testID={`item.versionHistory.${itemKey}`}
    >
      <View style={{ flex: 1 }}>
        <Text
          style={{ color: palette.text, fontWeight: '600' }}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        >
          v{item.version_number} {item.is_auto_save ? '· (Auto)' : ''}{item.source === 'local' ? ' · 本地' : ''}
        </Text>
        <Text
          style={{ color: palette.textSecondary, opacity: 0.9, marginTop: 2 }}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        >
          {item.description || '无说明'}
        </Text>
        <Text
          style={{ color: palette.textSecondary, opacity: 0.7, marginTop: 2, fontSize: 12 }}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        >
          {new Date(item.created_at).toLocaleString?.() || ''}
        </Text>
      </View>
      <TouchableOpacity
        style={{
          backgroundColor: `${palette.error}14`,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 6,
          marginLeft: 8,
        }}
        onPress={onRestore}
        accessibilityRole="button"
        accessibilityLabel={`恢复${label}`}
        testID={`action.versionHistory.restore.${itemKey}`}
      >
        <Text
          style={{ color: palette.error, fontWeight: '600' }}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        >
          恢复
        </Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );
}

// A simple right-side drawer implemented via Modal
// Props:
// - noteId (string)
// - visible (bool)
// - onRequestClose () => void
// - onRestore (versionId) => void
// - onCompare (fromId, toId) => void
// - theme (optional)
export default function VersionHistoryDrawer({ noteId, visible, onRequestClose, onRestore, onCompare, theme }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState([]);
  const [localItems, setLocalItems] = useState([]);
  const [localTotal, setLocalTotal] = useState(0);
  const [localVisible, setLocalVisible] = useState(LOCAL_PAGE_SIZE);
  const [localOnly, setLocalOnly] = useState(false);
  const [selected, setSelected] = useState([]); // [{id, source}]
  const { width: windowWidth } = useWindowDimensions();

  // NA-UX-08/10：抽屉原先写死浅色背景/蓝色按钮，暗色主题下整块发白；
  // 平板宽屏下 85% 会过宽。这里跟随主题取色，并给宽度设上限。
  const colors = (theme && theme.colors) || {};
  const palette = {
    card: colors.card || '#FFFFFF',
    text: colors.text || '#111111',
    textSecondary: colors.textSecondary || '#666666',
    border: colors.border || '#DDDDDD',
    primary: colors.primary || '#2F54EB',
    error: colors.error || '#B00020',
    onPrimary: colors.onPrimary || '#FFFFFF',
  };
  const panelWidth = Math.min(
    Math.max(320, (Number(windowWidth) || 375) * 0.85),
    520,
  );

  const load = useCallback(async (p = 1) => {
    if (!noteId) {return;}
    const applyLocalPage = (rows) => {
      const start = (p - 1) * pageSize;
      setItems(rows.slice(start, start + pageSize));
      setTotal(rows.length);
      setPage(p);
    };

    const loadLocal = async () => {
      try {
        return toLocalVersionRows(await notesApi.getNoteHistory(noteId));
      } catch (localError) {
        // 本地快照损坏/笔记尚未落 Realm 时，远程版本仍应可用。
        return [];
      }
    };

    try {
      setLoading(true);
      setError(null);
      // NA-VER-02：翻页/刷新后清空选择，避免本地 id 与远程 id 混用比较。
      setSelected([]);
      const res = await getVersions(noteId, { page: p, pageSize });
      const remoteItems = (res.items || []).map(item => ({ ...item, source: 'remote' }));
      const localRows = await loadLocal();

      // AUD-A-005：笔记尚未上行时服务端没有版本，回退到本地 NoteBackup 分页。
      if (remoteItems.length === 0) {
        setLocalItems(localRows);
        setLocalTotal(localRows.length);
        setLocalOnly(localRows.length > 0);
        setLocalVisible(LOCAL_PAGE_SIZE);
        if (localRows.length > 0) {
          applyLocalPage(localRows);
          return;
        }
      }

      // 远程与本地并存时分区并列展示；本地分区只在第 1 页出现。
      setLocalItems(localRows);
      setLocalTotal(localRows.length);
      setLocalOnly(false);
      setLocalVisible(LOCAL_PAGE_SIZE);
      setItems(remoteItems);
      setTotal(res.total || 0);
      setPage(res.page || p);
      setPageSize(res.pageSize || pageSize);
    } catch (e) {
      // 服务端不可用（离线/404）时同样回退本地备份，而不是只显示错误。
      const localRows = await loadLocal();
      if (localRows.length > 0) {
        setLocalItems(localRows);
        setLocalTotal(localRows.length);
        setLocalOnly(true);
        setLocalVisible(LOCAL_PAGE_SIZE);
        applyLocalPage(localRows);
        setLoading(false);
        return;
      }
      setError(describeError(e, { action: '加载版本历史' }).message);
    } finally {
      setLoading(false);
    }
  }, [noteId, pageSize]);

  useEffect(() => {
    if (visible) {load(1);}
  }, [load, visible]);

  const toggleSelect = (id, source) => {
    setSelected(prev => updateVersionSelection(prev, id, source));
  };

  const compare = () => {
    if (selected.length !== 2) {return;}
    onCompare && onCompare(selected[0].id, selected[1].id);
  };

  const restore = (item) => {
    onRestore && onRestore(versionKey(item), item);
  };

  const rows = buildVersionRows({
    remoteItems: items,
    localItems: localOnly ? items : localItems,
    localVisible,
    page,
    remoteTotal: total,
    localTotal,
    localOnly,
  });

  const renderItem = ({ item }) => {
    if (item.kind === 'section') {
      return (
        <View
          style={[styles.sectionHeader, { borderColor: palette.border }]}
          testID={`state.versionHistory.section.${item.key === 'section-local' ? 'local' : 'remote'}`}
        >
          <Text
            style={{ color: palette.text, fontWeight: '700' }}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            {item.title}
          </Text>
          <Text
            style={{ color: palette.textSecondary, fontSize: 12 }}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            {item.subtitle}
          </Text>
        </View>
      );
    }
    if (item.kind === 'localMore') {
      return (
        <TouchableOpacity
          onPress={() => setLocalVisible(count => count + LOCAL_PAGE_SIZE)}
          style={[styles.localMore, { backgroundColor: `${palette.primary}10` }]}
          accessibilityRole="button"
          accessibilityLabel={`加载更多本地备份，还有${item.hiddenCount}条`}
          testID="action.versionHistory.localMore"
        >
          <Text
            style={{ color: palette.primary }}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            {`加载更多本地备份（还有 ${item.hiddenCount} 条）`}
          </Text>
        </TouchableOpacity>
      );
    }
    const itemKey = versionKey(item);
    const itemSource = item.source === 'local' ? 'local' : 'remote';
    return (
      <VersionHistoryRow
        item={item}
        isSelected={selected.some(
          entry => entry.id === itemKey && entry.source === itemSource,
        )}
        palette={palette}
        onToggle={() => toggleSelect(itemKey, itemSource)}
        onRestore={() => restore(item)}
      />
    );
  };

  const canPrev = page > 1;
  const canNext = page * pageSize < total;

  return (
    <Modal visible={visible} animationType={modalAnimationType('slide')} transparent onRequestClose={onRequestClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.panel,
            {
              width: panelWidth,
              backgroundColor: palette.card,
              borderColor: palette.border,
            },
          ]}
          testID="overlay.versionHistory.panel"
        >
          <View style={[styles.header, { borderColor: palette.border }]}>
            <Text
              style={{ color: palette.text, fontWeight: '700', fontSize: 16 }}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              历史版本
            </Text>
            <View style={{ flexDirection: 'row' }}>
              <TouchableOpacity
                onPress={() => load(page)}
                style={[styles.headerBtn, { backgroundColor: `${palette.primary}10` }]}
                accessibilityRole="button"
                accessibilityLabel="刷新历史版本"
                testID="action.versionHistory.refresh"
              >
                <Text
                  style={{ color: palette.primary }}
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                >
                  刷新
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={onRequestClose}
                style={[styles.headerBtn, { backgroundColor: `${palette.primary}10` }]}
                accessibilityRole="button"
                accessibilityLabel="关闭历史版本"
                testID="action.versionHistory.close"
              >
                <Text
                  style={{ color: palette.text }}
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                >
                  关闭
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {loading ? (
            <ScreenState
              status="loading"
              scope="note.versionHistory"
              loadingText="正在加载历史版本..."
              style={{ flex: 1 }}
            />
          ) : error ? (
            <ScreenState
              status="error"
              scope="note.versionHistory"
              title="历史版本加载失败"
              message={resolveStateMessage(error, '请稍后重试')}
              onRetry={() => load(page)}
              style={{ flex: 1 }}
            />
          ) : (
            <>
              <FlatList
                data={rows}
                keyExtractor={it =>
                  it.kind
                    ? it.key
                    : `${it.source === 'local' ? 'local' : 'remote'}:${versionKey(it)}`
                }
                renderItem={renderItem}
                ItemSeparatorComponent={() => (
                  <View style={[styles.sep, { backgroundColor: palette.border }]} />
                )}
                contentContainerStyle={styles.list}
                ListEmptyComponent={
                  <ScreenState
                    status="empty"
                    scope="note.versionHistory"
                    icon="history"
                    title="暂无版本"
                    style={{ flexGrow: 1 }}
                  />
                }
              />
              <View style={[styles.footer, { borderColor: palette.border }]}>
                <View style={styles.pager}>
                  <TouchableOpacity
                    disabled={!canPrev}
                    onPress={() => { if (canPrev) {load(page - 1);} }}
                    style={[
                      styles.pagerBtn,
                      { backgroundColor: `${palette.primary}10` },
                      !canPrev && styles.disabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="上一页"
                    accessibilityState={{ disabled: !canPrev }}
                  >
                    <Text
                      style={{ color: palette.text }}
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                    >
                      {'‹ 上一页'}
                    </Text>
                  </TouchableOpacity>
                  <Text
                    style={{ color: palette.textSecondary }}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  >
                    {page} / {Math.max(1, Math.ceil((total || 0) / (pageSize || 1)))}
                  </Text>
                  <TouchableOpacity
                    disabled={!canNext}
                    onPress={() => { if (canNext) {load(page + 1);} }}
                    style={[
                      styles.pagerBtn,
                      { backgroundColor: `${palette.primary}10` },
                      !canNext && styles.disabled,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="下一页"
                    accessibilityState={{ disabled: !canNext }}
                  >
                    <Text
                      style={{ color: palette.text }}
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                    >
                      {'下一页 ›'}
                    </Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  disabled={selected.length !== 2}
                  onPress={compare}
                  style={[
                    styles.compareBtn,
                    { backgroundColor: palette.primary },
                    selected.length !== 2 && styles.disabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="对比选中的两个版本"
                  accessibilityState={{ disabled: selected.length !== 2 }}
                  testID="action.versionHistory.compare"
                >
                  <Text
                    style={{ color: palette.onPrimary, fontWeight: '700' }}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  >
                    对比选中
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.2)',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  // 颜色全部由 palette 注入（NA-UX-08），这里只保留布局。
  panel: {
    borderLeftWidth: 1,
    paddingBottom: 8,
  },
  header: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: 8,
    borderRadius: 6,
  },
  list: {
    padding: 12,
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 8,
    alignItems: 'center',
  },
  sep: {
    height: 1,
    marginVertical: 6,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingVertical: 8,
    marginTop: 4,
    borderBottomWidth: 1,
  },
  localMore: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
    marginTop: 6,
  },
  footer: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
  },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pagerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  disabled: {
    opacity: 0.5,
  },
  compareBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
});
