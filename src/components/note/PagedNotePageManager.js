/**
 * 分页笔记页面管理面板（NA-PAGED-06）
 *
 * 原生只暴露 addPage，没有删除/重排/复制页的 UI 或命令。本面板把页面结构操作
 * 收敛到一处：列页、跳页、新增、复制、上移/下移、删除；具体变换与持久化由
 * SkiaPagedCanvasScreenNative 处理（导出快照 → 纯函数变换 → 写 Realm → 重新导入原生）。
 */

import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal as RNModal,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { summarizePagedPage } from '../../screens/note/pagedNotePageOps';
import PageThumbnail from './PageThumbnail';

const FALLBACK_COLORS = {
  background: '#FFFFFF',
  card: '#F5F5F5',
  surface: '#FFFFFF',
  text: '#111111',
  textSecondary: '#666666',
  primary: '#2196F3',
  onPrimary: '#FFFFFF',
  border: '#DDDDDD',
  error: '#DC2626',
};

// 首屏只渲染 12 页，避免 200 页时一次创建几百个 SVG/图片；用户可继续加载。
const INITIAL_VISIBLE_PAGES = 12;
const VISIBLE_PAGE_STEP = 24;

const PageRow = ({ page, index, active, busy, colors, styles, onSelect }) => (
  <TouchableOpacity
    style={[styles.pageRow, active && { borderColor: colors.primary }]}
    onPress={() => onSelect(index + 1)}
    disabled={busy}
    accessibilityRole="button"
    accessibilityLabel={`跳转到第 ${index + 1} 页`}
    testID={`action.pagedCanvas.pageManager.page.${index + 1}`}
  >
    <View
      style={[
        styles.pageBadge,
        active && { backgroundColor: colors.primary },
      ]}
    >
      <Text
        style={[
          styles.pageBadgeText,
          active && { color: colors.onPrimary || '#FFFFFF' },
        ]}
      >
        {index + 1}
      </Text>
    </View>
    <View style={styles.pageMeta}>
      <Text style={[styles.pageTitle, { color: colors.text }]}>
        第 {index + 1} 页
      </Text>
      <Text style={[styles.pageSummary, { color: colors.textSecondary }]} numberOfLines={1}>
        {summarizePagedPage(page)}
      </Text>
    </View>
    {active ? (
      <Text style={[styles.currentTag, { color: colors.primary }]}>当前</Text>
    ) : null}
  </TouchableOpacity>
);

const PageActionButton = ({ testID, label, icon, disabled, destructive, colors, styles, onPress }) => (
  <TouchableOpacity
    style={[
      styles.actionButton,
      { borderColor: destructive ? colors.error : colors.border },
      disabled && styles.actionButtonDisabled,
    ]}
    onPress={onPress}
    disabled={disabled}
    accessibilityRole="button"
    accessibilityLabel={label}
    accessibilityState={{ disabled: Boolean(disabled) }}
    testID={testID}
  >
    <Icon
      name={icon}
      size={18}
      color={destructive ? colors.error : colors.text}
    />
    <Text
      style={[
        styles.actionLabel,
        { color: destructive ? colors.error : colors.text },
      ]}
    >
      {label}
    </Text>
  </TouchableOpacity>
);

