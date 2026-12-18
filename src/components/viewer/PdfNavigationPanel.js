/**
 * PDF 目录 / 页面缩略图面板（NA-FILE-04）。
 *
 * 一个入口两页签，避免在已经很挤的查看器顶栏再加两个按钮：
 * - 目录：读取原生 outline，树形缩进展示，点击跳页；Android 明确显示
 *   「当前平台不支持读取 PDF 目录」，不伪装成「该 PDF 没有目录」。
 * - 缩略图：按 12 页一批懒加载 JPEG data URI，点击跳页，可继续加载。
 *
 * 所有异步结果都用请求序号守卫，切换 PDF/关闭面板后旧响应不会覆盖新状态。
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {modalAnimationType} from '../../utils/motion';
import {
  flattenPdfOutline,
  loadPdfOutline,
  loadPdfThumbnails,
} from '../../services/pdf/pdfToolsService';

const THUMB_BATCH_SIZE = 12;
const THUMB_WIDTH = 160;

const PdfNavigationPanel = ({
  visible,
  onClose,
  uri,
  currentPage = 1,
  totalPages = 0,
  onJump,
  colors,
}) => {
  const palette = colors || {};
  const textColor = palette.text || '#111111';
  const mutedColor = palette.textSecondary || '#666666';
  const primaryColor = palette.primary || '#2563EB';
  const borderColor = palette.border || '#E5E7EB';
  const cardColor = palette.card || '#FFFFFF';

  const [tab, setTab] = useState('outline');
  const [outlineStatus, setOutlineStatus] = useState('idle');
  const [outlineItems, setOutlineItems] = useState([]);
  const [outlineReason, setOutlineReason] = useState('');
  const [outlineError, setOutlineError] = useState('');
  const [thumbStatus, setThumbStatus] = useState('idle');
  const [thumbs, setThumbs] = useState([]);
  const [thumbError, setThumbError] = useState('');
  const [thumbLoadingMore, setThumbLoadingMore] = useState(false);

  const outlineRequestRef = useRef(0);
  const thumbRequestRef = useRef(0);

  // 换 PDF 时把两个页签的状态全部清掉，避免上一份文档的目录/缩略图串台。
  useEffect(() => {
    outlineRequestRef.current += 1;
    thumbRequestRef.current += 1;
    setOutlineStatus('idle');
    setOutlineItems([]);
    setOutlineReason('');
    setOutlineError('');
    setThumbStatus('idle');
    setThumbs([]);
    setThumbError('');
    setThumbLoadingMore(false);
  }, [uri]);

  const loadOutline = useCallback(async () => {
    if (!uri) {
      return;
    }
    const token = outlineRequestRef.current + 1;
    outlineRequestRef.current = token;
    setOutlineStatus('loading');
    setOutlineError('');
    try {
      const result = await loadPdfOutline(uri);
      if (token !== outlineRequestRef.current) {
        return;
      }
      setOutlineItems(flattenPdfOutline(result.items));
      setOutlineReason(result.reason || '');
      setOutlineStatus(result.supported ? 'success' : 'unsupported');
    } catch (error) {
      if (token !== outlineRequestRef.current) {
        return;
      }
      console.warn('[PdfNavigationPanel] 读取目录失败:', error);
      setOutlineError(error?.message || '读取目录失败');
      setOutlineStatus('error');
    }
  }, [uri]);

  useEffect(() => {
    if (visible) {
      loadOutline();
    }
  }, [visible, loadOutline]);

  const loadThumbs = useCallback(
    async ({startPage = 1, append = false} = {}) => {
      if (!uri) {
        return;
      }
      const token = thumbRequestRef.current + 1;
      thumbRequestRef.current = token;
      if (append) {
        setThumbLoadingMore(true);
      } else {
        setThumbStatus('loading');
        setThumbs([]);
      }
      setThumbError('');
      try {
        const items = await loadPdfThumbnails(uri, {
          startPage,
          count: THUMB_BATCH_SIZE,
          width: THUMB_WIDTH,
        });
        if (token !== thumbRequestRef.current) {
          return;
        }
        setThumbs(previous => {
          if (!append) {
            return items;
          }
          const knownPages = new Set(previous.map(item => item.page));
          return [
            ...previous,
            ...items.filter(item => !knownPages.has(item.page)),
          ];
        });
        setThumbStatus('success');
      } catch (error) {
        if (token !== thumbRequestRef.current) {
          return;
        }
        console.warn('[PdfNavigationPanel] 读取缩略图失败:', error);
        setThumbError(error?.message || '读取缩略图失败');
        setThumbStatus('error');
      } finally {
        if (token === thumbRequestRef.current) {
          setThumbLoadingMore(false);
        }
      }
    },
    [uri],
  );

  useEffect(() => {
    if (visible && tab === 'thumbnails' && thumbStatus === 'idle') {
      loadThumbs({startPage: 1});
    }
  }, [visible, tab, thumbStatus, loadThumbs]);

  const handleJump = page => {
    const target = Number(page);
    if (!Number.isFinite(target) || target <= 0) {
      return;
    }
    onJump?.(Math.round(target));
  };

  const nextThumbPage = thumbs.length
    ? Math.max(...thumbs.map(item => item.page)) + 1
    : 1;
  const hasMoreThumbs =
    thumbStatus === 'success' &&
    nextThumbPage > 0 &&
    (totalPages <= 0 || nextThumbPage <= totalPages);

  const renderOutline = () => {
    if (outlineStatus === 'loading') {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.outline.loading">
          <ActivityIndicator color={primaryColor} />
          <Text style={[styles.stateText, {color: mutedColor}]}>
            正在读取目录…
          </Text>
        </View>
      );
    }
    if (outlineStatus === 'unsupported') {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.outline.unsupported">
          <Icon name="info-outline" size={30} color={mutedColor} />
          <Text style={[styles.stateText, {color: mutedColor}]}>
            {outlineReason || '当前平台不支持读取 PDF 目录'}
          </Text>
        </View>
      );
    }
    if (outlineStatus === 'error') {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.outline.error">
          <Text style={[styles.stateText, {color: mutedColor}]}>
            {outlineError || '读取目录失败'}
          </Text>
          <TouchableOpacity
            testID="action.pdfNavigation.retryOutline"
            accessibilityRole="button"
            accessibilityLabel="重试读取PDF目录"
            onPress={loadOutline}
            style={[styles.retryButton, {borderColor: primaryColor}]}
          >
            <Text style={{color: primaryColor}}>重试</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (outlineItems.length === 0) {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.outline.empty">
          <Icon name="toc" size={30} color={mutedColor} />
          <Text style={[styles.stateText, {color: mutedColor}]}>
            该 PDF 没有目录
          </Text>
        </View>
      );
    }
    return (
      <ScrollView
        testID="list.pdfNavigation.outline"
        contentContainerStyle={styles.listContent}
      >
        {outlineItems.map(item => {
          const disabled = item.page <= 0;
          const active = item.page === currentPage;
          return (
            <TouchableOpacity
              key={item.key}
              testID={`action.pdfNavigation.outline.${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}${item.page > 0 ? `，第 ${item.page} 页` : ''}`}
              accessibilityState={{disabled, selected: active}}
              disabled={disabled}
              onPress={() => handleJump(item.page)}
              style={[
                styles.outlineRow,
                {borderBottomColor: borderColor},
                disabled && styles.disabledRow,
              ]}
            >
              <Text
                numberOfLines={2}
                style={[
                  styles.outlineTitle,
                  {
                    color: active ? primaryColor : textColor,
                    marginLeft: item.depth * 14,
                  },
                ]}
              >
                {item.title}
              </Text>
              <Text style={[styles.outlinePage, {color: mutedColor}]}>
                {item.page > 0 ? `第 ${item.page} 页` : '无页码'}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    );
  };

  const renderThumbnails = () => {
    if (thumbStatus === 'loading') {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.thumbnails.loading">
          <ActivityIndicator color={primaryColor} />
          <Text style={[styles.stateText, {color: mutedColor}]}>
            正在生成页面缩略图…
          </Text>
        </View>
      );
    }
    if (thumbStatus === 'error') {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.thumbnails.error">
          <Text style={[styles.stateText, {color: mutedColor}]}>
            {thumbError || '读取缩略图失败'}
          </Text>
          <TouchableOpacity
            testID="action.pdfNavigation.retryThumbnails"
            accessibilityRole="button"
            accessibilityLabel="重试生成PDF缩略图"
            onPress={() => loadThumbs({startPage: 1})}
            style={[styles.retryButton, {borderColor: primaryColor}]}
          >
            <Text style={{color: primaryColor}}>重试</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (thumbs.length === 0) {
      return (
        <View style={styles.stateBox} testID="state.pdfNavigation.thumbnails.empty">
          <Icon name="photo-library" size={30} color={mutedColor} />
          <Text style={[styles.stateText, {color: mutedColor}]}>
            没有可预览的页面
          </Text>
        </View>
      );
    }
    return (
      <ScrollView
        testID="list.pdfNavigation.thumbnails"
        contentContainerStyle={styles.thumbGrid}
      >
        {thumbs.map(item => {
          const active = item.page === currentPage;
          return (
            <TouchableOpacity
              key={String(item.page)}
              testID={`action.pdfNavigation.thumbnail.${item.page}`}
              accessibilityRole="button"
              accessibilityLabel={`跳转到第 ${item.page} 页`}
              accessibilityState={{selected: active}}
              onPress={() => handleJump(item.page)}
              style={[
                styles.thumbItem,
                {
                  borderColor: active ? primaryColor : borderColor,
                },
              ]}
            >
              <Image
                source={{uri: item.dataUri}}
                style={styles.thumbImage}
                resizeMode="contain"
              />
              <Text
                style={[
                  styles.thumbLabel,
                  {color: active ? primaryColor : mutedColor},
                ]}
              >
                {item.page}
              </Text>
            </TouchableOpacity>
          );
        })}
        {hasMoreThumbs || thumbLoadingMore ? (
          <View style={styles.thumbFooter}>
            {thumbLoadingMore ? (
              <ActivityIndicator color={primaryColor} />
            ) : (
              <TouchableOpacity
                testID="action.pdfNavigation.loadMore"
                accessibilityRole="button"
                accessibilityLabel="加载更多PDF页面缩略图"
                onPress={() =>
                  loadThumbs({startPage: nextThumbPage, append: true})
                }
                style={[styles.retryButton, {borderColor: primaryColor}]}
              >
                <Text style={{color: primaryColor}}>加载更多</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}
      </ScrollView>
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('fade')}
      onRequestClose={onClose}
    >
      <View style={styles.root}>
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={onClose}
          testID="modal.pdfNavigation.backdrop"
        />
        <View style={[styles.sheet, {backgroundColor: cardColor}]} testID="modal.pdfNavigation">
          <View style={styles.header}>
            <Text style={[styles.title, {color: textColor}]}>PDF 导航</Text>
            <TouchableOpacity
              testID="action.pdfNavigation.close"
              accessibilityRole="button"
              accessibilityLabel="关闭PDF导航"
              onPress={onClose}
              style={styles.closeButton}
            >
              <Icon name="close" size={22} color={mutedColor} />
            </TouchableOpacity>
          </View>

          <View style={[styles.tabs, {borderBottomColor: borderColor}]}>
            <TouchableOpacity
              testID="tab.pdfNavigation.outline"
              accessibilityRole="tab"
              accessibilityState={{selected: tab === 'outline'}}
              onPress={() => setTab('outline')}
              style={[
                styles.tab,
                tab === 'outline' && {borderBottomColor: primaryColor},
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  {color: tab === 'outline' ? primaryColor : mutedColor},
                ]}
              >
                目录
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="tab.pdfNavigation.thumbnails"
              accessibilityRole="tab"
              accessibilityState={{selected: tab === 'thumbnails'}}
              onPress={() => setTab('thumbnails')}
              style={[
                styles.tab,
                tab === 'thumbnails' && {borderBottomColor: primaryColor},
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  {color: tab === 'thumbnails' ? primaryColor : mutedColor},
                ]}
              >
                缩略图
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.body}>
            {tab === 'outline' ? renderOutline() : renderThumbnails()}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  sheet: {
    height: '72%',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingTop: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
  },
  closeButton: {
    padding: 6,
  },
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tab: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabText: {
    fontSize: 14,
    fontWeight: '500',
  },
  body: {
    flex: 1,
  },
  stateBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
  stateText: {
    fontSize: 13,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 18,
  },
  outlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  disabledRow: {
    opacity: 0.45,
  },
  outlineTitle: {
    flex: 1,
    fontSize: 14,
  },
  outlinePage: {
    fontSize: 12,
    marginLeft: 12,
  },
  listContent: {
    paddingBottom: 24,
  },
  thumbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 24,
  },
  thumbItem: {
    width: '30%',
    marginVertical: 6,
    borderWidth: 2,
    borderRadius: 8,
    padding: 4,
    alignItems: 'center',
  },
  thumbImage: {
    width: '100%',
    height: 116,
    borderRadius: 4,
    backgroundColor: '#F3F4F6',
  },
  thumbLabel: {
    fontSize: 12,
    marginTop: 4,
  },
  thumbFooter: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 14,
  },
});

export default PdfNavigationPanel;