const PagedNotePageManager = ({
  visible,
  pages = [],
  currentPage = 1,
  busy = false,
  error = null,
  paperStyle = 'blank',
  onClose,
  onSelectPage,
  onAdd,
  onDuplicate,
  onDelete,
  onMoveUp,
  onMoveDown,
}) => {
  const themeContext = useTheme();
  const colors = themeContext?.colors || FALLBACK_COLORS;
  const styles = getStyles(colors);
  const total = Array.isArray(pages) ? pages.length : 0;
  const [thumbnailLimit, setThumbnailLimit] = useState(INITIAL_VISIBLE_PAGES);
  const [pageLimit, setPageLimit] = useState(INITIAL_VISIBLE_PAGES);

  // 打开面板或页面数变化时回到首屏窗口，避免沿用上一次的大窗口。
  useEffect(() => {
    if (visible) {
      setThumbnailLimit(INITIAL_VISIBLE_PAGES);
      setPageLimit(INITIAL_VISIBLE_PAGES);
    }
  }, [visible, total]);

  const visiblePages = pages.slice(0, pageLimit);
  const visibleThumbnails = pages.slice(0, thumbnailLimit);

  return (
    <RNModal
      visible={visible}
      transparent={true}
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet} testID="modal.pagedCanvas.pageManager">
          <View style={styles.header}>
            <Text style={[styles.heading, { color: colors.text }]}>页面管理</Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭页面管理"
              testID="action.pagedCanvas.pageManager.close"
            >
              <Icon name="close" size={22} color={colors.text} />
            </TouchableOpacity>
          </View>

          <Text
            style={[styles.selection, { color: colors.textSecondary }]}
            testID="state.pagedCanvas.pageManager.selection"
          >
            当前第 {currentPage} 页 / 共 {total} 页
          </Text>

          {total > 0 ? (
            <View
              style={styles.thumbnailStrip}
              testID="pagedCanvas.pageManager.thumbnails"
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.thumbnailStripContent}
                testID="pagedCanvas.pageManager.thumbnailList"
              >
                {visibleThumbnails.map((page, index) => {
                  const active = index + 1 === currentPage;
                  return (
                    <TouchableOpacity
                      key={`page-thumb-${index + 1}`}
                      style={[
                        styles.thumbnailCard,
                        { borderColor: active ? colors.primary : colors.border },
                      ]}
                      onPress={() => onSelectPage(index + 1)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`第 ${index + 1} 页缩略图`}
                      accessibilityState={{ selected: active, disabled: Boolean(busy) }}
                      testID={`action.pagedCanvas.pageManager.thumbnail.${index + 1}`}
                    >
                      <View style={styles.thumbnailPaper}>
                        <PageThumbnail
                          page={page}
                          width={52}
                          height={70}
                          paperStyle={paperStyle}
                          testID={`pagedCanvas.pageManager.thumbnail.canvas.${index + 1}`}
                        />
                      </View>
                      <Text
                        style={[
                          styles.thumbnailIndex,
                          { color: active ? colors.primary : colors.textSecondary },
                        ]}
                      >
                        {index + 1}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                {total > thumbnailLimit ? (
                  <TouchableOpacity
                    style={[
                      styles.thumbnailCard,
                      { borderColor: colors.border, justifyContent: 'center' },
                    ]}
                    onPress={() =>
                      setThumbnailLimit(limit =>
                        Math.min(total, limit + VISIBLE_PAGE_STEP),
                      )
                    }
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={`加载更多缩略图，剩余 ${total - thumbnailLimit} 页`}
                    testID="action.pagedCanvas.pageManager.thumbnailMore"
                  >
                    <Text style={[styles.thumbnailIndex, { color: colors.textSecondary }]}>
                      +{Math.min(VISIBLE_PAGE_STEP, total - thumbnailLimit)}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </ScrollView>
            </View>
          ) : null}

          {busy ? (
            <View style={styles.loading} testID="state.pagedCanvas.pageManager.loading">
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
                正在读取页面…
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.pageList} testID="pagedCanvas.pageManager.list">
              {total === 0 ? (
                <Text
                  style={[styles.emptyText, { color: colors.textSecondary }]}
                  testID="state.pagedCanvas.pageManager.empty"
                >
                  暂无页面
                </Text>
              ) : (
                <>
                  {visiblePages.map((page, index) => (
                    <PageRow
                      key={`page-manager-${index + 1}`}
                      page={page}
                      index={index}
                      active={index + 1 === currentPage}
                      busy={busy}
                      colors={colors}
                      styles={styles}
                      onSelect={onSelectPage}
                    />
                  ))}
                  {total > pageLimit ? (
                    <TouchableOpacity
                      style={[styles.loadMore, { borderColor: colors.border }]}
                      onPress={() =>
                        setPageLimit(limit =>
                          Math.min(total, limit + VISIBLE_PAGE_STEP),
                        )
                      }
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={`加载更多页面，剩余 ${total - pageLimit} 页`}
                      testID="action.pagedCanvas.pageManager.pageMore"
                    >
                      <Text style={[styles.loadMoreText, { color: colors.primary }]}>
                        加载更多页面（剩余 {total - pageLimit} 页）
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </ScrollView>
          )}

          {error ? (
            <Text
              style={[styles.errorText, { color: colors.error }]}
              testID="state.pagedCanvas.pageManager.error"
            >
              {error}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <PageActionButton
              testID="action.pagedCanvas.pageManager.add"
              label="新增页"
              icon="add"
              disabled={busy}
              colors={colors}
              styles={styles}
              onPress={onAdd}
            />
            <PageActionButton
              testID="action.pagedCanvas.pageManager.duplicate"
              label="复制当前页"
              icon="content-copy"
              disabled={busy || total === 0}
              colors={colors}
              styles={styles}
              onPress={onDuplicate}
            />
            <PageActionButton
              testID="action.pagedCanvas.pageManager.moveUp"
              label="上移"
              icon="arrow-upward"
              disabled={busy || currentPage <= 1}
              colors={colors}
              styles={styles}
              onPress={onMoveUp}
            />
            <PageActionButton
              testID="action.pagedCanvas.pageManager.moveDown"
              label="下移"
              icon="arrow-downward"
              disabled={busy || currentPage >= total}
              colors={colors}
              styles={styles}
              onPress={onMoveDown}
            />
            <PageActionButton
              testID="action.pagedCanvas.pageManager.delete"
              label="删除当前页"
              icon="delete-outline"
              disabled={busy || total <= 1}
              destructive={true}
              colors={colors}
              styles={styles}
              onPress={onDelete}
            />
          </View>
        </View>
      </View>
    </RNModal>
  );
};

const getStyles = (colors) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '80%',
    borderRadius: 16,
    padding: 16,
    backgroundColor: colors.surface,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  heading: {
    fontSize: 18,
    fontWeight: '600',
  },
  selection: {
    fontSize: 13,
    marginBottom: 10,
  },
  thumbnailStrip: {
    marginBottom: 10,
  },
  thumbnailStripContent: {
    paddingVertical: 2,
    paddingRight: 8,
  },
  thumbnailCard: {
    alignItems: 'center',
    marginRight: 8,
    padding: 4,
    paddingBottom: 2,
    borderRadius: 8,
    borderWidth: 2,
    backgroundColor: colors.card,
  },
  thumbnailPaper: {
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
  },
  thumbnailIndex: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  pageList: {
    maxHeight: 240,
  },
  loadMore: {
    alignItems: 'center',
    paddingVertical: 10,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '500',
  },
  pageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 10,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  pageBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.border,
  },
  pageBadgeText: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  pageMeta: {
    flex: 1,
    marginLeft: 10,
  },
  pageTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  pageSummary: {
    fontSize: 12,
    marginTop: 2,
  },
  currentTag: {
    fontSize: 12,
    fontWeight: '600',
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
  },
  loadingText: {
    marginLeft: 8,
    fontSize: 13,
  },
  emptyText: {
    textAlign: 'center',
    paddingVertical: 28,
    fontSize: 13,
  },
  errorText: {
    fontSize: 13,
    marginTop: 8,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 10,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
    marginTop: 8,
  },
  actionButtonDisabled: {
    opacity: 0.4,
  },
  actionLabel: {
    fontSize: 13,
    marginLeft: 4,
  },
});

export default PagedNotePageManager;
