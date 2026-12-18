import React, { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  ScrollView,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import useOrientation from '../../utils/hooks/useOrientation';
import { resolveGridColumns, resolveGridItemWidth } from '../../utils/homeGrid';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../utils/responsiveLayout';
import { describeError } from '../../utils/errorMessage';
import {
  startMeasurement,
  finishMeasurement,
} from '../../utils/performanceMonitor';
import { lightFeedback, warningFeedback } from '../../utils/haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import RenameDialog from '../../components/common/RenameDialog';
import { showToast } from '../../components/common/ToastHelper';
import DocumentPicker, { types } from 'react-native-document-picker';
import RNFS from 'react-native-fs';
import { useTheme } from '../../context/ThemeContext';
import realmService from '../../services/database/realmService';
import { useDispatch, useSelector } from 'react-redux';
import { setNotes as setNotesAction, addNote, deleteNote, selectAllNotes, updateNote } from '../../redux/slices/notesSlice';
import notesApi from '../../services/api/notesApi';
import { networkService } from '../../services/network/networkService';
import Icon from 'react-native-vector-icons/Ionicons';
import { Text } from 'react-native'; // 直接从react-native导入Text组件
import UnifiedSearchBar from '../../components/search/UnifiedSearchBar';
import { shouldNavigateHomeSearch } from '../../components/search/searchNavigation';
import SortControl from '../../components/home/SortControl';
import HomeStatsBar from '../../components/home/HomeStatsBar';
import TagFilterModal from '../../components/home/TagFilterModal';
import SmartViewModal from '../../components/home/SmartViewModal';
import BatchTagModal from '../../components/home/BatchTagModal';
import BatchCategoryModal from '../../components/home/BatchCategoryModal';
import SyncIndicator from '../../components/SyncIndicator';
import ProcessingProgressModal from '../../components/common/ProcessingProgressModal';
// OfflineIndicator 已移除
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import CreateContentModal from '../../components/common/CreateContentModal';
import CardTypeModal from '../../components/common/CardTypeModal';
import CanvasStyleModal from '../../components/canvas/CanvasStyleModal';
import NoteStyleModal from '../../components/note/NoteStyleModal';
import NoteOrganizationModal from '../../components/note/NoteOrganizationModal';
import OfflineBanner from '../../components/common/OfflineBanner';
import ListSkeleton from '../../components/common/ListSkeleton';
import TemplatePickerModal from '../../components/common/TemplatePickerModal';
import { createNoteFromTemplate } from '../../services/notes/noteTemplateService';
import { duplicateTextNote } from '../../services/notes/noteDuplicate';
import {
  NOTE_LIST_FILTERS,
  NOTE_SMART_VIEWS,
  applyNoteFlagToList,
  applyPinnedFirst,
  areAllBatchFlagsSet,
  batchFlagLabel,
  filterNotesForView,
  filterNotesByCategory,
  filterNotesBySmartView,
  filterNotesByTag,
  noteListFilterToQueryOptions as listFilterToQueryOptions,
  resolveBatchFlagTarget,
  splitBatchFlagResults,
} from '../../services/notes/noteListFilter';
import { createBlankTextNote } from '../../services/notes/textNoteService';
import {
  getNoteKey,
  loadManualOrder,
  mergeManualOrder,
  moveManualOrderItem,
  saveManualOrder,
  sortNotesByManualOrder,
} from '../../services/notes/manualOrderService';
import {
  isPrintableTextNote,
  printNote,
} from '../../services/print/notePrintService';
import {
  resolveHomeListState,
  shouldShowHomeListSkeleton,
} from './homeListState';
import {
  collectSelectableIds,
  getNoteIdentity,
  listSelectedIds,
  pruneSelectedIds,
  selectAllIds,
  selectRangeIds,
  toggleSelectedId,
} from '../../services/notes/noteSelection';
import {
  importTextFiles,
  isTextImportFile,
} from '../../services/notes/textImportService';
import {
  pickTextFolder,
} from '../../services/notes/folderImportService';
// NA-EXT-08：卡片评论数徽标（批量计数端点；失败时静默不显示）。
import noteCommentApi, {
  resolveNoteId as resolveCommentNoteId,
} from '../../services/api/noteCommentApi';
import NoteActionsSheet from '../../components/note/NoteActionsSheet';
import {
  buildExportFileName,
  formatNoteContent,
} from '../../services/export/noteExportService';
import { exportNotesAsZip } from '../../services/export/noteBatchExportService';
import fileHistoryService from '../../services/fileHistoryService';
import { toRealmDate } from '../../utils/dateUtils';
// 列表投影兼容层（里程碑 5.1）：让卡片同时支持「完整笔记对象」与「轻量 summary」两种数据源
import {
  getItemPreviewText,
  itemHasContent,
  itemHasPages,
  itemHasStrokeData,
  getItemContentLikeText,
  isUntaggedSummary,
  resolveFullNote,
  resolveItemContent,
} from './noteItemProjection';
// 未打标自愈（里程碑 5.1 收尾）：检测到未打标 summary 时后台幂等回填，成功后自动重载切回轻量路径
import {
  backfillNotePreviewMetadata,
  createPreviewSelfHealController,
  withPreviewSelfHealFlag,
} from '../../services/notes/backfillNotePreviewMetadata';
// 列表分页（里程碑 5.1 续 / WS-P）：Realm 可下推排序判定 + 分页状态 + 离线 summary 查询
import {
  getNoteSummariesFromOfflineStorage,
  resolveListSortPolicy,
  resolveSortComparator,
  computeHasMore,
  markNoteOpenedAt,
} from '../../services/offline/getNotes';
// 写入侧打标（HomeScreen 自己直写 Realm 的三处）：直接用 notePreview 既有导出
import { buildNotePreview, mergePreviewMetadata } from '../../models/utils/notePreview';

const FALLBACK_COLORS = {
  primary: '#007AFF',
  text: '#000000',
  textSecondary: '#8E8E93',
  card: '#FFFFFF',
  background: '#F2F2F2',
  border: '#E5E5EA',
  shadow: 'rgba(0,0,0,0.1)',
};

/**
 * 列表页单次加载的轻量 summary 条数上限（里程碑 5.1）。
 *
 * 分页在 Realm Results 层完成：每一页只物化这一页的 summary（不含 content/pages/strokeData）。
 * 取满一页说明可能还有后续数据，loadNotesListPayload 会按 skip 继续取，直到取回完整列表。
 */
const LIST_SUMMARY_LIMIT = 500;

/** summary 分页累计的安全上限：上游若忽略 skip 也不会死循环 */
const MAX_LIST_SUMMARIES = 100000;

/**
 * 首页列表分页页大小（里程碑 5.1 续）。
 * 仅对「可下推 Realm 的排序」（updated_at / created_at）生效；其它排序保持一次性全量 + JS 排序。
 */
const LIST_PAGE_SIZE = 50;

/** 触底判定的容差（px）：滚动到距底部该距离内即触发「加载更多」 */
/**
 * NA-HOME-04：返回首页时自动刷新的最小间隔。
 * 首次 focus 往往紧跟初始化加载完成，节流避免刚加载完又重复加载一次；
 * 从编辑页返回（通常远超该间隔）仍会刷新列表，修复「其他页面改完回到首页列表陈旧」。
 */
const FOCUS_REFRESH_MIN_INTERVAL_MS = 1500;

const LIST_END_THRESHOLD = 240;

/**
 * 给 HomeScreen 自己直写 Realm 的笔记补上列表预览元数据（里程碑 5.1）。
 *
 * 直接用 notePreview 的既有导出（buildNotePreview + mergePreviewMetadata），
 * 不改动这些写入点既有的字段与行为，只是增量合并 metadata。
 *
 * @param {Object} note 即将落库的笔记对象
 * @returns {Object} 带预览 metadata 的新对象（不修改入参）
 */
const withLocalPreviewMetadata = (note) => {
  const source = note || {};
  return {
    ...source,
    metadata: mergePreviewMetadata(source.metadata, buildNotePreview({
      content: source.content,
      pages: source.pages,
      strokeData: source.strokeData,
    })),
  };
};

// ---------------------------------------------------------------------------
// 首屏就绪埋点（WS-R / 10 万条性能验收基线）
//
// 数据就绪并完成一次渲染调度后，打印一行稳定可 grep 的日志：
//   [PERF] 首屏就绪 ms=<n> source=<summary-page|fallback> count=<n>
// - ms 由 App.js 在模块加载时写入的 global.__APP_START_TS__ 推算；
// - source 只区分「轻量 summary 首页」与「其余回退路径」，保持口径稳定；
// - 每个应用会话只打印一次（由组件内 ref 守卫），不会每次重渲染都刷屏。
// ---------------------------------------------------------------------------

/** 首屏就绪日志前缀（接受采集时直接 grep 这一行） */
const PERF_FIRST_SCREEN_LOG_PREFIX = '[PERF] 首屏就绪';

/**
 * 把内部数据源标识映射为稳定的埋点取值。
 * @param {string} [source] loadNotesListPayload 返回的 source
 * @returns {'summary-page'|'fallback'}
 */
const toPerfReadySource = (source) => (source === 'summary-page' ? 'summary-page' : 'fallback');

/**
 * 打印首屏就绪日志。没有启动时间戳（非 App 入口 / 单测）时静默跳过，
 * 避免打印出误导性的 ms 数值。
 * @param {Object} params
 * @param {number} [params.appStartTs] App 模块加载时间戳
 * @param {string} params.source 'summary-page' | 'fallback'
 * @param {number} params.count 就绪时的列表条数
 */
const emitFirstScreenReadyLog = ({ appStartTs, source, count }) => {
  const startedAt = Number(appStartTs);
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return;
  }
  console.log(
    `${PERF_FIRST_SCREEN_LOG_PREFIX} ms=${Date.now() - startedAt} source=${source} count=${count}`,
  );
};

/**
 * 会话级「未打标自愈」控制器（模块级：跨 HomeScreen 重挂载共享尝试次数，
 * 严格按「每个应用会话最多尝试 N 次」约束，避免反复全表扫描）。
 *
 * 通过 bridge 与当前挂载实例解耦：
 * - reload：调用当前实例的 loadNotes（复用既有加载路径）；
 * - mounted：实例卸载后不再触发，也不重载，避免卸载后 setState。
 */
const previewSelfHealBridge = {
  reload: null,
  mounted: false,
};

const previewSelfHealController = createPreviewSelfHealController({
  backfill: () => backfillNotePreviewMetadata({ batchSize: 200 }),
  reload: () => (previewSelfHealBridge.reload ? previewSelfHealBridge.reload() : null),
  isCancelled: () => !previewSelfHealBridge.mounted,
});

/**
 * 列表数据源（里程碑 5.1）：优先轻量 summary，异常或空结果自动回退到既有 notesApi.getAllNotes()。
 *
 * 契约与 getAllNotes() 保持一致（{ success, data, isOffline }），因此调用方无需分支处理。
 *
 * 重要：summary 形态下 content / pages / strokeData 字段**不存在**（undefined），
 * 需要正文的路径必须用 resolveItemContent(item, notesApi.getById) 按 id 延迟加载，
 * 绝不能直接读 item.content。
 *
 * 分页（WS-P / WS-T）：
 * - 当前排序可下推 Realm 时，只取第一页（LIST_PAGE_SIZE），后续页由「触底/加载更多」
 *   按 skip 追加 —— 首页首屏不再 O(n) 物化。可下推集合 = updated_desc/recent_desc/asc
 *   （last_opened_at 主键 + updated_at 兜底，WS-T 落库后「最近访问」也能分页）、
 *   updated_asc、created_desc/asc；
 * - 排序无法下推 Realm（title/type/size/manual）时，保持既有「一次性取全量 summary + JS 侧 sortNotes」，
 *   避免跨页顺序不一致（详见 resolveListSortPolicy）。
 * - 任何异常 / 空结果依然回退 getAllNotes()，保证最坏情况与今天一致。
 *
 * @param {string} [sortOption] 当前 UI 排序 id
 * @returns {Promise<Object>} { success, data, isOffline, paginated?, hasMore? }
 */
const loadNotesListPayload = async (sortOption, filter = 'all', categoryId = null, tag = null) => {
  const policy = resolveListSortPolicy(sortOption);
  const filterOptions = {
    ...listFilterToQueryOptions(filter),
    ...(categoryId ? { category_id: categoryId } : {}),
    ...(tag ? { tags: [tag] } : {}),
  };
  const loadFallbackNotes = async () => {
    const response = await notesApi.getAllNotes();
    if (!response || !Array.isArray(response.data)) {
      return response;
    }
    // getAllNotes 只按 is_deleted 过滤，会把归档笔记一并带回；
    // 所有视图（含「全部」）都必须再按当前视图裁剪，否则归档会漏进首页。
    // NA-ORG-06：分类筛选同样要在回退路径上生效；NA-HOME-11：标签筛选同理。
    return {
      ...response,
      data: filterNotesByTag(
        filterNotesByCategory(filterNotesForView(response.data, filter), categoryId),
        tag,
      ),
    };
  };

  // —— 可下推排序：Realm 侧排序 + 只取第一页 ——
  if (policy.paginated) {
    try {
      const page = await getNoteSummariesFromOfflineStorage({
        skip: 0,
        limit: LIST_PAGE_SIZE,
        sort: policy.sort,
        ...filterOptions,
      });
      const data = Array.isArray(page) ? page : [];
      const untaggedCount = data.filter(isUntaggedSummary).length;

      if (untaggedCount > 0) {
        // 未打标保护：本次回退全量渲染（不回归），并触发一次后台自愈回填
        console.log(
          `HomeScreen: 首页 ${untaggedCount}/${data.length} 条缺少预览元数据（未打标），` +
          '回退到 getAllNotes() 并触发后台自愈回填',
        );
        return withPreviewSelfHealFlag(loadFallbackNotes(), untaggedCount);
      }

      console.log(`HomeScreen: 使用轻量 summary 首页（${policy.reason}），条数:`, data.length);
      return {
        success: true,
        data,
        isOffline: true,
        source: 'summary-page',
        paginated: true,
        hasMore: computeHasMore(data.length, LIST_PAGE_SIZE),
      };
    } catch (pageError) {
      console.warn('HomeScreen: 加载 summary 首页失败，回退到 getAllNotes():', pageError);
      return loadFallbackNotes();
    }
  }

  // —— 不可下推排序：保持既有一次性全量（顺序由 JS 侧 sortNotes 决定）——
  try {
    console.log(`HomeScreen: 当前排序无法下推 Realm（${policy.reason}），一次性加载全量 summary`);
    const collected = [];
    let skip = 0;

    for (;;) {
      const page = await notesApi.getAllNotesSummaries({ skip, limit: LIST_SUMMARY_LIMIT, ...filterOptions });
      if (!page || page.success !== true || !Array.isArray(page.data)) {
        throw new Error('summary 列表返回结构非法');
      }
      if (page.data.length === 0) {
        break;
      }

      collected.push(...page.data);

      if (page.data.length < LIST_SUMMARY_LIMIT) {
        break;
      }
      if (collected.length >= MAX_LIST_SUMMARIES) {
        console.warn('HomeScreen: summary 列表达到安全上限，停止继续分页:', MAX_LIST_SUMMARIES);
        break;
      }
      skip += page.data.length;
    }

    if (collected.length === 0) {
      console.log('HomeScreen: 轻量 summary 列表为空，回退到 getAllNotes()');
      return loadFallbackNotes();
    }

    // 未打标保护（重要）：存量笔记（写入侧打标上线前创建）以及 notesApi.importNote
    // 导入的笔记，metadata 里没有 previewText/contentLength，summary 无法在「不读正文」
    // 的前提下渲染摘要；若直接使用 summary，首页摘要会整体消失（相对今天的行为是回归）。
    // 这里显式回退到 getAllNotes() 并记录日志（不是静默降级），保持与今天一致的渲染；
    // 存量数据补齐 previewText 后会自动切回轻量路径。
    // 注意用 console.log 而不是 console.warn：这是「首次启动尚未回填」的预期状态，
    // 会自愈，不应在 debug 构建里弹出 LogBox 警告遮罩（真机复验时曾遮挡页面）。
    const untaggedCount = collected.filter(isUntaggedSummary).length;
    if (untaggedCount > 0) {
      console.log(
        `HomeScreen: ${untaggedCount}/${collected.length} 条笔记缺少预览元数据（未打标），` +
        '回退到 getAllNotes() 并触发后台自愈回填',
      );
      // 本次仍回退全量渲染（不回归），同时给结果打上自愈标记，
      // 由 loadNotes 触发一次后台幂等回填；成功（updated > 0）后自动重载切回轻量路径。
      return withPreviewSelfHealFlag(loadFallbackNotes(), untaggedCount);
    }

    console.log('HomeScreen: 使用轻量 summary 列表，条数:', collected.length);
    return { success: true, data: collected, isOffline: true, source: 'summary' };
  } catch (summaryError) {
    console.warn('HomeScreen: 加载轻量 summary 失败，回退到 getAllNotes():', summaryError);
  }

  return loadFallbackNotes();
};

const HomeScreen = ({ navigation, route }) => {
  const themeContext = useTheme();
  const colors = themeContext?.colors || FALLBACK_COLORS;
  // Create styles after we have a safe colors object
  const styles = useMemo(() => getStyles(colors), [colors]);

  const dispatch = useDispatch();
  // 使用selectAllNotes选择器获取所有笔记
  const allNotes = useSelector(selectAllNotes);

  // 记录Redux状态
  const notesState = useSelector(state => state.notes);
  const [notes, setNotes] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  // 首屏/刷新加载失败态（NA-HOME-03）：失败不再与「空列表」合并。
  // 已有数据时保留列表并显示可重试横幅；首次加载失败时显示整页错误态。
  const [loadError, setLoadError] = useState(null);
  // 列表分页状态（仅 Realm 可下推排序生效；不可下推排序一次性全量，hasMore 恒为 false）
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(null);
  // NA-HOME-04：下拉刷新状态（焦点刷新不显示下拉指示器，避免切换 Tab 时闪一下）
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshInFlightRef = useRef(false);
  // NA-DATA-12：批量导入期间不允许再次拉起选择器，避免重复创建。
  const importMarkdownBusyRef = useRef(false);
  // 最近一次 loadNotes 完成时间：抑制「初始化加载刚结束，首个 focus 事件又触发一次」的重复加载
  const lastLoadFinishedAtRef = useRef(0);
  // 自愈控制器需要重载列表时，通过 ref 复用最新的 loadNotes（避免闭包/依赖漂移）
  const loadNotesRef = useRef(null);
  // 分页游标：当前排序下已从 Realm 取回的条数（= 下一页的 skip）。
  // 不用 allNotes.length，避免新建/删除笔记后偏移错位导致漏项。
  const listCursorRef = useRef(0);
  // 是否已滚动过（外层 ScrollView）：FlatList 的 onEndReached 在挂载时会立即触发，
  // 用它兜底，避免未滚动就自动连续加载全部页
  const listScrolledRef = useRef(false);
  const nearBottomRef = useRef(false);
  // 首屏就绪埋点（WS-R）：数据就绪 + 完成一次渲染调度后只打印一次
  const firstScreenReadyLoggedRef = useRef(false);
  const [firstScreenReadyPayload, setFirstScreenReadyPayload] = useState(null);

  // 获取屏幕方向信息
  const { orientation, isLandscape, screenWidth, screenHeight } = useOrientation();
  // NA-HOME-21：列数随窗口宽度变化（2–6 列），不再固定竖 3/横 4。
  const columnCount = useMemo(
    () => resolveGridColumns(screenWidth),
    [screenWidth],
  );
  const gridItemWidth = useMemo(
    () => resolveGridItemWidth(screenWidth, columnCount),
    [screenWidth, columnCount],
  );

  const validNotes = useMemo(
    () => (notes || []).filter(note => note && (note._id || note.id)),
    [notes]
  );

  // 列数由窗口宽度决定：不足用占位项补齐，保持一行列数视觉稳定
  const gridNotes = useMemo(() => {
    const remainder = validNotes.length % columnCount;
    if (remainder === 0) {
      return validNotes;
    }
    const placeholders = Array.from({ length: columnCount - remainder }, (_, index) => ({
      __placeholder: true,
      id: `placeholder_${columnCount}_${validNotes.length}_${index}`,
    }));
    return [...validNotes, ...placeholders];
  }, [validNotes, columnCount]);

  // NA-EXT-08：笔记卡片评论数。列表变化后批量拉取一次；计数为非关键信息，
  // 离线或接口失败时保持不显示，不打断列表。
  const [commentCounts, setCommentCounts] = useState({});
  useEffect(() => {
    if (
      !networkService ||
      typeof networkService.isOnline !== 'function' ||
      !networkService.isOnline()
    ) {
      return undefined;
    }
    const ids = validNotes
      .filter(note => note.is_synced !== false)
      .map(note => note._id || note.id)
      .filter(Boolean)
      .map(id => String(id));
    if (ids.length === 0) {
      setCommentCounts({});
      return undefined;
    }
    let cancelled = false;
    noteCommentApi
      .getCommentCounts(ids)
      .then(countsByServerId => {
        if (cancelled) {
          return;
        }
        const next = {};
        ids.forEach(id => {
          const value = countsByServerId[resolveCommentNoteId(id)];
          if (Number.isFinite(value) && value > 0) {
            next[id] = value;
          }
        });
        setCommentCounts(next);
      })
      .catch(() => {
        // 评论数非关键信息：接口失败时不展示，也不弹错误。
      });
    return () => {
      cancelled = true;
    };
  }, [validNotes]);
  const [showCreateOptions, setShowCreateOptions] = useState(false);
  const [showCardTypeModal, setShowCardTypeModal] = useState(false);
  const [showCanvasStyleModal, setShowCanvasStyleModal] = useState(false);
  const [showNoteStyleModal, setShowNoteStyleModal] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [sortOption, setSortOption] = useState('updated_desc');
  // 首页视图：全部 / 收藏 / 归档。归档为本地状态，后端未提供 is_archived 字段。
  const [listFilter, setListFilter] = useState('all');
  // 分类筛选（NA-ORG-06）：由分类页通过 navigate('HomeStack', {screen:'Home', params}) 传入。
  // 只存 id + 展示名；数据过滤走 Realm summary 查询与本地列表双重裁剪。
  const [categoryFilter, setCategoryFilter] = useState(() => (
    route?.params?.categoryId ? String(route.params.categoryId) : null
  ));
  const [categoryFilterName, setCategoryFilterName] = useState(
    () => route?.params?.categoryName || '',
  );
  // 标签筛选（NA-HOME-11）：与视图、分类组合生效；null 表示不按标签过滤。
  const [tagFilter, setTagFilter] = useState(null);
  const [tagFilterModalVisible, setTagFilterModalVisible] = useState(false);
  // 智能视图（NA-ORG-12）：本周新建/未分类/待整理，与视图、分类、标签组合生效。
  const [smartView, setSmartView] = useState(null);
  const [smartViewModalVisible, setSmartViewModalVisible] = useState(false);
  // 与 sortOption 同步的 ref：避免把 sortOption 加进 loadNotes 依赖而让初始化 effect 反复重跑。
  // 注意：这两个 ref 必须声明在 sortOption 之后（WS-R 修正了原先「先用后声明」的 TDZ 顺序，
  // 原顺序会让组件首次渲染直接抛 ReferenceError）。
  const sortOptionRef = useRef(sortOption);
  const listFilterRef = useRef(listFilter);
  const categoryFilterRef = useRef(categoryFilter);
  const tagFilterRef = useRef(tagFilter);
  // 当前列表数据对应的排序 key（避免「仅 ref 同步」触发重复加载）
  const loadedSortKeyRef = useRef(sortOption);
  const loadedFilterRef = useRef(listFilter);
  const loadedCategoryRef = useRef(categoryFilter);
  const loadedTagRef = useRef(tagFilter);
  // 长按卡片的操作面板目标；null 表示关闭
  const [actionNote, setActionNote] = useState(null);
  // NA-ORG-12：手动排序顺序（本机 StorageItem，数组元素为笔记 id）。
  const [manualOrder, setManualOrder] = useState([]);
  const [organizeNote, setOrganizeNote] = useState(null);
  // 多选批量操作：管理模式下点击卡片只切换选择，不打开笔记。
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  // 跨页全选（NA-HOME-13）：true 时选择集合来自整个当前视图，不能被当前已加载页裁剪。
  const [fullViewSelection, setFullViewSelection] = useState(false);
  const [selectAllBusy, setSelectAllBusy] = useState(false);
  const selectionAnchorRef = useRef(null);
  const [batchBusy, setBatchBusy] = useState(false);
  // NA-DATA-08：批量导出独立忙碌态，避免与收藏/归档/删除互相阻塞。
  const [batchExporting, setBatchExporting] = useState(false);
  const [batchTagModalVisible, setBatchTagModalVisible] = useState(false);
  const [batchCategoryModalVisible, setBatchCategoryModalVisible] = useState(false);
  const [renameDialogVisible, setRenameDialogVisible] = useState(false);
  const [noteToRename, setNoteToRename] = useState(null);
  const [fileHistoryCache, setFileHistoryCache] = useState([]);
  const [forceUpdate, setForceUpdate] = useState(0);

  // PPT处理进度状态
  const [showProcessingProgress, setShowProcessingProgress] = useState(false);
  const [processingProgress, setProcessingProgress] = useState(0);
  const [processingMessage, setProcessingMessage] = useState('');
  const [processingStage, setProcessingStage] = useState('preparing');
  const [isNavigatingQuickEntry, setIsNavigatingQuickEntry] = useState(false);
  const homeState = resolveHomeListState({
    isLoading,
    loadError,
    noteCount: validNotes.length,
  });
  // NA-UX-11：首屏无数据加载用列表骨架；有数据时的刷新/导入不遮挡列表。
  const showListSkeleton = shouldShowHomeListSkeleton({
    isLoading,
    loadError,
    noteCount: validNotes.length,
  });
  // NA-ORG-12：手动排序面板的边界状态。actionNote 必须在当前已排序列表中，
  // 上移/下移只对可见相邻项生效（置顶区由 applyPinnedFirst 保持最前）。
  const manualSortActive = sortOption === 'manual';
  const actionNoteKey = getNoteKey(actionNote);
  const actionNoteIndex =
    manualSortActive && actionNoteKey
      ? notes.findIndex(item => getNoteKey(item) === actionNoteKey)
      : -1;
  const canMoveActionNoteUp =
    actionNoteIndex > 0 &&
    (notes[actionNoteIndex - 1].is_pinned === true) ===
      (actionNote?.is_pinned === true);
  const canMoveActionNoteDown =
    actionNoteIndex >= 0 &&
    actionNoteIndex < notes.length - 1 &&
    (notes[actionNoteIndex + 1].is_pinned === true) ===
      (actionNote?.is_pinned === true);
  const guardQuickNavigate = useCallback((target, params) => {
    if (isNavigatingQuickEntry) {
      return;
    }
    setIsNavigatingQuickEntry(true);
    navigation.navigate(target, params);
    setTimeout(() => {
      setIsNavigatingQuickEntry(false);
    }, 300);
  }, [isNavigatingQuickEntry, navigation]);

  // 排序笔记
  const sortNotes = useCallback((notesToSort, option) => {
    if (!notesToSort || notesToSort.length === 0) {return [];}

    const sorted = [...notesToSort];

    // 统一日期字段处理函数
    const getDate = (item, field) => {
      return new Date(
        item[field] ||
        item[field + 'At'] ||
        item[field.replace('At', '')] ||
        item.created_at ||
        item.createdAt ||
        item.updated_at ||
        item.updated_at ||
        0
      );
    };

    // 统一标题处理函数
    const getTitle = (item) => {
      return (item.title || item.name || item.fileName || '').toLowerCase();
    };

    // 统一类型处理函数
    const getType = (item) => {
      return item.type || item.file_type || item.noteType || item.fileType || 'unknown';
    };

    // 获取最近访问时间函数
    const getLastAccessTime = (item) => {
      // 直接从fileHistoryService获取最新历史记录，避免缓存延迟问题
      const history = fileHistoryService.getHistory();

      console.log('HomeScreen: 查找访问记录，项目:', {
        _id: item._id,
        id: item.id,
        title: item.title,
        name: item.name,
        file_uri: item.file_uri,
        uri: item.uri,
        fileName: item.fileName,
      });

      console.log('HomeScreen: 当前历史记录前3条:', history.slice(0, 3).map(h => ({
        id: h.id,
        noteId: h.noteId,
        title: h.title,
        lastOpened: h.lastOpened,
      })));

      // 查找匹配的历史记录
      const historyItem = history.find(hist => {
        // 优先匹配noteId（对于笔记类型）
        if (item._id && hist.id === item._id) {
          console.log('HomeScreen: 通过item._id匹配:', item._id);
          return true;
        }
        if (item.id && hist.id === item.id) {
          console.log('HomeScreen: 通过item.id匹配:', item.id);
          return true;
        }
        if (item._id && hist.noteId === item._id) {
          console.log('HomeScreen: 通过hist.noteId匹配:', item._id);
          return true;
        }
        if (item.id && hist.noteId === item.id) {
          console.log('HomeScreen: 通过hist.noteId匹配:', item.id);
          return true;
        }

        // 匹配URI（对于文件类型）
        if (item.file_uri && hist.uri === item.file_uri) {
          console.log('HomeScreen: 通过file_uri匹配:', item.file_uri);
          return true;
        }
        if (item.file_uri && hist.file_uri === item.file_uri) {
          console.log('HomeScreen: 通过hist.file_uri匹配:', item.file_uri);
          return true;
        }
        if (item.uri && hist.uri === item.uri) {
          console.log('HomeScreen: 通过uri匹配:', item.uri);
          return true;
        }
        if (item.uri && hist.file_uri === item.uri) {
          console.log('HomeScreen: 通过hist.file_uri匹配:', item.uri);
          return true;
        }

        // 匹配标题（作为备用）
        if (item.title && hist.title === item.title) {
          console.log('HomeScreen: 通过标题匹配:', item.title);
          return true;
        }
        if (item.name && hist.title === item.name) {
          console.log('HomeScreen: 通过name匹配:', item.name);
          return true;
        }

        // 匹配文件名（作为备用）
        if (item.fileName && hist.fileName === item.fileName) {
          console.log('HomeScreen: 通过文件名匹配:', item.fileName);
          return true;
        }
        if (item.title && hist.fileName === item.title) {
          console.log('HomeScreen: 通过标题匹配文件名:', item.title);
          return true;
        }

        return false;
      });

      if (historyItem) {
        console.log('HomeScreen: 找到访问记录:', item.title || item.name, '访问时间:', historyItem.lastOpened);
        return new Date(historyItem.lastOpened);
      } else {
        console.log('HomeScreen: 未找到访问记录:', item.title || item.name);
        return new Date(0);
      }
    };

    switch (option) {
      case 'created_desc':
        return sorted.sort((a, b) => {
          const dateA = getDate(a, 'createdAt');
          const dateB = getDate(b, 'createdAt');
          return dateB - dateA;
        });

      case 'created_asc':
        return sorted.sort((a, b) => {
          const dateA = getDate(a, 'createdAt');
          const dateB = getDate(b, 'createdAt');
          return dateA - dateB;
        });

      case 'updated_desc':
        return sorted.sort((a, b) => {
          // 获取更新时间
          const updateTimeA = getDate(a, 'updated_at');
          const updateTimeB = getDate(b, 'updated_at');

          // 获取最近访问时间
          const accessTimeA = getLastAccessTime(a);
          const accessTimeB = getLastAccessTime(b);

          // 取两个时间中的较新者进行比较
          const latestTimeA = Math.max(updateTimeA.getTime(), accessTimeA.getTime());
          const latestTimeB = Math.max(updateTimeB.getTime(), accessTimeB.getTime());

          return latestTimeB - latestTimeA; // 降序排列，最新的在前面
        });

      case 'updated_asc':
        return sorted.sort((a, b) => {
          // 获取更新时间
          const updateTimeA = getDate(a, 'updated_at');
          const updateTimeB = getDate(b, 'updated_at');

          // 获取最近访问时间
          const accessTimeA = getLastAccessTime(a);
          const accessTimeB = getLastAccessTime(b);

          // 取两个时间中的较新者进行比较
          const latestTimeA = Math.max(updateTimeA.getTime(), accessTimeA.getTime());
          const latestTimeB = Math.max(updateTimeB.getTime(), accessTimeB.getTime());

          return latestTimeA - latestTimeB; // 升序排列，最早的在前面
        });

      case 'title_asc':
        return sorted.sort((a, b) => {
          const titleA = getTitle(a);
          const titleB = getTitle(b);
          return titleA.localeCompare(titleB, 'zh-CN', { numeric: true });
        });

      case 'title_desc':
        return sorted.sort((a, b) => {
          const titleA = getTitle(a);
          const titleB = getTitle(b);
          return titleB.localeCompare(titleA, 'zh-CN', { numeric: true });
        });

      case 'type':
        return sorted.sort((a, b) => {
          const typeA = getType(a);
          const typeB = getType(b);

          // 首先按类型排序
          if (typeA !== typeB) {
            // 定义类型优先级
            const typePriority = {
              'note': 1,
              'card': 2,
              'canvas': 3,
              'pdf': 4,
              'doc': 5,
              'ppt': 6,
              'image': 7,
              'audio': 8,
              'video': 9,
              'unknown': 10,
            };

            const priorityA = typePriority[typeA] || 10;
            const priorityB = typePriority[typeB] || 10;

            if (priorityA !== priorityB) {
              return priorityA - priorityB;
            }

            return typeA.localeCompare(typeB);
          }

          // 同类型按最近更新和访问时间排序
          const updateTimeA = getDate(a, 'updated_at');
          const updateTimeB = getDate(b, 'updated_at');

          const accessTimeA = getLastAccessTime(a);
          const accessTimeB = getLastAccessTime(b);

          const latestTimeA = Math.max(updateTimeA.getTime(), accessTimeA.getTime());
          const latestTimeB = Math.max(updateTimeB.getTime(), accessTimeB.getTime());

          return latestTimeB - latestTimeA;
        });

      case 'size_desc':
        return sorted.sort((a, b) => {
          // 不再回退到 content.length：summary 形态没有正文，读它等于把大字段拉回列表
          const sizeA = a.size || a.fileSize || a.file_size || 0;
          const sizeB = b.size || b.fileSize || b.file_size || 0;
          return sizeB - sizeA;
        });

      case 'size_asc':
        return sorted.sort((a, b) => {
          const sizeA = a.size || a.fileSize || a.file_size || 0;
          const sizeB = b.size || b.fileSize || b.file_size || 0;
          return sizeA - sizeB;
        });

      case 'manual':
        // 未进入手动顺序的新笔记跟随默认「最近更新」顺序，避免切到手动排序时
        // 列表从当前视觉顺序跳到 Realm 原始顺序。
        return sortNotesByManualOrder(
          sortNotes(sorted, 'updated_desc'),
          manualOrder,
        );

      default:
        // 默认按最近更新和访问时间排序
        return sorted.sort((a, b) => {
          // 获取更新时间
          const updateTimeA = getDate(a, 'updated_at');
          const updateTimeB = getDate(b, 'updated_at');

          // 获取最近访问时间
          const accessTimeA = getLastAccessTime(a);
          const accessTimeB = getLastAccessTime(b);

          // 取两个时间中的较新者进行比较
          const latestTimeA = Math.max(updateTimeA.getTime(), accessTimeA.getTime());
          const latestTimeB = Math.max(updateTimeB.getTime(), accessTimeB.getTime());

          return latestTimeB - latestTimeA; // 降序排列，最新的在前面
        });
    }
  }, [manualOrder]);

  // NA-ORG-12：手动排序下上移/下移。只在当前可见子集内交换，跨过被筛掉的笔记；
  // 顺序写入本机 StorageItem，保存失败只提示不回滚（下次移动会覆盖重试）。
  const handleMoveNote = useCallback(
    async (note, direction) => {
      const sourceId = getNoteKey(note);
      const visibleIds = (notes || []).map(getNoteKey).filter(Boolean);
      if (!sourceId || visibleIds.length === 0) {
        return;
      }
      const baseOrder = mergeManualOrder(manualOrder, visibleIds);
      const nextOrder = moveManualOrderItem(
        baseOrder,
        sourceId,
        direction,
        visibleIds,
      );
      if (nextOrder === baseOrder) {
        return;
      }
      setManualOrder(nextOrder);
      try {
        await saveManualOrder(nextOrder);
      } catch (error) {
        console.warn('保存手动排序失败:', error?.message || error);
        showToast.error('手动顺序未保存，请重试');
      }
    },
    [manualOrder, notes],
  );

  // 处理排序变化
  const handleSortChange = useCallback(async (newSortOption) => {
    setSortOption(newSortOption);

    // 保存到AsyncStorage
    try {
      await AsyncStorage.setItem('home_sort_preference', newSortOption);
      console.log('排序偏好已保存:', newSortOption);
    } catch (error) {
      console.warn('保存排序偏好失败:', error);
    }
  }, []);

  // 创建无限画布
  const createCanvas = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCreateOptions(false);
    setShowCanvasStyleModal(true);
  };

  // 处理画布样式选择
  const handleCanvasStyleSelect = (style, name) => {
    const canvasTitle = name || `无限画布 ${new Date().toLocaleString()}`;
    // 使用字符串生成有效的画布ID
    const canvasId = realmService.createObjectId();

    console.log('HomeScreen: 创建无限画布，ID:', canvasId, '样式:', style, '标题:', canvasTitle);

    navigation.navigate('InfiniteCanvas', {
      title: canvasTitle,
      noteId: canvasId, // 直接传递字符串ID
      canvasStyle: style,
      createNew: true, // 明确标记为新建
    });
  };

  // 新建空白文本笔记（NA-HOME-02）：走 notesApi 统一写路径，打开 NoteEditor。
  // 旧「新建笔记」只打开分页手写纸张样式，文本/Markdown 笔记没有创建入口。
  const createTextNote = useCallback(async () => {
    if (isNavigatingQuickEntry) {
      return;
    }
    setShowCreateOptions(false);
    setIsNavigatingQuickEntry(true);
    try {
      const created = await createBlankTextNote();
      if (created.note) {
        dispatch(addNote(created.note));
      }
      navigation.navigate('NoteEditor', {
        noteId: created.id,
        title: created.title,
      });
    } catch (error) {
      console.error('创建文本笔记失败:', error);
      showToast.error(error.message || '创建文本笔记失败，请重试');
    } finally {
      setIsNavigatingQuickEntry(false);
    }
  }, [dispatch, isNavigatingQuickEntry, navigation]);

  // 创建新建笔记
  const createNote = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCreateOptions(false);
    setShowNoteStyleModal(true);
  };

  // 显示卡片类型选择
  const createCardNote = () => {
    if (isNavigatingQuickEntry) {return;}
    console.log('HomeScreen: 创建卡片笔记，显示类型选择器');
    console.log('HomeScreen: 当前showCardTypeModal状态:', showCardTypeModal);
    setShowCreateOptions(false);
    setShowCardTypeModal(true);
    console.log('HomeScreen: 设置showCardTypeModal为true');
  };

  const openTemplatePicker = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowTemplatePicker(true);
  };

  const closeCreateOptions = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCreateOptions(false);
  };

  const openCreateOptions = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCreateOptions(true);
  };

  const closeCardTypeModal = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCardTypeModal(false);
  };

  const closeTemplatePicker = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowTemplatePicker(false);
  };

  const closeCanvasStyleModal = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowCanvasStyleModal(false);
  };

  const closeNoteStyleModal = () => {
    if (isNavigatingQuickEntry) {return;}
    setShowNoteStyleModal(false);
  };

  // 处理模板选择：统一走 notesApi.createNote，模板笔记也有 owner、离线队列和上行；
  // 模板内容是 Markdown，因此打开支持标题/自动保存的 NoteEditor，而不是 CardNote。
  const handleSelectTemplate = async (template) => {
    if (isNavigatingQuickEntry || !template) {return;}
    setShowTemplatePicker(false);

    try {
      const created = await createNoteFromTemplate(template);
      // notesApi 不经过 Redux，创建后先加入列表，返回首页时立刻可见。
      if (created.note) {
        dispatch(addNote(created.note));
      }
      navigation.navigate('NoteEditor', {
        noteId: created.id,
        title: created.title,
      });
    } catch (error) {
      console.error('创建模板笔记失败:', error);
      showToast.error(error.message || '模板笔记创建失败，请重试');
    }
  };

  // 处理卡片类型选择
  const handleCardTypeSelect = async (cardType, cardName) => {
    try {
      console.log('HomeScreen: 处理卡片类型选择:', cardType, '卡片名称:', cardName);

      // 使用用户输入的卡片名称，如果没有则使用默认名称
      const cardTitle = cardName && cardName.trim() ? cardName.trim() : `卡片笔记 ${new Date().toLocaleString()}`;
      const cardId = realmService.createObjectId();

      console.log('HomeScreen: 准备导航到CardNote，参数:', {
        noteId: cardId,
        title: cardTitle,
        createNew: true,
      });

      navigation.navigate('CardNote', {
        noteId: cardId,
        title: cardTitle,
        createNew: true, // 明确标记为新建
      });

      setShowCardTypeModal(false);
      console.log('HomeScreen: 导航完成，关闭卡片类型选择器');
    } catch (error) {
      console.error('HomeScreen: 处理卡片类型选择失败:', error);
      Alert.alert('错误', '创建卡片笔记失败，请重试');
    }
  };

  // 处理笔记样式选择
  const handleNoteStyleSelect = (style, name) => {
    const noteId = realmService.createObjectId();

    navigation.navigate('FluidPagedNote', {
      title: name,
      noteId: noteId,
      noteStyle: style,
      createNew: true, // 明确标记为新建
    });
  };

  // 根据卡片类型生成初始内容
  const getInitialContentForCardType = (cardType) => {
    const templates = {
      blank: '',
      meeting: `会议主题：
时间：${new Date().toLocaleDateString()}
参与人员：

会议要点：
•

决议事项：
•

后续行动：
• `,
      todo: `待办事项清单

□
□
□

已完成：
☑ `,
      diary: `${new Date().toLocaleDateString()} 日记

今天的心情：😊

今日要事：
•

感想与收获：
`,
      idea: `💡 创意想法

灵感来源：

核心想法：

实现方案：
•

备注：`,
      reading: `📚 读书笔记

书名：
作者：
阅读日期：${new Date().toLocaleDateString()}

主要内容：

精彩摘录：
"

个人感悟：`,
      project: `📋 项目规划

项目名称：
开始时间：${new Date().toLocaleDateString()}
预计完成：

项目目标：
•

主要任务：
□
□
□

风险评估：`,
      learning: `📖 学习笔记

学习主题：
学习时间：${new Date().toLocaleDateString()}

重点内容：
•

知识要点：

练习题目：

总结：`,
      review: `🔄 周期回顾
📅 回顾期间：${new Date().toLocaleDateString()}

✅ 完成的事情：
•
•
•

❌ 未完成的事情：
•
•

💡 经验教训：

🎯 下期目标：
•
•

📊 整体评价：/10`,
      research: `🔍 研究调研
📋 研究主题：
📅 研究日期：${new Date().toLocaleDateString()}
🎯 研究目的：

📚 资料来源：
•
•
•

🔑 关键发现：
•
•
•

📊 数据分析：

💭 结论总结：

📝 后续行动：
•
• `,
      travel: `✈️ 旅行记录
📍 目的地：
📅 旅行日期：${new Date().toLocaleDateString()}
👥 同行人员：

🗺️ 行程安排：
Day 1:
Day 2:
Day 3:

💰 费用预算：
交通：
住宿：
餐饮：
门票：
其他：

📸 精彩瞬间：
•
•
•

💡 旅行心得：

⭐ 推荐指数：/10`,
      health: `💊 健康管理
📅 记录日期：${new Date().toLocaleDateString()}

🏃‍♂️ 运动记录：
运动类型：
运动时长：
消耗卡路里：

🍎 饮食记录：
早餐：
午餐：
晚餐：
加餐：

💤 睡眠记录：
入睡时间：
起床时间：
睡眠质量：/10

🩺 健康指标：
体重：
血压：
心率：

💊 用药记录：
•
•

📝 健康笔记：`,
      finance: `💰 财务管理
📅 记录日期：${new Date().toLocaleDateString()}

💸 支出记录：
类别 | 金额 | 备注
餐饮 | ¥ |
交通 | ¥ |
购物 | ¥ |
娱乐 | ¥ |
其他 | ¥ |

💵 收入记录：
来源 | 金额 | 备注
工资 | ¥ |
兼职 | ¥ |
投资 | ¥ |
其他 | ¥ |

📊 月度预算：
总预算：¥
已支出：¥
剩余：¥

🎯 理财目标：
•
•
•

📈 投资记录：
股票：
基金：
其他：`,
      cooking: `👨‍🍳 美食烹饪
🍽️ 菜品名称：
📅 制作日期：${new Date().toLocaleDateString()}
👥 份量：人份
⏱️ 制作时间：分钟

🛒 食材清单：
•
•
•
•
•

👩‍🍳 制作步骤：
1.
2.
3.
4.
5.

💡 烹饪技巧：
•
•

🌶️ 口味调整：
咸淡：
辣度：
甜度：

📸 成品照片：
[添加照片]

⭐ 满意度：/10
📝 改进建议：`,
      workout: `💪 运动健身
📅 训练日期：${new Date().toLocaleDateString()}
🏋️‍♂️ 训练类型：
⏱️ 训练时长：分钟

🔥 热身运动：
•
•

💪 主要训练：
动作 | 组数 | 次数/重量 | 休息时间
 |  |  |
 |  |  |
 |  |  |
 |  |  |

🧘‍♂️ 拉伸放松：
•
•

💧 补水记录：ml
🍎 训练前后饮食：
训练前：
训练后：

📊 身体状态：
精力：/10
肌肉酸痛：/10
整体感受：

🎯 下次目标：
•
• `,
      music: `🎵 音乐笔记
📅 记录日期：${new Date().toLocaleDateString()}

🎼 曲目信息：
曲名：
作者/演奏者：
风格：
调性：
节拍：

🎹 学习内容：
•
•
•

🎯 练习重点：
•
•

⏱️ 练习时长：分钟

📝 技巧要点：
•
•
•

🎧 听后感：

📊 掌握程度：/10

🎯 下次练习计划：
•
• `,
      shopping: `🛒 购物清单
📅 购物日期：${new Date().toLocaleDateString()}
🏪 购物地点：

🛍️ 必需品：
□
□
□
□

🎁 想要的：
□
□
□

💰 预算控制：
总预算：¥
已花费：¥
剩余：¥

🏷️ 优惠信息：
•
•
•

📊 价格比较：
商品 | 店铺A | 店铺B | 店铺C | 最优选择
 | ¥ | ¥ | ¥ |
 | ¥ | ¥ | ¥ |

✅ 已购买：
☑
☑

📝 购物心得：`,
      habit: `📈 习惯养成
📅 开始日期：${new Date().toLocaleDateString()}

🎯 目标习惯：
习惯名称：
期望频率：
目标时长：

📊 追踪记录：
Week 1: □□□□□□□
Week 2: □□□□□□□
Week 3: □□□□□□□
Week 4: □□□□□□□

💪 完成情况：
本周完成：/7天
本月完成：/30天
完成率：%

🏆 里程碑：
□ 连续7天
□ 连续14天
□ 连续21天
□ 连续30天

💡 心得体会：
•
•
•

🚧 遇到的困难：
•
•

✨ 改进方法：
•
•

🎉 奖励机制：
7天奖励：
21天奖励：
30天奖励：`,
    };

    return templates[cardType.id] || '';
  };

  // 创建空笔记列表的函数
  const createTestNotes = () => {
    console.log('创建空笔记列表');
    setIsLoading(true);

    // 使用空数组设置笔记
    dispatch(setNotesAction([]));
    setIsLoading(false);
  };

  // 智能预加载 - 完全异步，不阻塞UI
  const startIntelligentPreload = useCallback((notesList) => {
    // 使用setTimeout确保预加载不阻塞UI渲染
    setTimeout(() => {
      try {
        // 过滤出文档类型的笔记
        const documentNotes = notesList.filter(note => {
          const fileType = note.file_type || '';
          return ['pdf', 'docx', 'doc', 'pptx', 'ppt'].includes(fileType.toLowerCase());
        });

        // 按更新时间排序，获取最近访问的文档
        const recentDocuments = documentNotes
          .sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0))
          .slice(0, 3) // 减少预加载数量，避免阻塞
          .map(note => ({
            uri: note.uri || note.file_uri || note.file_path,
            type: note.file_type?.toLowerCase(),
            title: note.title,
          }))
          .filter(doc => doc.uri && doc.type);

        if (recentDocuments.length > 0) {
          console.log('HomeScreen: 启动智能预加载，文档数量:', recentDocuments.length);
          // 异步执行预加载，不等待结果
          const preloadService = require('../../services/document/preloadService').default;
          preloadService.intelligentPreload(recentDocuments);
        }
      } catch (error) {
        console.error('HomeScreen: 智能预加载失败:', error);
      }
    }, 1000); // 延迟1秒执行，确保UI完全渲染
  }, []);

  const loadNotes = useCallback(async () => {
    const loadMeasurement = startMeasurement('home.list.load');
    try {
      // 注意：setIsLoading(true) 已经在调用此方法的地方设置
      console.log('开始加载笔记...');
      setLoadError(null);

      // 设置超时，确保不会一直等待API响应
      let loadTimeoutId = null;
      const timeoutPromise = new Promise((resolve) => {
        loadTimeoutId = setTimeout(() => {
          console.log('加载笔记超时，尝试从备份恢复');
          resolve({ success: false, timeout: true });
        }, 10000); // 10秒超时，增加超时时间
      });

      // 首先尝试从本地存储获取「轻量 summary」列表（里程碑 5.1：列表字段裁剪 + 正文延迟加载）。
      // summary 不含 content/pages/strokeData；任何异常或空结果都会自动回退到全量 getAllNotes()，
      // 因此最坏情况与改动前完全一致。
      let offlineResponse;
      try {
        offlineResponse = await Promise.race([
          loadNotesListPayload(
            sortOptionRef.current,
            listFilterRef.current,
            categoryFilterRef.current,
            tagFilterRef.current,
          ),
          timeoutPromise,
        ]);
      } finally {
        // 数据先到时取消超时定时器：否则每次加载都会留下一个 10s 计时器（测试中会
        // 在套件结束后继续打印，真机上也是无意义的常驻 timer）。
        if (loadTimeoutId) {
          clearTimeout(loadTimeoutId);
          loadTimeoutId = null;
        }
      }

      // 记录本次数据的排序 / 分页状态：timeout 与各类回退分支一律视为「已取全量、无更多」
      const paginatedPayload = Boolean(offlineResponse && offlineResponse.paginated === true);
      listCursorRef.current = paginatedPayload && Array.isArray(offlineResponse.data)
        ? offlineResponse.data.length
        : 0;
      setHasMore(Boolean(offlineResponse && offlineResponse.hasMore));
      setLoadMoreError(null);
      loadedSortKeyRef.current = sortOptionRef.current;
      loadedFilterRef.current = listFilterRef.current;
      loadedCategoryRef.current = categoryFilterRef.current;
      loadedTagRef.current = tagFilterRef.current;

      // 未打标自愈（里程碑 5.1 收尾）：检测到未打标 summary 时，本次保持全量渲染（不回归），
      // 同时触发一次后台幂等回填；updated > 0 时控制器会重载一次列表切回轻量路径。
      // 控制器自带 in-flight 去重 + 会话尝试上限，失败只记日志，不弹窗、不阻塞用户操作。
      if (offlineResponse && offlineResponse.needsPreviewSelfHeal) {
        console.log(
          `HomeScreen: 检测到 ${offlineResponse.untaggedCount || 0} 条未打标 summary，` +
          '本次回退全量渲染，并触发一次后台自愈回填',
        );
        previewSelfHealController.handleUntagged('home-list').catch((selfHealError) => {
          console.warn('HomeScreen: 未打标自愈调度异常，已忽略:', selfHealError);
        });
      }

      // 如果超时，尝试从AsyncStorage备份恢复
      if (offlineResponse.timeout) {
        console.log('API请求超时，尝试从AsyncStorage备份恢复');

        try {
          console.log('尝试从MongoDB获取备份笔记...');
          try {
            // 使用realmService直接获取备份笔记
            const { realmService } = require('../../services/database/realmService');
            const backupNotesObj = await realmService.findOne('settings', { key: 'BACKUP_NOTES' });
            const backupNotes = backupNotesObj && backupNotesObj.value ? JSON.parse(backupNotesObj.value) : null;

            if (backupNotes && Array.isArray(backupNotes) && backupNotes.length > 0) {
              console.log(`从MongoDB备份恢复了 ${backupNotes.length} 条笔记`);
              dispatch(setNotesAction(backupNotes));
            } else {
              console.log('MongoDB中没有备份笔记，返回空数组');
              dispatch(setNotesAction([]));
              setLoadError('加载超时，未能读取本地笔记，请重试');
            }
          } catch (mongoError) {
            console.log('从MongoDB获取备份笔记失败，但这是正常的，因为可能是新用户:', mongoError);
            // 超时且备份读取失败：这是失败态，不能当作「新用户空列表」静默处理。
            dispatch(setNotesAction([]));
            setLoadError('加载超时，未能读取本地笔记，请重试');
          }

          setIsLoading(false);
          return; // 提前返回，避免重复设置 isLoading
        } catch (backupError) {
          console.error('从AsyncStorage恢复备份失败:', backupError);
          dispatch(setNotesAction([]));
          setLoadError(
            describeError(backupError, { action: '加载笔记' }).message,
          );
          setIsLoading(false);
          return; // 提前返回，避免重复设置 isLoading
        }
      }

      console.log('获取笔记响应:', offlineResponse);

      // 首屏就绪埋点（WS-R）：只认轻量 summary 首页为 summary-page，
      // 其余（不可下推排序的一次性全量 / 最近导入 / 全量回退 / 空列表）统一记 fallback。
      const perfReadySource = toPerfReadySource(offlineResponse && offlineResponse.source);
      const perfReadyCount = Array.isArray(offlineResponse && offlineResponse.data)
        ? offlineResponse.data.length
        : 0;

      if (offlineResponse && offlineResponse.success && offlineResponse.data && offlineResponse.data.length > 0) {
        // 如果有笔记，使用这些笔记
        console.log('使用获取到的笔记数据:', offlineResponse.data.length, '条笔记');

        // 使用导出的action creator设置笔记
        dispatch(setNotesAction(offlineResponse.data));

        // 首屏就绪埋点（WS-R）：数据已 dispatch，渲染提交后由上面的 effect 打印一次
        setFirstScreenReadyPayload({ source: perfReadySource, count: perfReadyCount });

        // 调试：检查canvas类型的笔记
        const canvasNotes = offlineResponse.data.filter(note => note.type === 'canvas');
        console.log('HomeScreen: 加载的canvas类型笔记数量:', canvasNotes.length);
        canvasNotes.forEach(note => {
          console.log('HomeScreen: canvas笔记详情:', {
            id: note._id || note.id,
            title: note.title,
            type: note.type,
            canvasStyle: note.canvasStyle,
          });
        });

        // 启动智能预加载（只预加载小文件，跳过延迟加载的大文件）
        const safeNotesForPreload = offlineResponse.data.filter(note => !note._isDeferred);
        console.log(`HomeScreen: 预加载 ${safeNotesForPreload.length} 个小文件，跳过 ${offlineResponse.data.length - safeNotesForPreload.length} 个大文件`);
        startIntelligentPreload(safeNotesForPreload);
      } else {
        // 如果没有笔记，返回空数组
        console.log('没有笔记，返回空数组');
        dispatch(setNotesAction([]));
        // 首屏就绪埋点（WS-R）：空列表同样是「数据就绪」，count=0 记录一次
        setFirstScreenReadyPayload({ source: perfReadySource, count: 0 });
        setIsLoading(false);
        return; // 提前返回，避免重复设置 isLoading
      }

      console.log('笔记加载完成');
      // 注意：setIsLoading(false) 会在调用此方法的 finally 块中设置
    } catch (error) {
      console.error('加载笔记失败:', error);
      console.error('错误详情:', error);

      // 失败不丢已有数据：列表保持原样，由错误态/横幅提供重试入口。
      // 旧实现在这里 setNotes([])，把加载失败伪装成空列表。
      setLoadError(describeError(error, { action: '加载笔记' }).message);
      setIsLoading(false);
    } finally {
      // NA-HOME-04：记录完成时间（含提前 return 的各分支），供焦点刷新节流判断。
      lastLoadFinishedAtRef.current = Date.now();
      // NA-UX-17：首屏/刷新列表加载耗时；超预算只在开发环境告警，不阻断业务。
      finishMeasurement(loadMeasurement);
    }
    // 不在这里设置 setIsLoading(false)，因为调用方会在 finally 块中设置
  }, [dispatch, startIntelligentPreload]);

  // 始终保持 reloadNotesRef 指向最新的 loadNotes（自愈重载复用同一条加载路径）
  useEffect(() => {
    loadNotesRef.current = loadNotes;
  }, [loadNotes]);

  // NA-HOME-04：下拉刷新。复用 loadNotes 同一条路径；失败由既有错误横幅呈现。
  const handleRefresh = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return;
    }
    refreshInFlightRef.current = true;
    setIsRefreshing(true);
    nearBottomRef.current = false;
    try {
      await loadNotesRef.current?.();
    } finally {
      refreshInFlightRef.current = false;
      setIsRefreshing(false);
    }
  }, []);

  // NA-HOME-04：从其他页面/标签返回首页时刷新列表，避免在其他页面修改笔记后首页陈旧。
  // 用 navigation.addListener('focus') 而不是 useFocusEffect：本屏是平铺 screen（非嵌套导航消费方），
  // 且现有测试以 navigation prop 注入，addListener 已是既有的可替换契约。
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') {
      return undefined;
    }
    const unsubscribe = navigation.addListener('focus', () => {
      if (refreshInFlightRef.current) {
        return;
      }
      if (Date.now() - lastLoadFinishedAtRef.current < FOCUS_REFRESH_MIN_INTERVAL_MS) {
        return;
      }
      const reload = loadNotesRef.current;
      if (reload) {
        reload();
      }
    });
    return typeof unsubscribe === 'function' ? unsubscribe : undefined;
  }, [navigation]);

  // 加载失败后的重试入口（NA-HOME-03）：复用同一条 loadNotes 路径。
  const handleRetryLoad = useCallback(async () => {
    setIsLoading(true);
    try {
      await loadNotesRef.current?.();
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 首屏就绪埋点（WS-R）：数据就绪的 state 提交后（= 完成一次渲染调度）再打印一次。
  // requestAnimationFrame 保证日志落在本次渲染提交之后（真机上即首帧之后）；
  // ref 守卫保证每个应用会话只打印一次，后续重渲染/排序/自愈重载都不会重复刷。
  useEffect(() => {
    if (!firstScreenReadyPayload || firstScreenReadyLoggedRef.current) {
      return undefined;
    }
    firstScreenReadyLoggedRef.current = true;

    const appStartTs = typeof global !== 'undefined' ? global.__APP_START_TS__ : undefined;
    const emit = () => emitFirstScreenReadyLog({
      appStartTs,
      source: firstScreenReadyPayload.source,
      count: firstScreenReadyPayload.count,
    });

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(emit);
    } else {
      emit();
    }
    return undefined;
  }, [firstScreenReadyPayload]);

  // 将会话级自愈控制器接到当前挂载实例：卸载后不再触发/重载（不 setState after unmount）
  useEffect(() => {
    previewSelfHealBridge.reload = () => {
      const reload = loadNotesRef.current;
      return reload ? reload() : null;
    };
    previewSelfHealBridge.mounted = true;
    return () => {
      previewSelfHealBridge.mounted = false;
      previewSelfHealBridge.reload = null;
    };
  }, []);

  // 加载排序偏好和初始化离线存储
  useEffect(() => {
    const initialize = async () => {
      try {
        setIsLoading(true);
        console.log('开始初始化 HomeScreen...');

        // 加载排序偏好
        try {
          // 使用AsyncStorage替代Realm来存储排序偏好，避免Realm关闭问题
          const savedSortOption = await AsyncStorage.getItem('home_sort_preference');
          if (savedSortOption) {
            setSortOption(savedSortOption);
            // 同步 ref / 已加载标记：让首次加载直接使用偏好排序，避免多加载一次
            sortOptionRef.current = savedSortOption;
            loadedSortKeyRef.current = savedSortOption;
            console.log('已加载排序偏好:', savedSortOption);
          }
        } catch (sortError) {
          console.warn('加载排序偏好失败:', sortError);
          // 使用默认排序选项
        }

        // NA-ORG-12：加载本机手动排序顺序（StorageItem，不上行）
        try {
          const savedManualOrder = await loadManualOrder();
          if (savedManualOrder.length > 0) {
            setManualOrder(savedManualOrder);
          }
        } catch (manualOrderError) {
          console.warn('加载手动排序失败:', manualOrderError);
        }

        // 初始化文件历史记录缓存
        setFileHistoryCache(fileHistoryService.getHistory());

        // 设置超时，确保加载状态不会一直显示
        const timeoutId = setTimeout(() => {
          console.log('初始化超时，强制结束加载状态');
          setIsLoading(false);
        }, 5000); // 5秒超时

        try {
          // 加载笔记 - 不等待离线存储服务初始化
          console.log('直接加载笔记...');
          await loadNotes();

          // 在后台初始化离线存储服务，不阻塞UI
          // realmService 不需要手动初始化
          if (false) {
            console.log('在后台初始化离线存储服务...');
            // realmService 不需要手动初始化
            try {
              // 这里可以添加初始化代码
            } catch (err) {
              console.warn('后台初始化离线存储服务失败:', err);
            }
          } else {
            console.log('离线存储服务已初始化');
          }

          // 无限画布存储已移除

          console.log('HomeScreen 初始化完成');
        } catch (innerError) {
          console.error('内部初始化失败:', innerError);
          // 即使内部初始化失败，也继续执行，不阻塞UI
        } finally {
          // 清除超时
          clearTimeout(timeoutId);
        }
      } catch (error) {
        console.error('初始化失败:', error);
      } finally {
        // 确保无论如何都会结束加载状态
        setIsLoading(false);
      }
    };

    initialize();
  }, [loadNotes]);

  // 网络状态监听已移除

  // 同步功能已移除

  // 文件历史记录监听器
  useEffect(() => {
    const historyListener = () => {
      console.log('HomeScreen: 文件历史记录更新，刷新缓存');
      // 更新缓存
      const newHistory = fileHistoryService.getHistory();
      console.log('HomeScreen: 新的历史记录:', newHistory.length, '条');
      console.log('HomeScreen: 历史记录前3条:', newHistory.slice(0, 3).map(h => ({ title: h.title, lastOpened: h.lastOpened })));
      setFileHistoryCache(newHistory);
      // 强制触发重新排序
      setForceUpdate(prev => prev + 1);
    };

    fileHistoryService.addListener(historyListener);
    console.log('HomeScreen: 文件历史记录监听器已添加');

    // 测试：立即获取一次历史记录
    const initialHistory = fileHistoryService.getHistory();
    console.log('HomeScreen: 初始历史记录:', initialHistory.length, '条');
    setFileHistoryCache(initialHistory);

    return () => {
      fileHistoryService.removeListener(historyListener);
      console.log('HomeScreen: 文件历史记录监听器已移除');
    };
  }, []);

  // 当前视图（全部/收藏/归档/未同步）下的 Redux 可见笔记；归档默认不出现在「全部」。
  // 分类、标签与智能视图是叠加条件（NA-ORG-06 / NA-HOME-11 / NA-ORG-12）。
  const visibleAllNotes = useMemo(
    () => filterNotesBySmartView(
      filterNotesByTag(
        filterNotesByCategory(
          filterNotesForView(allNotes, listFilter),
          categoryFilter,
        ),
        tagFilter,
      ),
      smartView,
    ),
    [allNotes, listFilter, categoryFilter, tagFilter, smartView],
  );

  // 当笔记或排序选项变化时，重新排序
  useEffect(() => {
    console.log('HomeScreen: 重新排序触发，原因:', {
      allNotesLength: visibleAllNotes ? visibleAllNotes.length : 0,
      sortOption,
      listFilter,
      isLoading,
      notesStateLoading: notesState.isLoading,
      fileHistoryCacheLength: fileHistoryCache.length,
    });

    if (!visibleAllNotes || visibleAllNotes.length === 0) {
      console.log('HomeScreen: 没有笔记可显示，设置空数组');
      setNotes([]);
      return;
    }

    const policy = resolveListSortPolicy(sortOption);
    if (policy.paginated) {
      // 可下推排序：顺序由 Realm 决定（分页边界也按它切）。这里用同一把「等价比较器」排列
      // 已加载的 summary：既能反映 Redux 的新建/删除，又不会像 sortNotes 的复合比较器
      // （含 fileHistory 的最近访问权重）那样把分页顺序打乱。
      const comparator = resolveSortComparator(policy.sort);
      const ordered = [...visibleAllNotes].sort(comparator);
      console.log('HomeScreen: 按 Realm 等价排序排列已加载 summary:', ordered.length, '条');
      setNotes(applyPinnedFirst(ordered));
      return;
    }

    const sortedNotes = sortNotes(visibleAllNotes, sortOption);
    console.log('HomeScreen: 排序完成，结果:', sortedNotes.length, '条笔记');
    console.log('HomeScreen: 排序后前3条:', sortedNotes.slice(0, 3).map(n => n.title || n.name));
    setNotes(applyPinnedFirst(sortedNotes));
  }, [visibleAllNotes, sortOption, listFilter, isLoading, notesState.isLoading, fileHistoryCache, forceUpdate, sortNotes]);

  // 排序偏好变化：重新加载数据源
  // - 可下推排序：重新取第一页（Realm 侧排序），并重置分页游标
  // - 不可下推排序：重新取全量 summary，再由上面的 effect 用 JS sortNotes 排列
  const isInitialSortEffectRef = useRef(true);
  useEffect(() => {
    sortOptionRef.current = sortOption;

    if (isInitialSortEffectRef.current) {
      isInitialSortEffectRef.current = false;
      return;
    }
    if (loadedSortKeyRef.current === sortOption) {
      return; // 数据已是该排序（例如初始化时已按偏好加载），避免重复加载
    }

    console.log('HomeScreen: 排序变化，重新加载列表:', sortOption);
    listCursorRef.current = 0;
    nearBottomRef.current = false;
    setHasMore(false);
    setLoadMoreError(null);
    const reload = loadNotesRef.current;
    if (reload) {
      reload();
    }
  }, [sortOption]);

  // 视图切换（全部/收藏/归档）：重置分页并重新取对应数据源
  const isInitialFilterEffectRef = useRef(true);
  useEffect(() => {
    listFilterRef.current = listFilter;
    // 切换视图时退出多选，避免把另一视图的隐藏选中项带入批量操作。
    setSelectionMode(false);
    setSelectedIds(prev => (prev.size > 0 ? new Set() : prev));

    if (isInitialFilterEffectRef.current) {
      isInitialFilterEffectRef.current = false;
      return;
    }
    if (loadedFilterRef.current === listFilter) {
      return;
    }

    console.log('HomeScreen: 列表视图变化，重新加载列表:', listFilter);
    listCursorRef.current = 0;
    nearBottomRef.current = false;
    setHasMore(false);
    setLoadMoreError(null);
    const reload = loadNotesRef.current;
    if (reload) {
      reload();
    }
  }, [listFilter]);

  // 标签筛选（NA-HOME-11）：与视图、分类组合；切换时同样退出多选并重新取第一页。
  const isInitialTagEffectRef = useRef(true);
  useEffect(() => {
    tagFilterRef.current = tagFilter;
    setSelectionMode(false);
    setSelectedIds(prev => (prev.size > 0 ? new Set() : prev));

    if (isInitialTagEffectRef.current) {
      isInitialTagEffectRef.current = false;
      loadedTagRef.current = tagFilter;
      return;
    }
    if (loadedTagRef.current === tagFilter) {
      return;
    }

    console.log('HomeScreen: 标签筛选变化，重新加载列表:', tagFilter);
    listCursorRef.current = 0;
    nearBottomRef.current = false;
    setHasMore(false);
    setLoadMoreError(null);
    const reload = loadNotesRef.current;
    if (reload) {
      reload();
    }
  }, [tagFilter]);

  // 分类页 → 首页：路由参数变化时同步筛选条件（NA-ORG-06）。
  useEffect(() => {
    const nextId = route?.params?.categoryId ? String(route.params.categoryId) : null;
    if (!nextId) {
      return;
    }
    setCategoryFilterName(route?.params?.categoryName || '');
    setCategoryFilter(nextId);
  }, [route?.params?.categoryId, route?.params?.categoryName]);

  // 分类筛选变化：与视图切换一样重置分页并重新取对应数据源。
  const isInitialCategoryEffectRef = useRef(true);
  useEffect(() => {
    categoryFilterRef.current = categoryFilter;
    setSelectionMode(false);
    setSelectedIds(prev => (prev.size > 0 ? new Set() : prev));

    if (isInitialCategoryEffectRef.current) {
      isInitialCategoryEffectRef.current = false;
      return;
    }
    if (loadedCategoryRef.current === categoryFilter) {
      return;
    }

    console.log('HomeScreen: 分类筛选变化，重新加载列表:', categoryFilter);
    listCursorRef.current = 0;
    nearBottomRef.current = false;
    setHasMore(false);
    setLoadMoreError(null);
    const reload = loadNotesRef.current;
    if (reload) {
      reload();
    }
  }, [categoryFilter]);

  const clearCategoryFilter = useCallback(() => {
    setCategoryFilter(null);
    setCategoryFilterName('');
    // 清掉路由参数，避免再次从分类页进入同一分类时参数未变化、effect 不触发。
    if (navigation && typeof navigation.setParams === 'function') {
      navigation.setParams({ categoryId: undefined, categoryName: undefined });
    }
  }, [navigation]);

  // 列表触底 / 点击「加载更多」：仅在可下推排序且 hasMore 时追加下一页
  const handleLoadMore = useCallback(async () => {
    const policy = resolveListSortPolicy(sortOptionRef.current);
    if (!policy.paginated || !hasMore || isLoadingMore) {
      return;
    }

    setIsLoadingMore(true);
    setLoadMoreError(null);
    nearBottomRef.current = false; // 加载完成后必须重新滚动到触底才会再触发，避免连续自动翻页
    const skip = listCursorRef.current;
    const filterOptions = {
      ...listFilterToQueryOptions(listFilterRef.current),
      ...(categoryFilterRef.current ? { category_id: categoryFilterRef.current } : {}),
      ...(tagFilterRef.current ? { tags: [tagFilterRef.current] } : {}),
    };

    try {
      const page = await getNoteSummariesFromOfflineStorage({
        skip,
        limit: LIST_PAGE_SIZE,
        sort: policy.sort,
        ...filterOptions,
      });
      const data = Array.isArray(page) ? page : [];
      listCursorRef.current = skip + data.length;

      if (data.some(isUntaggedSummary)) {
        // 后续页出现未打标：交给自愈控制器（不丢弃本页数据，也不静默截断）
        console.log('HomeScreen: 后续页存在未打标 summary，触发后台自愈回填');
        previewSelfHealController.handleUntagged('home-list-more').catch((selfHealError) => {
          console.warn('HomeScreen: 未打标自愈调度异常，已忽略:', selfHealError);
        });
      }

      // 按 id 去重后再追加：分页窗口在用户新建/删除笔记后可能偏移，addOne 重复 id 会告警
      const existingIds = new Set((allNotes || []).map((item) => String(item && (item._id || item.id))));
      let appended = 0;
      data.forEach((note) => {
        const noteId = String((note && (note._id || note.id)) || '');
        if (noteId && existingIds.has(noteId)) {
          return;
        }
        existingIds.add(noteId);
        appended += 1;
        dispatch(addNote(note));
      });

      setHasMore(computeHasMore(data.length, LIST_PAGE_SIZE));
      console.log('HomeScreen: 已加载更多笔记:', data.length, '条（新增', appended, '），游标:', listCursorRef.current);
    } catch (moreError) {
      // 失败不丢已有数据、不静默截断：保留 hasMore 并给出可重试入口
      console.warn('HomeScreen: 加载更多失败，可点击重试:', moreError);
      setLoadMoreError(describeError(moreError, { action: '加载更多笔记' }).message);
    } finally {
      setIsLoadingMore(false);
    }
  }, [allNotes, hasMore, isLoadingMore, dispatch]);

  // 外层 ScrollView 负责滚动（FlatList scrollEnabled=false），触底加载挂在这里
  const handleListScroll = useCallback((event) => {
    if (!hasMore || isLoadingMore) {
      return;
    }
    const nativeEvent = event && event.nativeEvent;
    if (!nativeEvent || !nativeEvent.contentOffset || !nativeEvent.layoutMeasurement || !nativeEvent.contentSize) {
      return;
    }
    listScrolledRef.current = true;
    const distanceToBottom = nativeEvent.contentSize.height
      - (nativeEvent.contentOffset.y + nativeEvent.layoutMeasurement.height);
    nearBottomRef.current = distanceToBottom <= LIST_END_THRESHOLD;
    if (nearBottomRef.current) {
      handleLoadMore();
    }
  }, [handleLoadMore, hasMore, isLoadingMore]);

  // FlatList 的 onEndReached 在「非滚动列表」里挂载时就会触发，用「刚滚动到触底」兜底
  const handleEndReached = useCallback(() => {
    if (listScrolledRef.current && nearBottomRef.current) {
      handleLoadMore();
    }
  }, [handleLoadMore]);

  // 非阻塞方式加载笔记
  const loadNotesNonBlocking = async () => {
    try {
      console.log('开始非阻塞加载笔记...');

      // 分步骤加载，避免阻塞UI
      const timeoutPromise = new Promise((resolve) => {
        setTimeout(() => {
          console.log('加载笔记超时，使用缓存数据');
          resolve({ success: false, timeout: true });
        }, 8000); // 8秒超时
      });

      // 异步获取笔记数据
      const fetchPromise = new Promise(async (resolve) => {
        try {
          // 让出控制权
          await new Promise(r => setTimeout(r, 50));

          console.log('尝试从Redux状态获取笔记数据');
          if (allNotes && allNotes.length > 0) {
            console.log('使用Redux状态中的笔记数据:', allNotes.length);
            resolve({ success: true, data: allNotes, source: 'redux' });
            return;
          }

          // 让出控制权
          await new Promise(r => setTimeout(r, 50));

          console.log('从离线存储获取笔记...');
          const offlineResponse = await notesApi.getAllNotes();

          if (offlineResponse.success && offlineResponse.data && offlineResponse.data.length > 0) {
            resolve({ success: true, data: offlineResponse.data, source: 'offline' });
          } else {
            resolve({ success: true, data: [], source: 'empty' });
          }
        } catch (error) {
          console.error('获取笔记数据失败:', error);
          resolve({ success: false, error });
        }
      });

      const result = await Promise.race([fetchPromise, timeoutPromise]);

      if (result.success && result.data) {
        console.log(`使用${result.source}数据，笔记数量:`, result.data.length);

        // 分批更新Redux状态，避免阻塞UI
        const batchSize = 10;
        const batches = [];
        for (let i = 0; i < result.data.length; i += batchSize) {
          batches.push(result.data.slice(i, i + batchSize));
        }

        // 逐批更新
        for (let i = 0; i < batches.length; i++) {
          if (i === 0) {
            // 第一批直接设置
            dispatch(setNotesAction(batches[i]));
          } else {
            // 后续批次追加
            batches[i].forEach(note => dispatch(addNote(note)));
          }

          // 每批之间让出控制权
          if (i < batches.length - 1) {
            await new Promise(r => setTimeout(r, 10));
          }
        }

        console.log('非阻塞笔记加载完成');
      } else {
        console.log('没有笔记数据，设置空数组');
        dispatch(setNotesAction([]));
      }

    } catch (error) {
      console.error('非阻塞加载笔记失败:', error);
      dispatch(setNotesAction([]));
    }
  };

  // 导入PDF文件
  const importPDF = async () => {
    try {
      const results = await DocumentPicker.pick({
        type: [types.pdf],
        allowMultiSelection: false,
        // 确保使用正确的API获取文件访问权限
        mode: 'import',  // 使用import模式而不是open模式
        copyTo: 'documentDirectory', // 复制到文档目录而不是缓存目录
      });

      if (results && results.length > 0) {
        const file = results[0];
        console.log('选择的PDF文件:', file);
        setIsLoading(true);

        // 检查文件是否有效
        if (!file.uri) {
          throw new Error('无效的文件URI');
        }

        try {
          // 使用文件持久化服务将文件复制到应用私有目录
          console.log('HomeScreen: 开始持久化PDF文件');
          // 使用 fileService 复制文件到应用私有目录
          const fileService = require('../../services/files/fileService').fileService;
          const destinationPath = `${RNFS.DocumentDirectoryPath}/${file.name || `document_${Date.now()}.pdf`}`;
          await fileService.copyFile(file.uri || file.fileCopyUri, destinationPath);
          const persistedFile = {
            localPath: destinationPath,
            localUri: destinationPath,
            fileName: file.name || `document_${Date.now()}.pdf`,
            type: 'pdf',
          };

          console.log('HomeScreen: PDF文件持久化完成:', persistedFile);

          // 创建FormData对象用于API调用
          const formData = new FormData();
          const fileObj = {
            uri: persistedFile.localUri,
            type: file.type || 'application/pdf',
            name: persistedFile.fileName,
          };

          console.log('准备添加到FormData的文件对象:', fileObj);
          formData.append('file', fileObj);
          formData.append('type', 'pdf');

          let offlineFallback = false;

          try {
            // 调用实际的导入API
            const response = await notesApi.importNote(formData);
            console.log('PDF导入结果:', response);

            // 即使API返回失败，只要有数据就继续处理
            if (response.success || (response.data && response.data.id)) {
              // 立即将新笔记添加到Redux状态
              if (response.data) {
                console.log('立即添加PDF笔记到Redux状态:', response.data);
                dispatch(addNote(response.data));

                // 强制刷新UI显示新笔记
                setForceUpdate(prev => prev + 1);
              }

              setIsLoading(false);
              showToast.success('导入PDF成功');
              return;
            }

            // 如果没有数据，抛出错误
            throw new Error(response.message || '导入PDF失败');
          } catch (importError) {
            console.error('导入PDF API调用失败:', importError);
            if (networkService.isOnline()) {
              setIsLoading(false);
              Alert.alert(
                '导入失败',
                importError.message || 'PDF 导入失败，请检查网络后重试',
              );
              return;
            }
            offlineFallback = true;
            console.log('HomeScreen: 离线模式，使用本地导入');
          }

          // API调用失败或没有返回数据，使用本地导入
          console.log('HomeScreen: 使用本地导入方式');

          // 创建本地笔记对象
          const noteId = realmService.createObjectId();

          // 创建metadata对象，使用持久化后的文件信息
          const metadataObj = {
            originalUri: persistedFile.originalUri,
            localPath: persistedFile.localPath,
            localUri: persistedFile.localUri,
            fileName: persistedFile.fileName,
            fileSize: persistedFile.fileSize,
            fileType: persistedFile.fileType,
            isPersistent: persistedFile.isPersistent,
            pageCount: null, // PDF页数，后续可以添加
            lastOpenedPage: 1, // 上次打开的页码
            lastOpenedTime: new Date().toISOString(), // 上次打开时间
            createdAt: persistedFile.createdAt,
          };

          // 将metadata转换为字符串
          const metadataString = JSON.stringify(metadataObj);

          const localNote = {
            id: noteId,
            _id: noteId, // 同时设置_id字段，确保兼容性
            title: file.name ? file.name.split('.')[0] : 'PDF文档', // 使用文件名作为标题
            content: `PDF文件: ${file.name || '未命名文档'}`, // 明确标记为PDF文件

            // 统一文件类型标识
            type: 'pdf',
            file_type: 'pdf',

            // 文件信息 - 使用持久化后的路径
            file_name: persistedFile.fileName,
            file_uri: persistedFile.localUri,
            uri: persistedFile.localUri,
            path: persistedFile.localPath,
            file_path: persistedFile.localPath,
            url: persistedFile.localUri,
            pdfPath: persistedFile.localUri, // 添加pdfPath字段，用于查找PDF笔记

            created_at: toRealmDate(),
            updated_at: toRealmDate(),
            is_synced: false,
            is_deleted: false, // 确保笔记未被删除
            is_offline: true,
            imported: true,

            // 不再使用预览图，而是使用纯色背景
            preview_image: null,

            // 添加metadata，确保是字符串类型
            metadata: metadataString,

            // 确保tags是字符串数组
            tags: [],
          };

          // 保存到离线存储（写入侧打标：补列表预览元数据，避免首页 summary 摘要为空）
          const taggedLocalNote = withLocalPreviewMetadata(localNote);
          try {
            const realm = await realmService.getRealm();
            realm.write(() => {
              // 使用'modified'模式：如果Note已存在则更新，不存在则创建
              realm.create('Note', taggedLocalNote, 'modified');
            });
            console.log('HomeScreen: PDF文件保存成功:', {
              action: 'saveNote',
              id: localNote._id || localNote.id,
              type: localNote.file_type || localNote.type,
              localPath: persistedFile.localPath,
            });
          } catch (e) {
            console.warn('HomeScreen: PDF文件保存失败:', e);
          }

          // 使用addNote添加单个笔记，避免覆盖现有数据（用打标后的对象，保证 Redux 与本地库一致）
          dispatch(addNote(taggedLocalNote));
          console.log('HomeScreen: PDF文件导入完成，笔记ID:', localNote._id);

          setIsLoading(false);
          Alert.alert(
            offlineFallback ? '已离线保存' : '成功',
            offlineFallback
              ? 'PDF 已保存到本地，联网后可手动同步'
              : 'PDF文件已成功导入并持久化存储',
          );
          return;

        } catch (persistError) {
          console.error('HomeScreen: PDF文件持久化失败:', persistError);
          setIsLoading(false);
          Alert.alert('错误', `文件持久化失败: ${persistError.message}`);
          return;
        }
      }
    } catch (error) {
      setIsLoading(false);
      if (error.code !== 'DOCUMENT_PICKER_CANCELED') {
        console.error('导入PDF失败:', error);
        Alert.alert('错误', error.message || '导入PDF失败，请稍后重试');
      }
    }
  };

  // 导入Word文件
  const importWord = async () => {
    try {
      const documentPickerService = require('../../services/document/documentPickerService').default;
      const documentInfo = await documentPickerService.pickWordDocument();

      if (documentInfo) {
        console.log('选择的Word文件:', documentInfo);

        // 显示进度模态框
        setShowProcessingProgress(true);
        setProcessingProgress(0);
        setProcessingMessage('正在准备Word文档...');
        setProcessingStage('preparing');

        // 生成唯一的笔记ID
        const noteId = realmService.createObjectId();

        try {
          // 创建FormData来导入Word文档
          const formData = new FormData();
          formData.append('type', 'word');
          formData.append('file', {
            uri: documentInfo.localPath || documentInfo.uri,
            name: documentInfo.name,
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          });

          const updateProgress = (progress, message, stage = 'converting') => {
            setProcessingProgress(progress);
            setProcessingMessage(message);
            setProcessingStage(stage);
          };

          updateProgress(10, '正在上传Word文档到后端...', 'uploading');

          // 使用importNote API保存文档（内部会自动上传到后端转换为PDF）
          const savedNote = await notesApi.importNote(formData);

          console.log('Word文件已转换并保存到本地:', savedNote);

          // 更新进度到100%
          updateProgress(100, 'Word文档转换完成！', 'completed');

          // 立即将新笔记添加到Redux状态，不等待加载完成
          if (savedNote && savedNote.data) {
            console.log('立即添加Word笔记到Redux状态:', savedNote.data);
            dispatch(addNote(savedNote.data));
          }

          // 后台刷新笔记列表（不等待完成）
          loadNotes().catch(err => {
            console.warn('后台刷新笔记列表失败:', err);
          });

          showToast.success('Word文档已成功转换为PDF并导入，您可以在主页中查看');
          setShowProcessingProgress(false);

        } catch (saveError) {
          console.error('保存Word文件失败:', saveError);

          setProcessingProgress(0);
          setProcessingMessage('转换失败');
          setProcessingStage('error');

          setShowProcessingProgress(false);

          // 显示更友好的错误消息
          if (saveError.message && saveError.message.includes('后端服务')) {
            Alert.alert(
              '转换失败',
              saveError.message
            );
          } else {
            Alert.alert('保存失败', saveError.message || '保存Word文件失败，请重试');
          }
        }
      }

    } catch (error) {
      console.error('选择Word文件失败:', error);
      setShowProcessingProgress(false);
      Alert.alert('错误', error.message || '选择Word文件失败，请重试');
    }
  };
  // 导入PPT文件
  const importPPT = async () => {
    try {
      const documentPickerService = require('../../services/document/documentPickerService').default;
      const documentInfo = await documentPickerService.pickPPTDocument();

      if (documentInfo) {
        console.log('选择的PPT文件:', documentInfo);

        // 显示进度模态框
        setShowProcessingProgress(true);
        setProcessingProgress(0);
        setProcessingMessage('准备处理PPT文件...');
        setProcessingStage('preparing');

        // 使用静态导入的非阻塞PPT处理器
        const nonBlockingPPTProcessor = require('../../services/document/nonBlockingPPTProcessor').default;

        // 创建进度更新函数
        const updateProgress = (progressInfo) => {
          setProcessingProgress(progressInfo.progress);
          setProcessingMessage(progressInfo.message);
          setProcessingStage(progressInfo.stage);
          console.log(`PPT处理进度: ${progressInfo.progress}% - ${progressInfo.message}`);
        };

        // 完成回调
        const onComplete = (result) => {
          console.log('PPT文件已保存到本地:', result);

          // 立即将新笔记添加到Redux状态
          if (result && result.data) {
            console.log('立即添加PPT笔记到Redux状态:', result.data);
            dispatch(addNote(result.data));

            // 强制刷新UI显示新笔记
            setForceUpdate(prev => prev + 1);
          }

          // 隐藏进度模态框
          setShowProcessingProgress(false);

          // 显示成功提示
          showToast.success('PPT演示文稿已成功导入，您可以在主页中查看');
        };

        // 错误回调
        const onError = (error) => {
          console.error('PPT导入失败:', error);

          // 隐藏进度模态框
          setShowProcessingProgress(false);

          // 根据错误类型提供不同的用户反馈
          if (
            error.message &&
            (error.message.includes('服务暂时不可用') ||
              error.message.includes('无法连接后端'))
          ) {
            Alert.alert(
              '需要联网',
              'PPT 导入需要连接后端服务将演示文稿转换为 PDF，当前无法连接。\n\n请检查网络或后端服务后重试，本次未导入任何文件。',
              [
                { text: '确定', style: 'default' },
                { text: '重新导入', onPress: () => importPPT() },
              ]
            );
          } else if (error.message && error.message.includes('文件格式错误')) {
            Alert.alert(
              '文件格式错误',
              '选择的文件不是有效的PPT格式，请检查文件是否损坏或重新选择文件。',
              [
                { text: '确定', style: 'default' },
                { text: '重新选择', onPress: () => importPPT() },
              ]
            );
          } else {
            Alert.alert('导入失败', error.message || 'PPT文件导入失败，请重试');
          }
        };

        // 使用非阻塞处理器处理PPT导入
        nonBlockingPPTProcessor.processPPTImport(
          documentInfo,
          updateProgress,
          onComplete,
          onError
        );

      }
    } catch (error) {
      console.error('选择PPT文件失败:', error);
      Alert.alert('错误', error.message || '选择PPT文件失败，请重试');
      setIsLoading(false);
    }
  };

  // 导入一批 Markdown/TXT：逐条建笔记，读取失败回退为文件笔记并汇总提示。
  // 多选导入与文件夹递归导入共用，避免回退/提示逻辑分叉。
  const handleTextFilesImport = useCallback(async textFiles => {
    const persistFileBackedNote = async file => {
      const noteId = realmService.createObjectId();
      const localNote = {
        id: noteId,
        _id: noteId,
        title: file.name ? file.name.replace(/\.(md|markdown|txt)$/i, '') : 'Markdown/TXT',
        content: '',
        type: 'markdown',
        file_type: 'markdown',
        file_name: file.name || `document_${Date.now()}.md`,
        file_uri: file.uri || file.fileCopyUri,
        uri: file.uri || file.fileCopyUri,
        path: file.uri || file.fileCopyUri,
        file_path: file.uri || file.fileCopyUri,
        url: file.uri || file.fileCopyUri,
        created_at: toRealmDate(),
        updated_at: toRealmDate(),
        is_synced: false,
        is_deleted: false,
        is_offline: true,
        imported: true,
        preview_image: null,
        metadata: JSON.stringify({ filePath: file.uri || file.fileCopyUri, fileSize: file.size || null, lastOpenedTime: new Date().toISOString() }),
        tags: [],
      };
      const taggedLocalNote = withLocalPreviewMetadata(localNote);
      const realm = await realmService.getRealm();
      realm.write(() => {
        realm.create('Note', taggedLocalNote, 'modified');
      });
      return taggedLocalNote;
    };

    const { created, failed, total } = await importTextFiles(textFiles);
    created.forEach(item => {
      if (item.note) {
        dispatch(addNote(item.note));
      }
    });

    let fallbackCount = 0;
    for (const failure of failed) {
      try {
        const note = await persistFileBackedNote(failure.file);
        dispatch(addNote(note));
        fallbackCount += 1;
      } catch (fallbackError) {
        console.warn('Markdown/TXT 文件笔记回退失败:', failure.name, fallbackError);
      }
    }

    if (total === 1 && created.length === 1) {
      showToast.success(`已导入「${created[0].title}」`);
    } else if (created.length > 0) {
      showToast.success(`已导入 ${created.length + fallbackCount} 个文件`);
    }
    if (fallbackCount > 0) {
      showToast.info(`${fallbackCount} 个文件未能读取正文，已按原文件导入`);
    }
    const unimported = total - created.length - fallbackCount;
    if (unimported > 0) {
      Alert.alert('部分文件导入失败', `${unimported} 个文件无法导入，请检查文件权限或格式后重试。`);
    }
  }, [dispatch]);

  // 导入Markdown/TXT 文件（NA-DATA-12：多选后逐条导入、逐条汇总）
  const importMarkdown = useCallback(async () => {
    if (importMarkdownBusyRef.current) {
      return;
    }
    importMarkdownBusyRef.current = true;
    try {
      const mdTypes = Platform.select({ ios: ['net.daringfireball.markdown', types.plainText], android: ['text/markdown', 'text/plain'] });
      const pickOptions = { type: mdTypes, allowMultiSelection: true, mode: 'import', copyTo: 'documentDirectory' };
      let results = await DocumentPicker.pick(pickOptions);
      let textFiles = (results || []).filter(file => isTextImportFile(file?.name || file?.fileCopyUri || ''));
      if (textFiles.length === 0 && (results || []).length > 0) {
        try {
          results = await DocumentPicker.pick({ type: [types.allFiles], allowMultiSelection: true, mode: 'import', copyTo: 'documentDirectory' });
          textFiles = (results || []).filter(file => isTextImportFile(file?.name || file?.fileCopyUri || ''));
        } catch (err) {
          console.error('导入Markdown文件失败:', err);
          Alert.alert('导入失败', '无法选择文件，请检查权限或重试。');
          return;
        }
      }
      if (textFiles.length === 0) {
        if (!results || results.length === 0) {
          return;
        }
        Alert.alert('导入失败', '请选择 Markdown 或 TXT 文件。');
        return;
      }

      await handleTextFilesImport(textFiles);
    } catch (error) {
      if (error.code !== 'DOCUMENT_PICKER_CANCELED') {
        console.error('导入Markdown/TXT失败:', error);
        Alert.alert('错误', error.message || '导入失败，请稍后重试');
      }
    } finally {
      importMarkdownBusyRef.current = false;
    }
  }, [handleTextFilesImport]);

  // 导入文件夹（NA-DATA-12）：原生递归复制 Markdown/TXT 后走同一批处理。
  const importMarkdownFolder = useCallback(async () => {
    if (importMarkdownBusyRef.current) {
      return;
    }
    importMarkdownBusyRef.current = true;
    try {
      const { folderName, files, skipped } = await pickTextFolder();
      if (files.length === 0) {
        Alert.alert(
          '未找到可导入文件',
          `文件夹「${folderName}」中没有 Markdown 或 TXT 文件。`,
        );
        return;
      }
      await handleTextFilesImport(files);
      if (skipped > 0) {
        showToast.info(`已跳过 ${skipped} 个非文本、过大或无法读取的文件`);
      }
    } catch (error) {
      if (
        error.code !== 'CANCELED' &&
        error.code !== 'E_DOCUMENT_PICKER_CANCELED'
      ) {
        console.error('导入文件夹失败:', error);
        Alert.alert(
          '导入文件夹失败',
          error.message || '无法读取文件夹，请稍后重试',
        );
      }
    } finally {
      importMarkdownBusyRef.current = false;
    }
  }, [handleTextFilesImport]);



  // 本地导入处理函数
  const handleLocalImport = async (file) => {
    try {
      console.log('使用本地导入方式处理文件:', file.name);

      // 检查文件是否存在
      try {
        const fileExists = await RNFS.exists(file.uri);
        if (!fileExists) {
          throw new Error('文件不存在或无法访问');
        }
      } catch (fileCheckError) {
        console.error('检查文件存在失败:', fileCheckError);
      }

      // 如果文件URI不是以file://开头，需要复制到应用的文档目录
      let fileUri = file.uri;
      if (!fileUri.startsWith('file://')) {
        try {
          // 创建目标路径
          const fileName = file.name || `document_${Date.now()}.docx`;
          const destPath = `${RNFS.DocumentDirectoryPath}/${fileName}`;

          // 复制文件
          console.log(`复制文件从 ${fileUri} 到 ${destPath}`);
          await RNFS.copyFile(fileUri, destPath);

          // 更新文件URI
          fileUri = `file://${destPath}`;
          console.log('文件已复制到应用目录:', fileUri);
        } catch (copyError) {
          console.error('复制文件失败:', copyError);
          // 继续使用原始URI
        }
      }

      // 创建本地笔记对象
      const noteId = realmService.createObjectId();

      // 创建metadata对象
      const metadataObj = {
        filePath: fileUri,
        fileSize: file.size || null,
        lastOpenedTime: new Date().toISOString(),
      };

      // 将metadata转换为字符串
      const metadataString = JSON.stringify(metadataObj);

      const localNote = {
        id: noteId,
        _id: noteId, // 同时设置_id字段，确保兼容性
        title: file.name ? file.name.split('.')[0] : 'Word文档',
        content: `Word文件: ${file.name || '未命名文档'}`, // 明确标记为Word文件

        // 统一文件类型标识 - 确保这些字段被正确设置
        type: file.name && file.name.toLowerCase().endsWith('.docx') ? 'docx' : 'doc',
        file_type: file.name && file.name.toLowerCase().endsWith('.docx') ? 'docx' : 'doc',

        // 文件信息 - 确保这些字段被正确设置
        file_name: file.name || `document_${Date.now()}.docx`,
        file_uri: fileUri,
        uri: fileUri, // 添加uri字段作为备用
        path: fileUri, // 添加path字段作为备用
        file_path: fileUri, // 添加file_path字段作为备用
        url: fileUri, // 添加url字段作为备用

        created_at: toRealmDate(),
        updated_at: toRealmDate(),
        is_synced: false,
        is_offline: true,
        imported: true,

        // 不再使用预览图，而是使用纯色背景
        preview_image: null,

        // 添加metadata，确保是字符串类型
        metadata: metadataString,

        // 确保tags是字符串数组
        tags: [],
      };

      // 添加到Redux状态
      dispatch(addNote(localNote));

      // 保存到本地存储 - 使用多种方式确保持久化
      try {
        // 1. 使用notesApi保存到离线存储
        const saveResult = await notesApi.saveOfflineNote(localNote);
        console.log('笔记已保存到离线存储:', saveResult);

        // 2. 使用数据服务直接保存到MongoDB数据库
        try {
          // 使用MongoDB数据服务保存笔记
          const savedNote = await notesApi.saveOfflineNote(localNote);
          console.log('笔记已直接保存到MongoDB数据库:', savedNote.id);
        } catch (dbError) {
          console.error('直接保存到MongoDB数据库失败:', dbError);
        }

        // 3. 使用MongoDB作为额外备份
        try {
          const realm = await realmService.getRealm();
          const item = realm.objects('StorageItem').filtered('key = "BACKUP_NOTES"');
          const existingNotes = item.length > 0 ? JSON.parse(item[0].value) : [];
          existingNotes.push(localNote);
          realm.write(() => {
            if (item.length > 0) {
              item[0].value = JSON.stringify(existingNotes);
              item[0].updated_at = new Date();
            } else {
              realm.create('StorageItem', {
                key: 'BACKUP_NOTES',
                value: JSON.stringify(existingNotes),
                createdAt: new Date(),
                updated_at: new Date(),
              });
            }
          });
          console.log('笔记已备份到MongoDB');
        } catch (storageError) {
          console.error('备份到MongoDB失败:', storageError);
        }
      } catch (storageError) {
        console.error('保存到本地存储失败:', storageError);
      }

      setIsLoading(false);
      showToast.success('导入Word文档成功（本地模式）');
    } catch (error) {
      console.error('本地导入失败:', error);
      setIsLoading(false);
      Alert.alert('错误', '本地导入失败: ' + (error.message || '未知错误'));
    }
  };

  // 优化的笔记项组件，使用memo避免不必要的重新渲染
  const NoteItem = memo(({ item, index, onPress, onLongPress, selectionMode: isSelectionMode = false, selected = false, commentCount = 0 }) => {
    const renderContentPreview = () => {
      // summary 形态直接用写入侧生成的 previewText，避免为渲染预览而读取正文；
      // 老形态回退到实时剥离 markdown（行为与改动前一致）
      const previewText = getItemPreviewText(item);
      if (!previewText) {return null;}
      return (
        <Text
          style={styles.noteSnippet}
          numberOfLines={3}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          testID={`noteItem.snippet.${item._id || item.id}`}
        >
          {previewText}
        </Text>
      );
    };
    // 防止item为null或undefined
    if (!item) {
      return null;
    }

    // 根据笔记类型渲染不同的封面
    const renderCover = () => {
      // 只打印关键信息，避免日志过长
      console.log('渲染封面，笔记信息:', {
        id: item._id || item.id,
        type: item.type,
        noteType: item.noteType,
        title: item.title,
        hasContent: itemHasContent(item),
        hasStrokeData: itemHasStrokeData(item),
        hasPages: itemHasPages(item),
      });

      // 安全地获取内容（兼容 summary 形态与循环引用），仅在需要做类型判断时使用
      let content = '';
      try {
        content = getItemContentLikeText(item);
      } catch (error) {
        console.warn('处理笔记内容失败:', error);
        content = '';
      }

      // 检查文件类型 - 优先使用 type 和 file_type 字段，而不是文件扩展名
      const type = (item.type || '').toString().toLowerCase().trim();
      const fileType = (item.file_type || '').toString().toLowerCase().trim();
      const originalType = (item.original_type || '').toString().toLowerCase().trim();
      const fileName = (item.file_name || '').toString().toLowerCase().trim();
      const originalFileName = (item.original_file_name || '').toString().toLowerCase().trim();
      const fileUri = (item.file_uri || '').toString().toLowerCase().trim();
      const noteType = (item.noteType || '').toString().toLowerCase().trim();

      console.log('封面类型检测:', {
        type,
        fileType,
        originalType,
        noteType,
        fileName,
        originalFileName,
        isConverted: item.is_converted,
      });

      // 优先检查原始类型（针对转换后的文档）
      // 检查是否是Word文件（包括转换后的）
      if (
        type === 'word' ||
        fileType === 'word' ||
        originalType === 'word' ||
        (originalFileName && (originalFileName.endsWith('.docx') || originalFileName.endsWith('.doc'))) ||
        (!item.is_converted && fileName && (fileName.endsWith('.docx') || fileName.endsWith('.doc'))) ||
        content.includes('导入的word文件')
      ) {
        // Word封面 - 使用蓝色背景
        return (
          <View style={[styles.coverContainer, styles.wordBackground]}>
            <Icon name="document" size={30} color="#1976D2" />
            <Text style={{ color: '#1976D2', fontSize: 12, marginTop: 4 }}>Word</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#1976D2' }]} />
          </View>
        );
      }
      // 检查是否是PPT/PPTX（包括转换后的）
      else if (
        type === 'ppt' || type === 'pptx' ||
        fileType === 'ppt' || fileType === 'pptx' ||
        originalType === 'ppt' || originalType === 'pptx' ||
        (originalFileName && (originalFileName.endsWith('.ppt') || originalFileName.endsWith('.pptx'))) ||
        (!item.is_converted && fileName && (fileName.endsWith('.ppt') || fileName.endsWith('.pptx'))) ||
        content.includes('导入的ppt文件') || content.includes('导入的pptx文件')
      ) {
        return (
          <View style={[styles.coverContainer, styles.pptBackground]}>
            <Icon name="easel" size={30} color="#FF7043" />
            <Text style={{ color: '#FF7043', fontSize: 12, marginTop: 4 }}>PPT</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#FF7043' }]} />
          </View>
        );
      }
      // 检查是否是原生PDF文件（非转换的）
      else if (
        (type === 'pdf' || fileType === 'pdf' || noteType === 'pdf') &&
        !item.is_converted && // 不是转换后的文档
        (fileName.endsWith('.pdf') || fileUri.endsWith('.pdf'))
      ) {
        // PDF封面 - 使用红色背景
        return (
          <View style={[styles.coverContainer, styles.pdfBackground]}>
            <Icon name="document-text" size={30} color="#E53935" />
            <Text style={{ color: '#E53935', fontSize: 12, marginTop: 4 }}>PDF</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#E53935' }]} />
          </View>
        );
      }
      // 检查是否是图片
      else if (
        item.type === 'image' ||
        (item.file_name && (
          item.file_name.toLowerCase().endsWith('.jpg') ||
          item.file_name.toLowerCase().endsWith('.jpeg') ||
          item.file_name.toLowerCase().endsWith('.png') ||
          item.file_name.toLowerCase().endsWith('.gif')
        ))
      ) {
        // 图片封面 - 使用纯色背景
        return (
          <View style={[styles.coverContainer, styles.imageBackground]}>
            <Icon name="image" size={30} color="#4CAF50" />
            <Text style={{ color: '#4CAF50', fontSize: 12, marginTop: 4 }}>图片</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#4CAF50' }]} />
          </View>
        );
      }
      // 检查是否是Markdown/TXT
      else if (
        fileType === 'markdown' || type === 'markdown' ||
        (item.file_name && (item.file_name.toLowerCase().endsWith('.md') || item.file_name.toLowerCase().endsWith('.markdown') || item.file_name.toLowerCase().endsWith('.txt')))
      ) {
        return (
          <View style={[styles.coverContainer, styles.markdownBackground]}>
            <Icon name="code-slash" size={30} color="#455A64" />
            <Text style={{ color: '#455A64', fontSize: 12, marginTop: 4 }}>Markdown</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#455A64' }]} />
          </View>
        );
      }
      // 检查是否是卡片笔记
      else if (item.type === 'card' || item.noteType === 'card') {
        console.log('HomeScreen: 渲染卡片笔记封面，数据:', {
          type: item.type,
          noteType: item.noteType,
          title: item.title,
          id: item._id || item.id,
        });
        // 卡片笔记封面 - 使用纯色背景
        return (
          <View style={[styles.coverContainer, styles.cardBackground]}>
            <Icon name="card" size={30} color="#FF9800" />
            <Text style={{ color: '#FF9800', fontSize: 12, marginTop: 4 }}>卡片</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#FF9800' }]} />
          </View>
        );
      }
      // 检查是否是画布
      else if (item.type === 'canvas') {
        console.log('HomeScreen: 渲染画布封面，数据:', {
          type: item.type,
          title: item.title,
          canvasStyle: item.canvasStyle,
          id: item._id || item.id,
        });
        // 画布封面 - 使用纯色背景
        return (
          <View style={[styles.coverContainer, styles.canvasBackground]}>
            <Icon name="brush" size={30} color="#9C27B0" />
            <Text style={{ color: '#9C27B0', fontSize: 12, marginTop: 4 }}>画布</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#9C27B0' }]} />
          </View>
        );
      }

      // 默认文本笔记封面
      else {
        console.log('handleFilePress - 进入默认文本笔记分支:', item); // 添加默认分支日志
        return (
          <View style={[styles.coverContainer, styles.textBackground]}>
            <Icon name="document-text-outline" size={30} color="#2196F3" />
            <Text style={{ color: '#2196F3', fontSize: 12, marginTop: 4 }}>笔记</Text>
            <View style={[styles.fileTypeIndicator, { backgroundColor: '#2196F3' }]} />
          </View>
        );
      }
    };

    // 格式化日期显示
    const formatDate = (dateString) => {
      if (!dateString) {return '未知日期';}

      try {
        const date = new Date(dateString);

        // 检查日期是否有效
        if (isNaN(date.getTime())) {
          // 尝试解析自定义格式 (如 "2023/4/21 08:14 PM")
          const parts = dateString.split(' ');
          if (parts.length >= 2) {
            const dateParts = parts[0].split('/');
            if (dateParts.length === 3) {
              return `${dateParts[0]}/${dateParts[1]}/${dateParts[2]} ${parts[1]}`;
            }
          }
          return dateString; // 返回原始字符串
        }

        // 格式化为 "YYYY/M/D HH:MM"（24 小时制，避免中文界面出现 AM/PM）
        const year = date.getFullYear();
        const month = date.getMonth() + 1;
        const day = date.getDate();
        const hours = date.getHours();
        const minutes = date.getMinutes();
        const formattedHours = hours.toString().padStart(2, '0');

        return `${year}/${month}/${day} ${formattedHours}:${minutes.toString().padStart(2, '0')}`;
      } catch (error) {
        console.error('日期格式化错误:', error);
        return dateString; // 出错时返回原始字符串
      }
    };



    // 统一使用外层计算的响应式列宽，2–6 列随屏幕宽度变化
    if (item?.__placeholder) {
      return (
        <View
          style={[
            styles.noteItemPlaceholder,
            {
              width: gridItemWidth,
            },
          ]}
          pointerEvents="none"
        />
      );
    }

    return (
      <View
        style={[
          styles.noteItem,
          {
            width: gridItemWidth,
            backgroundColor: colors.card,
          },
          selected && {
            borderColor: colors.primary,
            borderWidth: 2,
          },
        ]}
      >
        <TouchableOpacity
          style={styles.coverTouchable}
          onPress={onPress}
          onLongPress={onLongPress}
          activeOpacity={0.7}
          testID={`noteItem.touchable.${item._id || item.id}`}
          accessibilityRole="button"
          accessibilityLabel={`笔记：${item.title || item.name || '未命名笔记'}`}
          accessibilityHint="长按打开笔记操作面板"
          accessibilityState={isSelectionMode ? { selected } : undefined}
        >
          {renderCover()}

          {isSelectionMode ? (
            <View
              style={[
                styles.selectionBadge,
                {
                  backgroundColor: selected
                    ? colors.primary
                    : 'rgba(255,255,255,0.92)',
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
              testID={`state.noteItem.selected.${selected ? 'true' : 'false'}.${item._id || item.id}`}
            >
              {selected ? (
                <Icon name="checkmark" size={16} color="#FFFFFF" />
              ) : null}
            </View>
          ) : null}

          <View style={styles.noteTitleRow}>
            <Text
              style={[styles.noteTitle, { color: colors.text }]}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            >
              {item.title || item.name || (item.file_name ? item.file_name.split('.')[0] : '未命名笔记')}
            </Text>
            {item.is_favorite ? (
              <Icon
                name="star"
                size={14}
                color="#F59E0B"
                testID={`state.noteItem.favorite.${item._id || item.id}`}
              />
            ) : null}
          </View>

          {renderContentPreview()}

          <View style={styles.noteFooter}>
            <View style={styles.noteMetaRow}>
              {item.is_encrypted === true ? (
                <View
                  style={[
                    styles.syncBadge,
                    {
                      backgroundColor: item.isEncryptionLocked
                        ? 'rgba(180,83,9,0.16)'
                        : 'rgba(37,99,235,0.12)',
                    },
                  ]}
                  testID={`state.noteItem.encrypted.${item._id || item.id}`}
                >
                  <Icon
                    name={
                      item.isEncryptionLocked
                        ? 'lock-closed-outline'
                        : 'lock-closed'
                    }
                    size={11}
                    color={
                      item.isEncryptionLocked
                        ? colors.warning || '#B45309'
                        : colors.primary
                    }
                  />
                  <Text
                    style={[
                      styles.syncBadgeText,
                      {
                        color: item.isEncryptionLocked
                          ? colors.warning || '#B45309'
                          : colors.primary,
                      },
                    ]}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  >
                    {item.isEncryptionLocked ? '待解锁' : '加密'}
                  </Text>
                </View>
              ) : null}
              {item.is_synced === false ? (
                <View
                  style={styles.syncBadge}
                  testID={`state.noteItem.sync.pending.${item._id || item.id}`}
                >
                  <Icon
                    name="cloud-offline-outline"
                    size={11}
                    color={colors.warning || '#B45309'}
                  />
                  <Text
                    style={[
                      styles.syncBadgeText,
                      { color: colors.warning || '#B45309' },
                    ]}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  >
                    未同步
                  </Text>
                </View>
              ) : null}
              <Text
                style={[styles.noteDate, { color: colors.textSecondary }]}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
              >
                {formatDate(item.updatedAt || item.updated_at)}
              </Text>
              {commentCount > 0 ? (
                <View
                  style={styles.commentBadge}
                  testID={`state.noteItem.comments.${item._id || item.id}`}
                >
                  <Icon
                    name="comment"
                    size={10}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.commentBadgeText,
                      { color: colors.textSecondary },
                    ]}
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
                  >
                    {commentCount > 99 ? '99+' : String(commentCount)}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.actionButtons}>
              <TouchableOpacity
                onPress={(e) => {
                  e.stopPropagation();
                  handleRenameNote(item);
                }}
                style={[styles.actionButton, { backgroundColor: 'rgba(33, 150, 243, 0.1)' }]}
                hitSlop={{ top: 10, right: 5, bottom: 10, left: 5 }}
                testID={`noteItem.action.rename.${item._id || item.id}`}
                accessibilityRole="button"
                accessibilityLabel={`重命名笔记：${item.title || item.name || '未命名笔记'}`}
              >
                <Icon name="create-outline" size={16} color={colors.primary} />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={(e) => {
                  e.stopPropagation();
                  handleExportNote(item);
                }}
                style={[styles.actionButton, { backgroundColor: 'rgba(76, 175, 80, 0.1)' }]}
                hitSlop={{ top: 10, right: 5, bottom: 10, left: 5 }}
                testID={`noteItem.action.export.${item._id || item.id}`}
                accessibilityRole="button"
                accessibilityLabel={`导出或分享笔记：${item.title || item.name || '未命名笔记'}`}
              >
                <Icon name="share-outline" size={16} color="#4CAF50" />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={(e) => {
                  e.stopPropagation();
                  handleDeleteNote(item._id || item.id);
                }}
                style={[styles.actionButton, { backgroundColor: 'rgba(229, 57, 53, 0.1)' }]}
                hitSlop={{ top: 10, right: 5, bottom: 10, left: 5 }}
                testID={`noteItem.action.delete.${item._id || item.id}`}
                accessibilityRole="button"
                accessibilityLabel={`删除笔记：${item.title || item.name || '未命名笔记'}`}
              >
                <Icon name="trash-outline" size={16} color="#E53935" />
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </View>
    );
  }, (prevProps, nextProps) => {
    // 自定义比较函数，只有关键属性变化时才重新渲染
    return (
      prevProps.item?._id === nextProps.item?._id &&
      prevProps.item?.id === nextProps.item?.id &&
      prevProps.item?.title === nextProps.item?.title &&
      prevProps.item?.updated_at === nextProps.item?.updated_at &&
      prevProps.item?.is_favorite === nextProps.item?.is_favorite &&
      prevProps.item?.is_archived === nextProps.item?.is_archived &&
      prevProps.selectionMode === nextProps.selectionMode &&
      prevProps.selected === nextProps.selected
    );
  });

  // 处理笔记重命名 - 优化为立即响应
  const handleRenameNote = (note) => {
    // 防止note为null或undefined
    if (!note) {
      console.warn('handleRenameNote收到无效的note:', note);
      return;
    }

    console.log('重命名笔记:', note);

    // 确保笔记有ID
    if (!note._id && !note.id) {
      console.warn('笔记没有有效的ID:', note);
      Alert.alert('错误', '无法重命名笔记：ID无效');
      return;
    }

    // 使用平台兼容的方式获取用户输入
    if (Platform.OS === 'ios') {
      // iOS 使用 Alert.prompt
      Alert.prompt(
        '重命名笔记',
        '请输入新的名称',
        [
          {
            text: '取消',
            style: 'cancel',
          },
          {
            text: '确定',
            onPress: (newTitle) => {
              if (newTitle && newTitle.trim()) {
                // 在iOS上，Alert.prompt关闭后才会执行这个回调
                // 所以我们可以直接调用updateNoteTitle
                updateNoteTitle(note, newTitle.trim());
              }
            },
          },
        ],
        'plain-text',
        note.title || ''
      );
    } else {
      // Android 使用自定义对话框
      // 保存要重命名的笔记引用
      setNoteToRename(note);
      // 显示对话框
      setRenameDialogVisible(true);
    }
  };

  // 更新笔记标题的辅助函数 - 立即更新UI，后台执行数据操作
  // 异步：列表项可能是轻量 summary，重命名前需要按 id 取回完整笔记
  const updateNoteTitle = async (note, newTitle) => {
    try {
      console.log('更新笔记标题:', newTitle);

      // 安全地获取ID
      const noteId = note._id || note.id;
      if (!noteId) {
        console.error('无法获取笔记ID:', note);
        Alert.alert('错误', '无法重命名笔记：ID无效');
        return false;
      }

      // summary 形态（content 为 undefined）不含正文/页面数据：先按 id 取回完整笔记，
      // 避免把 summary 直接塞进只应持有完整 Note 的 Redux（后续读取会缺正文）。
      // 取回失败时退回 summary，行为与改动前一致（updateNote thunk 完成后仍会回填完整对象）。
      let baseNote = note;
      if (note.content === undefined) {
        const fullNote = await resolveFullNote(note, notesApi.getById);
        if (fullNote) {
          baseNote = fullNote;
        }
      }

      // 创建更新后的笔记对象
      const updatedNote = {
        ...baseNote,
        title: newTitle,
        updated_at: new Date(),
      };

      // 确保笔记同时有id和_id字段
      if (note._id && !updatedNote.id) {
        updatedNote.id = note._id;
      }
      if (note.id && !updatedNote._id) {
        updatedNote._id = note.id;
      }

      // 1. 立即更新Redux状态，确保UI立即响应
      dispatch(updateNote({
        id: noteId,
        noteData: updatedNote,
      }));

      // 2. 立即关闭对话框
      if (Platform.OS === 'android') {
        setRenameDialogVisible(false);
      }

      // 3. 立即显示成功消息（可选，如果想要更快的体验可以移除）
      // Alert.alert('成功', '重命名成功');

      // 4. 在后台异步执行数据库操作，完全不阻塞UI
      requestAnimationFrame(() => {
        // 强制刷新笔记列表，确保UI立即更新
        const updatedNotesList = notes.map(n => {
          const currentId = n._id || n.id;
          return currentId === noteId ? updatedNote : n;
        });
        setNotes([...updatedNotesList]);

        // 在后台尝试更新数据库
        setTimeout(() => {
          notesApi.updateNote(noteId, updatedNote)
            .then((result) => {
              console.log('笔记已在后台通过API更新:', result);
              // 静默处理，不打扰用户
            })
            .catch(error => {
              console.error('后台更新数据库失败，回滚标题:', error);
              // AUD-A-013：重命名不能只改 UI。落库失败时回滚列表并明确提示，
              // 否则重启后标题会神秘恢复旧值。
              dispatch(updateNote({
                id: noteId,
                noteData: baseNote,
              }));
              setNotes(prevNotes => prevNotes.map(item => {
                const itemId = item._id || item.id;
                return itemId === noteId ? baseNote : item;
              }));
              Alert.alert('重命名失败', '标题未能保存，请检查存储空间后重试');
            });
        }, 100); // 稍微延迟以确保UI更新优先
      });

      return true; // 返回成功，允许调用者立即继续
    } catch (error) {
      console.error('重命名笔记失败:', error);
      // 只在真正的错误情况下显示警告
      Alert.alert('错误', '重命名失败: ' + (error.message || '未知错误'));
      return false;
    }
  };

  // 处理文本笔记打印（NA-DATA-11）：按 id 延迟加载正文，再交系统打印面板；
  // Android 可在面板内「另存为 PDF」，iOS 走 AirPrint/系统分享。
  const handlePrintNote = async note => {
    if (!note) {
      return;
    }
    try {
      const content = await resolveItemContent(note, notesApi.getById);
      await printNote(note, content);
    } catch (error) {
      console.error('打印笔记失败:', error);
      Alert.alert('打印失败', error?.message || '请稍后重试');
    }
  };

  // 处理笔记导出/分享
  const handleExportNote = (note) => {
    Alert.alert(
      '导出/分享',
      '选择操作',
      [
        {
          text: '导出到设备',
          onPress: async () => {
            try {
              // 文件类型笔记直接复制原文件
              if (note.file_uri) {
                const RNFS = require('react-native-fs');
                const fileName = note.title || '导出文件';
                const destPath = `${RNFS.DownloadDirectoryPath}/${fileName}${getFileExtension(note.file_uri)}`;

                await RNFS.copyFile(note.file_uri, destPath);
                showToast.success(`文件已导出到: ${destPath}`);
                return;
              }

              const exportTextNote = async (format) => {
                try {
                  const RNFS = require('react-native-fs');
                  const fileName = buildExportFileName(note, format);
                  const destPath = `${RNFS.DownloadDirectoryPath}/${fileName}`;
                  // 导出前按 id 延迟加载正文：summary 形态没有 content，
                  // 失败回退空串，绝不阻断导出流程（里程碑 5.1）
                  const rawContent = await resolveItemContent(note, notesApi.getById);
                  const content = formatNoteContent(note, rawContent, format);
                  await RNFS.writeFile(destPath, content, 'utf8');
                  showToast.success(`笔记已导出到: ${destPath}`);
                } catch (error) {
                  console.error('导出笔记失败:', error);
                  Alert.alert('错误', '导出失败，请稍后重试');
                }
              };

              Alert.alert('导出格式', '选择文件格式', [
                {
                  text: 'Markdown (.md)',
                  onPress: () => exportTextNote('md'),
                },
                {
                  text: '纯文本 (.txt)',
                  onPress: () => exportTextNote('txt'),
                },
                {
                  // NA-DATA-07：导出服务早已支持 HTML，这里补上入口。
                  text: '网页 (.html)',
                  onPress: () => exportTextNote('html'),
                },
                {
                  text: '取消',
                  style: 'cancel',
                },
              ]);
            } catch (error) {
              console.error('导出笔记失败:', error);
              Alert.alert('错误', '导出失败，请稍后重试');
            }
          },
        },
        {
          text: '分享',
          onPress: async () => {
            // AUD-A-013：不再提示「即将推出」，文本/文件笔记都走系统分享面板。
            try {
              const RNShare = require('react-native-share').default;
              if (note.file_uri) {
                await RNShare.open({
                  title: note.title || '分享文件',
                  url: note.file_uri,
                  failOnCancel: false,
                });
                return;
              }
              const content = await resolveItemContent(note, notesApi.getById);
              await RNShare.open({
                title: note.title || '分享笔记',
                message: `${note.title || '笔记'}\n\n${content || ''}`,
                failOnCancel: false,
              });
            } catch (error) {
              console.error('分享笔记失败:', error);
              Alert.alert('分享失败', error.message || '请稍后重试');
            }
          },
        },
        {
          text: '取消',
          style: 'cancel',
        },
      ]
    );
  };

  // 获取文件扩展名
  const getFileExtension = (uri) => {
    if (!uri) {return '';}
    const parts = uri.split('.');
    return parts.length > 1 ? `.${parts[parts.length - 1]}` : '';
  };

  // 处理笔记删除
  const handleDeleteNote = async (noteId) => {
    try {
      // 安全地获取ID，处理可能的undefined或对象
      let id = noteId;

      // 如果ID是undefined，尝试从当前选中的笔记中获取
      if (id === undefined) {
        console.warn('删除笔记时ID为undefined，尝试从当前选中的笔记中获取');
        return;
      }

      // 如果ID是对象，尝试获取_id或id属性
      if (typeof id === 'object' && id !== null) {
        id = id._id || id.id;
        if (!id) {
          console.error('无法从对象中获取有效的ID:', noteId);
          Alert.alert('错误', '无法删除笔记：ID无效');
          return;
        }
      }

      // 确保ID是字符串
      id = String(id);

      Alert.alert(
        '确认删除',
        '笔记将移到「最近删除」，可在那里恢复或彻底删除。',
        [
          {
            text: '取消',
            style: 'cancel',
          },
          {
            text: '删除',
            style: 'destructive',
            onPress: async () => {
              try {
                // NA-UX-14：破坏性操作确认后给一次警告触觉。
                warningFeedback();
                // 只走 Redux thunk：它内部已经调用 notesApi.deleteNote（本地软删 +
                // 入离线队列 + 服务端删除）。以前这里再调用一次 API，失败还被静默吞掉。
                await dispatch(deleteNote(id)).unwrap();
                setNotes(previous =>
                  previous.filter(note => String(note._id || note.id) !== id),
                );
                showToast.success('笔记已移到最近删除');
              } catch (deleteError) {
                showToast.error(
                  (deleteError && deleteError.message) || '删除笔记失败，请重试',
                );
              }
            },
          },
        ]
      );
    } catch (error) {
      console.error('删除笔记失败:', error);
      Alert.alert('错误', '删除失败，请稍后重试');
    }
  };

  // 收藏 / 归档 / 置顶：统一走 notesApi.updateNote（经 updateNote thunk 同步 Redux 实体），
  // 再即时更新首页本地列表；若更新后不再属于当前视图（如取消收藏）则移除。
  const handleToggleNoteFlag = async (note, field) => {
    const noteId = note && (note._id || note.id);
    if (!noteId) {
      showToast.error('操作失败：笔记 ID 无效');
      return;
    }

    setActionNote(null);
    const nextValue = note[field] !== true;

    try {
      const action = await dispatch(
        updateNote({ id: noteId, noteData: { [field]: nextValue } }),
      );
      if (!action || action.meta?.requestStatus === 'rejected') {
        throw new Error(
          (action && action.payload) || '笔记状态更新失败，请重试',
        );
      }

      setNotes(prev =>
        applyNoteFlagToList(prev, noteId, field, nextValue, listFilterRef.current),
      );

      showToast.success(
        nextValue
          ? `已${batchFlagLabel(field, true)}笔记`
          : `已${batchFlagLabel(field, false)}`,
      );
    } catch (error) {
      console.error('更新笔记状态失败:', error);
      showToast.error(error.message || '操作失败，请重试');
    }
  };

  const handleToggleFavorite = note =>
    handleToggleNoteFlag(note, 'is_favorite');
  const handleToggleArchive = note => handleToggleNoteFlag(note, 'is_archived');
  const handleTogglePin = note => handleToggleNoteFlag(note, 'is_pinned');

  // 长按「标签与分类」：摘要里没有 is_public / 完整标签列表，先按 id 读取 Realm 原文，
  // 避免保存时把公开状态或标签覆盖成默认值。
  const handleOrganizeNote = async note => {
    const noteId = note && (note._id || note.id);
    if (!noteId) {
      showToast.error('操作失败：笔记 ID 无效');
      return;
    }
    setActionNote(null);
    try {
      const realm = await realmService.getRealm();
      const fresh = realm.objectForPrimaryKey('Note', String(noteId));
      if (!fresh) {
        showToast.error('笔记不存在或已被删除');
        return;
      }
      setOrganizeNote({
        _id: fresh._id || noteId,
        title: fresh.title || note.title || '',
        tags: Array.from(fresh.tags || []),
        category_id: fresh.category_id || null,
        is_public: fresh.is_public === true,
        is_encrypted: fresh.is_encrypted === true,
      });
    } catch (error) {
      console.error('读取笔记组织信息失败:', error);
      showToast.error('读取笔记信息失败，请重试');
    }
  };

  // 长按「创建副本」：摘要不含正文，必须按 id 读取完整笔记；只复制正文型笔记。
  const handleDuplicateNote = async note => {
    const noteId = note && (note._id || note.id);
    if (!noteId) {
      showToast.error('复制失败：笔记 ID 无效');
      return;
    }
    setActionNote(null);
    try {
      const realm = await realmService.getRealm();
      const source = realm.objectForPrimaryKey('Note', String(noteId));
      if (!source) {
        showToast.error('笔记不存在或已被删除');
        return;
      }
      const created = await duplicateTextNote(source);
      if (created.note) {
        dispatch(addNote(created.note));
      }
      showToast.success(`已创建「${created.title}」`);
      if (loadNotesRef.current) {
        await loadNotesRef.current();
      }
    } catch (error) {
      console.error('复制笔记失败:', error);
      showToast.error(error.message || '复制笔记失败，请重试');
    }
  };

  // 长按「查看信息」：只读展示，不触发任何写入。
  const handleShowNoteInfo = note => {
    setActionNote(null);
    const noteId = note && (note._id || note.id);
    const formatTime = value => {
      if (!value) {
        return '未知';
      }
      const date = value instanceof Date ? value : new Date(value);
      return Number.isNaN(date.getTime()) ? '未知' : date.toLocaleString('zh-CN');
    };
    const noteType = note?.type || note?.noteType || note?.note_type || 'text';
    const syncText =
      note?.is_synced === false
        ? `仅本地${note?.syncStatus === 'pending' ? '（待同步）' : ''}`
        : '已同步';
    Alert.alert(
      '笔记信息',
      [
        `标题：${note?.title || '未命名笔记'}`,
        `类型：${noteType}`,
        `创建：${formatTime(note?.created_at || note?.createdAt)}`,
        `更新：${formatTime(note?.updated_at || note?.updatedAt)}`,
        `状态：${syncText}`,
        `ID：${noteId || '未知'}`,
      ].join('\n'),
    );
  };

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setFullViewSelection(false);
    selectionAnchorRef.current = null;
  }, []);

  const enterSelectionMode = useCallback(() => {
    setActionNote(null);
    setSelectionMode(true);
    setSelectedIds(new Set());
    setFullViewSelection(false);
    selectionAnchorRef.current = null;
  }, []);

  const handleToggleSelect = useCallback(noteId => {
    const id = String(noteId);
    // 点击即更新连选锚点；长按另一张卡片时从锚点到目标整段选中。
    selectionAnchorRef.current = id;
    setSelectedIds(prev => toggleSelectedId(prev, noteId));
  }, []);

  // 首尾连选（NA-HOME-13）：长按卡片时把锚点到目标之间整段并入选择。
  const handleRangeSelect = useCallback(
    noteId => {
      const id = String(noteId);
      const anchor = selectionAnchorRef.current;
      if (!anchor) {
        selectionAnchorRef.current = id;
        setSelectedIds(prev => new Set(prev).add(id));
        return;
      }
      const range = selectRangeIds(notes, anchor, id);
      if (range.size === 0) {
        // 目标或锚点已不在当前已加载页时退化为「只选中目标」，不做出错误区间。
        selectionAnchorRef.current = id;
        setSelectedIds(prev => new Set(prev).add(id));
        return;
      }
      setSelectedIds(prev => {
        const next = new Set(prev);
        range.forEach(rangeId => next.add(rangeId));
        return next;
      });
      selectionAnchorRef.current = id;
    },
    [notes],
  );

  const handleSelectAll = useCallback(() => {
    setFullViewSelection(false);
    setSelectedIds(selectAllIds(notes));
  }, [notes]);

  // 全选整个当前视图（跨页，NA-HOME-13）：按当前视图/分类/标签重新查询全部 id。
  const handleSelectAllInView = useCallback(async () => {
    if (selectAllBusy || batchBusy) {
      return;
    }
    setSelectAllBusy(true);
    try {
      const all = await getNoteSummariesFromOfflineStorage({
        ...listFilterToQueryOptions(listFilterRef.current),
        ...(categoryFilterRef.current
          ? { category_id: categoryFilterRef.current }
          : {}),
        ...(tagFilterRef.current ? { tags: [tagFilterRef.current] } : {}),
      });
      const ids = collectSelectableIds(all);
      if (ids.size === 0) {
        showToast.info('当前视图没有可选择的笔记');
        return;
      }
      setFullViewSelection(true);
      setSelectedIds(ids);
      showToast.success(`已选择当前视图 ${ids.size} 条笔记`);
    } catch (error) {
      console.error('全选当前视图失败:', error);
      showToast.error(error.message || '全选失败，请重试');
    } finally {
      setSelectAllBusy(false);
    }
  }, [batchBusy, selectAllBusy]);

  const handleClearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setFullViewSelection(false);
    selectionAnchorRef.current = null;
  }, []);

  // 列表数据变化后只保留仍在当前列表中的选择，避免批量操作命中已删除/已移出视图的笔记。
  // 跨页全选时不能按已加载页裁剪，否则未加载页的选择会被清掉。
  useEffect(() => {
    if (!selectionMode || fullViewSelection) {
      return;
    }
    setSelectedIds(prev => {
      const next = pruneSelectedIds(prev, notes);
      const prevList = listSelectedIds(prev);
      const nextList = listSelectedIds(next);
      if (
        prevList.length === nextList.length &&
        nextList.every(id => prev.has(id))
      ) {
        return prev;
      }
      return next;
    });
  }, [notes, selectionMode, fullViewSelection]);

  const handleBatchFlag = useCallback(
    async field => {
      const ids = listSelectedIds(selectedIds);
      if (ids.length === 0 || batchBusy) {
        return;
      }

      // NA-HOME-12：双向语义——选中项全部已置位时批量取消，否则统一置位。
      // 跨页全选只能确认「已加载页」的置位状态，为安全起见一律置位，不做批量取消。
      const targetValue = fullViewSelection
        ? true
        : resolveBatchFlagTarget(notes, ids, field);
      const label = batchFlagLabel(field, targetValue);

      setBatchBusy(true);
      try {
        const results = await Promise.all(
          ids.map(id =>
            dispatch(
              updateNote({ id, noteData: { [field]: targetValue } }),
            ),
          ),
        );
        // 只把成功的 id 应用到本地列表；失败项保持原值，不再「先改后报错」。
        const { succeeded, failed } = splitBatchFlagResults(ids, results);

        if (succeeded.length > 0) {
          setNotes(prev =>
            succeeded.reduce(
              (list, id) =>
                applyNoteFlagToList(
                  list,
                  id,
                  field,
                  targetValue,
                  listFilterRef.current,
                ),
              prev,
            ),
          );
        }

        if (failed.length > 0) {
          showToast.error(`${label}完成，${failed.length} 条失败，请重试`);
        } else {
          showToast.success(`已${label} ${ids.length} 条笔记`);
        }
        // NA-UX-14：有成功项就给一次轻触反馈；全部失败只提示，不振动。
        if (succeeded.length > 0) {
          lightFeedback();
        }
        // 全部失败时保留选择，方便用户直接重试；有成功项时退出批量模式。
        if (succeeded.length > 0) {
          exitSelectionMode();
        }
      } catch (error) {
        console.error('批量更新笔记状态失败:', error);
        showToast.error(error.message || '批量操作失败，请重试');
      } finally {
        setBatchBusy(false);
      }
    },
    [batchBusy, dispatch, exitSelectionMode, fullViewSelection, notes, selectedIds],
  );

  // 批量标签（NA-HOME-19）：追加保留每条笔记原有标签，移除只删所选标签；
  // 与批量收藏一样逐条走 updateNote，失败项不回写本地列表。
  const handleBatchTags = useCallback(
    async ({ tagNames, mode }) => {
      const ids = listSelectedIds(selectedIds);
      const tagsToApply = Array.from(
        new Set(
          (Array.isArray(tagNames) ? tagNames : [])
            .map(name => String(name == null ? '' : name).trim())
            .filter(Boolean),
        ),
      );
      if (ids.length === 0 || tagsToApply.length === 0 || batchBusy) {
        return;
      }

      const targets = new Map(
        notes.map(note => [String(note._id || note.id), note]),
      );
      // 跨页选择时摘要可能不在当前页；按 id 读取 Realm 原文，避免把未加载笔记的原有标签清空。
      try {
        const realm = await realmService.getRealm();
        ids.forEach(id => {
          const fresh = realm.objectForPrimaryKey('Note', String(id));
          if (fresh) {
            targets.set(String(id), {
              tags: Array.from(fresh.tags || []),
            });
          }
        });
      } catch (realmError) {
        console.warn('批量标签读取笔记失败，回退已加载摘要:', realmError);
      }
      const applyTags = currentTags => {
        const existing = Array.from(currentTags || [])
          .map(name => String(name == null ? '' : name).trim())
          .filter(Boolean);
        if (mode === 'remove') {
          return existing.filter(name => !tagsToApply.includes(name));
        }
        return Array.from(new Set([...existing, ...tagsToApply]));
      };

      setBatchTagModalVisible(false);
      setBatchBusy(true);
      try {
        const results = await Promise.all(
          ids.map(id => {
            const target = targets.get(String(id));
            return dispatch(
              updateNote({
                id,
                noteData: { tags: applyTags(target && target.tags) },
              }),
            );
          }),
        );
        const succeededIds = new Set(
          ids.filter(
            (id, index) =>
              results[index] && results[index].meta?.requestStatus !== 'rejected',
          ),
        );
        setNotes(prev =>
          prev.map(note => {
            const noteId = String(note._id || note.id);
            return succeededIds.has(noteId)
              ? { ...note, tags: applyTags(note.tags) }
              : note;
          }),
        );

        const failed = ids.length - succeededIds.size;
        const verb = mode === 'remove' ? '移除' : '添加';
        if (failed > 0) {
          showToast.error(
            `${verb}标签完成，${failed} 条失败，请重试`,
          );
        } else {
          showToast.success(
            `已为 ${ids.length} 条笔记${verb}标签「${tagsToApply.join('、')}」`,
          );
        }
        if (succeededIds.size > 0) {
          exitSelectionMode();
        }
      } catch (error) {
        console.error('批量更新标签失败:', error);
        showToast.error(error.message || '批量标签操作失败，请重试');
      } finally {
        setBatchBusy(false);
      }
    },
    [batchBusy, dispatch, exitSelectionMode, notes, selectedIds],
  );

  // 批量移动分类（NA-ORG-13）：统一写 category_id；选「无分类」时显式写 null，
  // noteUplink 会把 null 上行，避免下次同步把旧分类写回来。
  const handleBatchCategories = useCallback(
    async ({ categoryId, categoryName }) => {
      const ids = listSelectedIds(selectedIds);
      const nextCategoryId =
        categoryId == null || String(categoryId) === '' ? null : String(categoryId);
      if (ids.length === 0 || batchBusy) {
        return;
      }

      setBatchCategoryModalVisible(false);
      setBatchBusy(true);
      try {
        const results = await Promise.all(
          ids.map(id =>
            dispatch(
              updateNote({
                id,
                noteData: { category_id: nextCategoryId },
              }),
            ),
          ),
        );
        const succeededIds = new Set(
          ids.filter(
            (id, index) =>
              results[index] && results[index].meta?.requestStatus !== 'rejected',
          ),
        );
        setNotes(prev =>
          prev.map(note => {
            const noteId = String(note._id || note.id);
            return succeededIds.has(noteId)
              ? { ...note, category_id: nextCategoryId }
              : note;
          }),
        );

        const failed = ids.length - succeededIds.size;
        if (failed > 0) {
          showToast.error(`移动分类完成，${failed} 条失败，请重试`);
        } else if (nextCategoryId) {
          showToast.success(
            `已将 ${ids.length} 条笔记移动到「${categoryName || '分类'}」`,
          );
        } else {
          showToast.success(`已将 ${ids.length} 条笔记移出分类`);
        }
        if (succeededIds.size > 0) {
          lightFeedback();
          exitSelectionMode();
        }
      } catch (error) {
        console.error('批量移动分类失败:', error);
        showToast.error(error.message || '批量移动分类失败，请重试');
      } finally {
        setBatchBusy(false);
      }
    },
    [batchBusy, dispatch, exitSelectionMode, selectedIds],
  );

  const handleBatchDelete = useCallback(() => {
    const ids = listSelectedIds(selectedIds);
    if (ids.length === 0 || batchBusy) {
      return;
    }

    Alert.alert(
      '删除笔记',
      `确定删除选中的 ${ids.length} 条笔记吗？可在「最近删除」中恢复。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            setBatchBusy(true);
            try {
              const results = await Promise.all(
                ids.map(id => dispatch(deleteNote(id))),
              );
              const failed = results.filter(
                action =>
                  !action || action.meta?.requestStatus === 'rejected',
              ).length;
              if (failed > 0) {
                showToast.error(`删除完成，${failed} 条失败，请重试`);
              } else {
                showToast.success(`已将 ${ids.length} 条笔记移到最近删除`);
              }
            } catch (error) {
              console.error('批量删除笔记失败:', error);
              showToast.error(error.message || '批量删除失败，请重试');
            } finally {
              setBatchBusy(false);
              exitSelectionMode();
            }
          },
        },
      ],
    );
  }, [batchBusy, dispatch, exitSelectionMode, selectedIds]);

  // NA-DATA-08：批量导出为 ZIP。正文按 id 从本地延迟读取，离线也能导出；
  // 单条失败不阻断其余笔记，汇总后提示失败数量。
  const handleBatchExport = useCallback(() => {
    const ids = listSelectedIds(selectedIds);
    if (ids.length === 0 || batchBusy || batchExporting) {
      return;
    }
    const noteById = new Map(
      (notes || []).map(note => [getNoteIdentity(note), note]),
    );
    const selectedNotes = ids
      .map(id => noteById.get(id))
      .filter(Boolean);
    if (selectedNotes.length === 0) {
      Alert.alert('无法导出', '未找到选中的笔记，请刷新列表后重试');
      return;
    }

    const runExport = async format => {
      setBatchExporting(true);
      try {
        const result = await exportNotesAsZip(selectedNotes, {
          format,
          resolveContent: note => resolveItemContent(note, notesApi.getById),
        });
        try {
          const RNShare = require('react-native-share').default;
          await RNShare.open({
            title: '导出笔记',
            url: `file://${result.path}`,
            type: 'application/zip',
            failOnCancel: false,
          });
          showToast.success(`已导出 ${result.count} 条笔记`);
        } catch (shareError) {
          // 系统分享不可用时仍告知落盘路径，避免用户以为导出失败。
          showToast.info(`已导出 ${result.count} 条笔记到 ${result.path}`);
        }
        if (result.failed.length > 0) {
          Alert.alert(
            '部分导出失败',
            `${result.failed.length} 条笔记读取正文失败，未打包进 ZIP。`,
          );
        }
      } catch (error) {
        console.error('批量导出失败:', error);
        Alert.alert('导出失败', error?.message || '请稍后重试');
      } finally {
        setBatchExporting(false);
      }
    };

    Alert.alert('批量导出', `已选 ${selectedNotes.length} 条笔记`, [
      {text: 'Markdown (.md)', onPress: () => runExport('md')},
      {text: '纯文本 (.txt)', onPress: () => runExport('txt')},
      {text: '网页 (.html)', onPress: () => runExport('html')},
      {text: '取消', style: 'cancel'},
    ]);
  }, [batchBusy, batchExporting, notes, selectedIds]);

  // 渲染空状态的欢迎界面
  const renderEmptyState = () => {
    if (smartView || tagFilter || categoryFilter) {
      const smartViewLabel = smartView
        ? (NOTE_SMART_VIEWS.find(view => view.id === smartView) || {}).label
        : '';
      const conditions = [];
      if (smartViewLabel) {
        conditions.push(`智能视图「${smartViewLabel}」`);
      }
      if (tagFilter) {
        conditions.push(`标签「${tagFilter}」`);
      }
      if (categoryFilter) {
        conditions.push('当前分类');
      }
      return (
        <View
          style={[styles.emptyContainer, { backgroundColor: colors.background }]}
          testID="state.home.emptyFilter.combined"
        >
          <Icon name="filter-list" size={72} color={colors.primary} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            没有符合条件的笔记
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            {`${conditions.join(' 与 ')}下没有笔记。`}
          </Text>
          <TouchableOpacity
            style={[styles.loadErrorRetryButton, { backgroundColor: colors.primary }]}
            onPress={() => {
              setSmartView(null);
              setTagFilter(null);
              clearCategoryFilter();
            }}
            accessibilityRole="button"
            accessibilityLabel="清除筛选条件"
            testID="action.home.clearFilters"
          >
            <Text style={[styles.loadErrorRetryText, { color: colors.onPrimary || '#FFFFFF' }]}>
              清除筛选
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (listFilter === 'favorite') {
      return (
        <View
          style={[styles.emptyContainer, { backgroundColor: colors.background }]}
          testID="state.home.emptyFilter.favorite"
        >
          <Icon name="star-outline" size={72} color="#F59E0B" />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            还没有收藏的笔记
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            长按任意笔记卡片，选择「收藏」即可在这里找到它。
          </Text>
        </View>
      );
    }

    if (listFilter === 'archived') {
      return (
        <View
          style={[styles.emptyContainer, { backgroundColor: colors.background }]}
          testID="state.home.emptyFilter.archived"
        >
          <Icon name="archive-outline" size={72} color={colors.primary} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            还没有归档的笔记
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            长按任意笔记卡片，选择「归档」即可把它收进这里。
          </Text>
        </View>
      );
    }

    if (listFilter === 'unsynced') {
      return (
        <View
          style={[styles.emptyContainer, { backgroundColor: colors.background }]}
          testID="state.home.emptyFilter.unsynced"
        >
          <Icon name="cloud-done-outline" size={72} color={colors.primary} />
          <Text style={[styles.emptyTitle, { color: colors.text }]}>
            没有待同步的笔记
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            当前未归档的笔记都已同步。离线新建或修改的笔记会出现在这里。
          </Text>
        </View>
      );
    }

    return (
    <View style={[styles.emptyContainer, { backgroundColor: colors.background }]}>
      <Icon name="document-text-outline" size={80} color={colors.primary} />
      <Text style={[styles.emptyTitle, { color: colors.text }]}>欢迎使用零屿笔记</Text>
      <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
        您还没有创建任何笔记，点击右下角的按钮开始创建吧！
      </Text>

      <View style={[styles.aiAssistantCard, { backgroundColor: colors.secondaryContainer || '#E8F5E9' }]}>
        <View style={styles.aiAssistantHeader}>
          <Icon name="bulb-outline" size={24} color={colors.secondary || '#388E3C'} />
          <Text style={[styles.aiAssistantTitle, { color: colors.text }]}>AI助手</Text>
        </View>
        <Text style={[styles.aiAssistantDesc, { color: colors.textSecondary }]}>
          使用我们的AI助手帮助您更高效地记录和整理笔记，提供智能建议和内容分析。
        </Text>
        <TouchableOpacity
          style={[styles.aiAssistantButton, { backgroundColor: colors.secondary || '#388E3C' }]}
          onPress={() => guardQuickNavigate('AIAssistant')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="体验 AI 助手"
          accessibilityState={{ disabled: isNavigatingQuickEntry }}
          testID="entry.ai"
        >
          <Text style={[styles.aiAssistantButtonText, { color: colors.onSecondary || '#FFFFFF' }]}>立即体验</Text>
          <Icon name="arrow-forward-outline" size={18} color={colors.onSecondary || '#FFFFFF'} />
        </TouchableOpacity>
      </View>

      <View style={[styles.aiAssistantCard, { backgroundColor: colors.secondaryContainer || '#E8F5E9', marginTop: 20 }]}>
        <View style={styles.aiAssistantHeader}>
          <Icon name="git-network-outline" size={24} color={colors.secondary || '#388E3C'} />
          <Text style={[styles.aiAssistantTitle, { color: colors.text }]}>知识图谱</Text>
        </View>
        <Text style={[styles.aiAssistantDesc, { color: colors.textSecondary }]}>
          通过知识图谱可视化您的笔记之间的关联，发现知识连接，构建个人知识网络。
        </Text>
        <TouchableOpacity
          style={[styles.aiAssistantButton, { backgroundColor: colors.secondary || '#388E3C' }]}
          onPress={() => guardQuickNavigate('KnowledgeGraph')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="查看知识图谱"
          accessibilityState={{ disabled: isNavigatingQuickEntry }}
          testID="entry.knowledgeGraph.home"
        >
          <Text style={[styles.aiAssistantButtonText, { color: colors.onSecondary || '#FFFFFF' }]}>查看图谱</Text>
          <Icon name="arrow-forward-outline" size={18} color={colors.onSecondary || '#FFFFFF'} />
        </TouchableOpacity>
      </View>
    </View>
    );
  };

  // 加载失败整页错误态（NA-HOME-03）：与「还没有笔记」空态明确区分。
  const renderLoadErrorState = () => (
    <View
      style={[styles.emptyContainer, { backgroundColor: colors.background }]}
      testID="state.home.loadError"
    >
      <Icon name="cloud-offline-outline" size={72} color={colors.error || '#DC2626'} />
      <Text style={[styles.emptyTitle, { color: colors.text }]}>笔记加载失败</Text>
      <Text
        style={[styles.emptySubtitle, { color: colors.textSecondary }]}
        testID="state.home.loadError.message"
      >
        {loadError}
      </Text>
      <TouchableOpacity
        style={[styles.loadErrorRetryButton, { backgroundColor: colors.primary }]}
        onPress={handleRetryLoad}
        accessibilityRole="button"
        accessibilityLabel="重试加载笔记"
        testID="action.home.retryLoad"
      >
        <Icon name="refresh" size={18} color={colors.onPrimary || '#FFFFFF'} />
        <Text style={[styles.loadErrorRetryText, { color: colors.onPrimary || '#FFFFFF' }]}>
          重试
        </Text>
      </TouchableOpacity>
    </View>
  );

  // 渲染加载指示器
  const renderLoader = () => {
    // NA-UX-11：首屏无数据加载由列表骨架承担（见下方 skeleton 分支），
    // 不再叠加全屏遮罩转圈；仅「已有列表数据时的刷新/导入」保留遮罩，
    // 避免导入等长任务期间用户重复操作。
    if (isLoading && !showListSkeleton) {
      return (
        <View style={styles.loaderContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      );
    }
    return null;
  };

  // 处理搜索结果
  const handleSearch = useCallback((results, query) => {
    if (!shouldNavigateHomeSearch({ query }) || isNavigatingQuickEntry) {
      return;
    }
    setIsNavigatingQuickEntry(true);
    navigation.navigate('SearchResults', {
      results: Array.isArray(results) ? results : [],
      query,
      searchPerformed: true,
      source: 'home',
    });
    setTimeout(() => {
      setIsNavigatingQuickEntry(false);
    }, 300);
  }, [isNavigatingQuickEntry, navigation]);

  // 渲染笔记项的包装函数
  const renderNoteItem = ({ item, index }) => {
    const identity = getNoteIdentity(item);
    const selected = identity ? selectedIds.has(identity) : false;

    return (
      <NoteItem
        item={item}
        index={index}
        selectionMode={selectionMode}
        selected={selected}
        commentCount={identity ? commentCounts[identity] || 0 : 0}
        onPress={() => {
          if (selectionMode) {
            handleToggleSelect(identity);
            return;
          }
          const handleFilePress = async (item) => {
            // 处理文件点击的逻辑（异步：轻量 summary 的正文需要按 id 延迟加载）
            // 记录「最近访问」（WS-T）：单字段写入 Note.last_opened_at，不 await、不阻塞导航
            markNoteOpenedAt(item && (item._id || item.id));
            const possibleUris = [item.file_uri, item.uri, item.path, item.file_path, item.url].filter(Boolean);
            const name = item.file_name || item.title || '';
            const uri = possibleUris[0] || '';

            const isPdf = name.toLowerCase().includes('.pdf') || uri.toLowerCase().includes('.pdf') || (item.file_type && item.file_type.toLowerCase().includes('pdf'));
            const isDoc = name.toLowerCase().includes('.doc') || uri.toLowerCase().includes('.doc') || (item.file_type && item.file_type.toLowerCase().includes('doc'));
            const isPpt = name.toLowerCase().includes('.ppt') || uri.toLowerCase().includes('.ppt') || (item.file_type && item.file_type.toLowerCase().includes('ppt'));
            const isMd = name.toLowerCase().includes('.md') || uri.toLowerCase().includes('.md') || (item.file_type && item.file_type.toLowerCase().includes('md'));

            if (isPdf && possibleUris.length > 0) {
              navigation.navigate('PDFViewer', {
                uri: possibleUris[0],
                title: item.title || (item.file_name ? item.file_name.split('.')[0] : '未命名PDF'),
                noteId: item._id || item.id || `temp_${Date.now()}`,
              });
            } else if (isDoc && possibleUris.length > 0) {
              navigation.navigate('DocViewer', {
                uri: possibleUris[0],
                title: item.title || (item.file_name ? item.file_name.split('.')[0] : '未命名文档'),
                noteId: item._id || item.id || `temp_${Date.now()}`,
                type: name.endsWith('.docx') || uri.endsWith('.docx') ? 'docx' : 'doc',
              });
            } else if (isPpt && possibleUris.length > 0) {
              navigation.navigate('PPTViewer', {
                uri: possibleUris[0],
                title: item.title || (item.file_name ? item.file_name.split('.')[0] : '演示文稿'),
                noteId: item._id || item.id || `temp_${Date.now()}`,
                type: 'pptx',
              });
            } else if (isMd && possibleUris.length > 0) {
              navigation.navigate('MarkdownViewer', {
                uri: possibleUris[0],
                title: item.title || (item.file_name ? item.file_name.split('.')[0] : 'Markdown'),
                noteId: item._id || item.id || `temp_${Date.now()}`,
              });
            } else {
              // 处理其他类型的笔记
              const noteId = item._id || item.id;
              const itemType = String(item.type || '').toLowerCase();
              // 部分旧数据只有 type、没有 noteType；用 type 兜底，避免分页/画布落到卡片编辑器。
              const noteType = String(
                item.noteType || item.note_type || itemType || 'card',
              ).toLowerCase();
              const isTextNote =
                itemType === 'text' ||
                itemType === 'markdown' ||
                noteType === 'text' ||
                noteType === 'markdown';
              // summary 形态没有 content：先按 id 延迟加载正文，失败回退空串（不阻断导航）
              const content = await resolveItemContent(item, notesApi.getById);

              if (isTextNote) {
                // 文本/Markdown 笔记统一进支持标题、自动保存与撤销的 NoteEditor，
                // 不再落到卡片编辑器（会被改写成 card 类型）。
                navigation.navigate('NoteEditor', {
                  noteId,
                  title: item.title || '笔记',
                  content,
                });
              } else if (noteType === 'paged_note') {
                navigation.navigate('FluidPagedNote', {
                  noteId,
                  title: item.title || '分页笔记',
                  content,
                });
              } else if (noteType === 'canvas') {
                navigation.navigate('InfiniteCanvas', {
                  noteId,
                  title: item.title || '无限画布',
                  content,
                });
              } else {
                navigation.navigate('CardNote', {
                  noteId,
                  title: item.title || '笔记',
                  content,
                });
              }
            }
          };
          handleFilePress(item);
        }}
        onLongPress={() => {
          if (selectionMode) {
            handleRangeSelect(identity);
            return;
          }
          setActionNote(item);
        }}
      />
    );
  };

  // 批量按钮的双向语义展示（NA-HOME-12）：全部已置位时显示「取消」图标与文案。
  const selectedIdList = listSelectedIds(selectedIds);
  const batchFavoriteActive =
    selectedIdList.length > 0 &&
    !fullViewSelection &&
    areAllBatchFlagsSet(notes, selectedIdList, 'is_favorite');
  const batchArchiveActive =
    selectedIdList.length > 0 &&
    !fullViewSelection &&
    areAllBatchFlagsSet(notes, selectedIdList, 'is_archived');
  const batchPinActive =
    selectedIdList.length > 0 &&
    !fullViewSelection &&
    areAllBatchFlagsSet(notes, selectedIdList, 'is_pinned');
  // NA-ORG-12：智能视图当前选项（null 表示未启用）。
  const activeSmartView = smartView
    ? NOTE_SMART_VIEWS.find(view => view.id === smartView) || null
    : null;

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['top', 'left', 'right']}
      testID="screen.home"
    >      <View testID={`state.home.state.${homeState}`} />
      <View testID={`state.home.selectionMode.${selectionMode ? 'true' : 'false'}`} />
      <View testID={`state.home.loading.visibility.${isLoading ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.listSkeleton.visibility.${showListSkeleton ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.createOptions.visibility.${showCreateOptions ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.processingProgress.visibility.${showProcessingProgress ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.quickNavigation.visibility.${isNavigatingQuickEntry ? 'visible' : 'hidden'}`} />
      <OfflineBanner />
      {renderLoader()}

     {/* 头部区域 - 固定在顶部 */}
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: `${colors.primary}15`,
            justifyContent: 'center',
            alignItems: 'center',
            marginRight: 12,
          }}>
            <Icon name="document-text" size={22} color={colors.primary} />
          </View>
          <Text
            variant="heading"
            level="h4"
            style={styles.headerTitle}
          >
            零屿笔记
          </Text>
        </View>
        {/* NA-SEARCH-07：搜索首页（历史 + 高级语法帮助）此前不可达 */}
        {!selectionMode ? (
        <TouchableOpacity
          style={styles.voiceEntryButton}
          onPress={() => guardQuickNavigate('Search')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="搜索"
          testID="entry.home.search"
        >
          <Icon name="search" size={22} color={colors.primary} />
        </TouchableOpacity>
        ) : null}
        {/* 回收站入口（NA-HOME-07）：软删除笔记的恢复/彻底删除 */}
        {!selectionMode ? (
        <TouchableOpacity
          style={styles.voiceEntryButton}
          onPress={() => guardQuickNavigate('Trash')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="最近删除"
          testID="entry.home.trash"
        >
          <Icon name="delete-sweep" size={22} color={colors.primary} />
        </TouchableOpacity>
        ) : null}
        {/* RISK-VOICE-001：语音搜索入口（此前 VoiceSearchScreen 无任何可达入口） */}
        {!selectionMode ? (
        <TouchableOpacity
          style={styles.voiceEntryButton}
          onPress={() => guardQuickNavigate('VoiceSearch')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="语音搜索"
          testID="action.home.voiceSearch"
        >
          <Icon name="mic-none" size={22} color={colors.primary} />
        </TouchableOpacity>
        ) : null}
        {/* NA-SYNC-19：全局同步状态与待同步数量；有待同步项时点击立即同步 */}
        {!selectionMode ? (
          <SyncIndicator size={22} style={styles.syncIndicator} />
        ) : null}
      </View>

      {/* 搜索栏、分类按钮和排序控件放在同一行 */}
      <View style={[
        styles.searchSortContainer,
        // 横屏时调整样式
        isLandscape && {
          paddingHorizontal: 24,
          paddingVertical: 10,
        },
      ]}>
        {/* 搜索栏 - 占据剩余空间 */}
        <View style={[
          styles.searchBarContainer,
          // 横屏时调整搜索栏宽度
          isLandscape && {
            flex: 1,
            marginRight: 4,
          },
        ]}>
          <UnifiedSearchBar
            searchScope="home"
            resultScreenName="SearchResults"
            onSearch={handleSearch}
          />
        </View>

        {/* 分类按钮 - 与排序按钮大小一致 */}
        <TouchableOpacity
          style={[
            styles.categoryButton,
            { backgroundColor: colors.card, borderColor: `${colors.border}80` },
          ]}
          onPress={() => guardQuickNavigate('Category')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="分类管理"
          testID="entry.home.category"
        >
          <View style={{
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: `${colors.primary}15`,
            justifyContent: 'center',
            alignItems: 'center',
            marginRight: 4,
          }}>
            <Icon name="folder-outline" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.categoryButtonText, { color: colors.primary }]}>分类</Text>
        </TouchableOpacity>

        {/* 标签管理入口（NA-ORG-01）：与分类按钮同排，图标按钮节省横向空间 */}
        <TouchableOpacity
          style={[
            styles.categoryButton,
            { backgroundColor: colors.card, borderColor: `${colors.border}80` },
          ]}
          onPress={() => guardQuickNavigate('Tags')}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="标签管理"
          testID="entry.home.tags"
        >
          <Icon name="pricetags-outline" size={18} color={colors.primary} />
        </TouchableOpacity>

        {/* 排序控件 - 占据15%空间 */}
        <View style={[
          styles.sortControlContainer,
          // 横屏时调整排序控件宽度
          isLandscape && {
            flex: 0.1,
          },
        ]}>
          <SortControl
            onSortChange={handleSortChange}
            initialSortOption={sortOption}
            compact={true} // 添加紧凑模式属性，如果SortControl组件支持的话
          />
        </View>
      </View>

      {/* NA-HOME-16：AI 助手/知识图谱不再只出现在空态，有笔记时也常驻可达 */}
      {!selectionMode ? (
        <View style={styles.homeToolRow} testID="entry.home.tools">
          <TouchableOpacity
            style={[
              styles.homeToolButton,
              { backgroundColor: colors.card, borderColor: `${colors.border}80` },
            ]}
            onPress={() => guardQuickNavigate('AIAssistant')}
            disabled={isNavigatingQuickEntry}
            accessibilityRole="button"
            accessibilityLabel="AI 助手"
            testID="entry.home.ai"
          >
            <Icon name="bulb-outline" size={16} color={colors.primary} />
            <Text style={[styles.homeToolText, { color: colors.text }]}>
              AI 助手
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.homeToolButton,
              { backgroundColor: colors.card, borderColor: `${colors.border}80` },
            ]}
            onPress={() => guardQuickNavigate('KnowledgeGraph')}
            disabled={isNavigatingQuickEntry}
            accessibilityRole="button"
            accessibilityLabel="知识图谱"
            testID="entry.home.knowledgeGraph"
          >
            <Icon name="git-network-outline" size={16} color={colors.secondary || colors.primary} />
            <Text style={[styles.homeToolText, { color: colors.text }]}>
              知识图谱
            </Text>
          </TouchableOpacity>
          {/* NA-CANVAS-09：画布库入口，独立列出/新建/复制/删除无限画布 */}
          <TouchableOpacity
            style={[
              styles.homeToolButton,
              { backgroundColor: colors.card, borderColor: `${colors.border}80` },
            ]}
            onPress={() => guardQuickNavigate('CanvasLibrary')}
            disabled={isNavigatingQuickEntry}
            accessibilityRole="button"
            accessibilityLabel="画布库"
            testID="entry.home.canvasLibrary"
          >
            <Icon name="brush" size={16} color={colors.primary} />
            <Text style={[styles.homeToolText, { color: colors.text }]}>
              画布库
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* NA-HOME-23：笔记总数 / 本地正文占用 / 待同步数量，选择模式下让位给批量栏 */}
      {!selectionMode ? <HomeStatsBar refreshToken={notes.length} /> : null}

      {/* 笔记视图：全部 / 收藏 / 归档 */}
      <View style={styles.listFilterBar} testID={`state.home.listFilter.${listFilter}`}>
        {NOTE_LIST_FILTERS.map(filter => {
          const selected = listFilter === filter.id;
          return (
            <TouchableOpacity
              key={filter.id}
              style={[
                styles.listFilterChip,
                {
                  backgroundColor: selected
                    ? `${colors.primary}18`
                    : colors.card,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
              onPress={() => setListFilter(filter.id)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`查看${filter.label}笔记`}
              testID={`filter.home.${filter.id}`}
            >
              <Icon
                name={
                  filter.id === 'favorite'
                    ? selected
                      ? 'star'
                      : 'star-outline'
                    : filter.id === 'archived'
                      ? 'archive-outline'
                      : filter.id === 'unsynced'
                        ? 'cloud-offline-outline'
                        : 'documents-outline'
                }
                size={16}
                color={selected ? colors.primary : colors.textSecondary}
              />
              <Text
                style={[
                  styles.listFilterText,
                  { color: selected ? colors.primary : colors.textSecondary },
                ]}
              >
                {filter.label}
              </Text>
            </TouchableOpacity>
          );
        })}
        {categoryFilter ? (
          <TouchableOpacity
            style={[
              styles.listFilterChip,
              {
                backgroundColor: `${colors.primary}18`,
                borderColor: colors.primary,
              },
            ]}
            onPress={clearCategoryFilter}
            accessibilityRole="button"
            accessibilityLabel={`清除分类筛选 ${categoryFilterName || ''}`}
            testID="filter.home.category"
          >
            <Icon name="folder-outline" size={16} color={colors.primary} />
            <Text
              style={[styles.listFilterText, { color: colors.primary }]}
              numberOfLines={1}
            >
              {categoryFilterName || '分类'}
            </Text>
            <Icon
              name="close-circle"
              size={16}
              color={colors.primary}
              style={styles.categoryChipClear}
            />
          </TouchableOpacity>
        ) : null}
        {/* NA-HOME-11：标签筛选与视图、分类组合生效 */}
        <TouchableOpacity
          style={[
            styles.listFilterChip,
            {
              backgroundColor: tagFilter ? `${colors.primary}18` : colors.card,
              borderColor: tagFilter ? colors.primary : colors.border,
            },
          ]}
          onPress={() => setTagFilterModalVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={tagFilter ? `标签筛选 ${tagFilter}` : '按标签筛选'}
          testID="filter.home.tag"
        >
          <Icon
            name="label-outline"
            size={16}
            color={tagFilter ? colors.primary : colors.textSecondary}
          />
          <Text
            style={[
              styles.listFilterText,
              { color: tagFilter ? colors.primary : colors.textSecondary },
            ]}
            numberOfLines={1}
          >
            {tagFilter || '标签'}
          </Text>
        </TouchableOpacity>
        {tagFilter ? (
          <TouchableOpacity
            style={styles.batchManageButton}
            onPress={() => setTagFilter(null)}
            accessibilityRole="button"
            accessibilityLabel={`清除标签筛选 ${tagFilter}`}
            testID="filter.home.tag.clear"
          >
            <Icon name="close-circle" size={18} color={colors.primary} />
            <Text style={[styles.batchManageText, { color: colors.primary }]}>
              清除
            </Text>
          </TouchableOpacity>
        ) : null}
        {/* NA-ORG-12：智能视图（本周新建/未分类/待整理），与视图/分类/标签叠加 */}
        <TouchableOpacity
          style={[
            styles.listFilterChip,
            {
              backgroundColor: activeSmartView
                ? `${colors.primary}18`
                : colors.card,
              borderColor: activeSmartView ? colors.primary : colors.border,
            },
          ]}
          onPress={() => setSmartViewModalVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={
            activeSmartView
              ? `智能视图 ${activeSmartView.label}`
              : '按智能视图筛选'
          }
          testID="filter.home.smartView"
        >
          <Icon
            name={activeSmartView ? activeSmartView.icon : 'filter-list'}
            size={16}
            color={activeSmartView ? colors.primary : colors.textSecondary}
          />
          <Text
            style={[
              styles.listFilterText,
              {
                color: activeSmartView
                  ? colors.primary
                  : colors.textSecondary,
              },
            ]}
            numberOfLines={1}
          >
            {activeSmartView ? activeSmartView.label : '智能视图'}
          </Text>
        </TouchableOpacity>
        {activeSmartView ? (
          <TouchableOpacity
            style={styles.batchManageButton}
            onPress={() => setSmartView(null)}
            accessibilityRole="button"
            accessibilityLabel={`清除智能视图 ${activeSmartView.label}`}
            testID="filter.home.smartView.clear"
          >
            <Icon name="close-circle" size={18} color={colors.primary} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={styles.batchManageButton}
          onPress={selectionMode ? exitSelectionMode : enterSelectionMode}
          disabled={!selectionMode && notes.length === 0}
          accessibilityRole="button"
          accessibilityLabel={selectionMode ? '退出批量管理' : '批量管理笔记'}
          testID={
            selectionMode ? 'action.home.exitSelection' : 'action.home.batchMode'
          }
        >
          <Icon
            name={
              selectionMode
                ? 'close-circle-outline'
                : 'checkmark-circle-outline'
            }
            size={18}
            color={
              !selectionMode && notes.length === 0
                ? colors.textSecondary
                : colors.primary
            }
          />
          <Text
            style={[
              styles.batchManageText,
              {
                color:
                  !selectionMode && notes.length === 0
                    ? colors.textSecondary
                    : colors.primary,
              },
            ]}
          >
            {selectionMode ? '完成' : '管理'}
          </Text>
        </TouchableOpacity>
      </View>

      {selectionMode ? (
        <View
          style={[
            styles.selectionBar,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
          testID="state.home.selectionMode.true"
        >
          <Text
            style={[styles.selectionCountText, { color: colors.text }]}
            testID={`state.home.selectedCount.${selectedIds.size}`}
          >
            {`已选 ${selectedIds.size} 条`}
          </Text>
          <TouchableOpacity
            style={styles.selectionTextButton}
            onPress={handleSelectAll}
            accessibilityRole="button"
            accessibilityLabel="全选当前已加载的笔记"
            testID="action.home.selectAll"
          >
            <Text style={[styles.selectionButtonText, { color: colors.primary }]}>
              全选已加载
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionTextButton}
            onPress={handleSelectAllInView}
            disabled={selectAllBusy || batchBusy}
            accessibilityRole="button"
            accessibilityLabel="全选当前视图的全部笔记"
            accessibilityState={{ disabled: selectAllBusy || batchBusy }}
            testID="action.home.selectAllView"
          >
            <Text
              style={[
                styles.selectionButtonText,
                { color: selectAllBusy ? colors.textSecondary : colors.primary },
              ]}
            >
              {selectAllBusy ? '选择中…' : '全选视图'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionTextButton}
            onPress={handleClearSelection}
            accessibilityRole="button"
            accessibilityLabel="清空选择"
            testID="action.home.clearSelection"
          >
            <Text
              style={[styles.selectionButtonText, { color: colors.textSecondary }]}
            >
              清空
            </Text>
          </TouchableOpacity>
          <Text
            style={[styles.selectionButtonText, { color: colors.textSecondary }]}
            testID="state.home.selectionHint"
          >
            长按可连选
          </Text>

          <View style={styles.selectionSpacer} />

          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={() => setBatchCategoryModalVisible(true)}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel="批量移动分类"
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchCategory"
          >
            <Icon
              name="folder-outline"
              size={20}
              color={selectedIds.size === 0 ? colors.textSecondary : colors.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={handleBatchExport}
            disabled={selectedIds.size === 0 || batchBusy || batchExporting}
            accessibilityRole="button"
            accessibilityLabel="批量导出"
            accessibilityState={{
              disabled: selectedIds.size === 0 || batchBusy || batchExporting,
              busy: batchExporting,
            }}
            testID="action.home.batchExport"
          >
            {batchExporting ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Icon
                name="download"
                size={20}
                color={
                  selectedIds.size === 0 ? colors.textSecondary : colors.primary
                }
              />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={() => setBatchTagModalVisible(true)}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel="批量标签"
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchTag"
          >
            <Icon
              name="label-outline"
              size={20}
              color={selectedIds.size === 0 ? colors.textSecondary : colors.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={() => handleBatchFlag('is_favorite')}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel={batchFavoriteActive ? '批量取消收藏' : '批量收藏'}
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchFavorite"
          >
            <Icon
              name={batchFavoriteActive ? 'star' : 'star-outline'}
              size={20}
              color={selectedIds.size === 0 ? colors.textSecondary : '#F59E0B'}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={() => handleBatchFlag('is_pinned')}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel={batchPinActive ? '批量取消置顶' : '批量置顶'}
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchPin"
          >
            <Icon
              name={batchPinActive ? 'pin' : 'pin-outline'}
              size={20}
              color={selectedIds.size === 0 ? colors.textSecondary : colors.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={() => handleBatchFlag('is_archived')}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel={batchArchiveActive ? '批量取消归档' : '批量归档'}
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchArchive"
          >
            <Icon
              name={batchArchiveActive ? 'archive' : 'archive-outline'}
              size={20}
              color={selectedIds.size === 0 ? colors.textSecondary : colors.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.selectionActionButton}
            onPress={handleBatchDelete}
            disabled={selectedIds.size === 0 || batchBusy}
            accessibilityRole="button"
            accessibilityLabel="批量删除"
            accessibilityState={{ disabled: selectedIds.size === 0 || batchBusy }}
            testID="action.home.batchDelete"
          >
            <Icon
              name="trash-outline"
              size={20}
              color={
                selectedIds.size === 0
                  ? colors.textSecondary
                  : colors.error || '#DC2626'
              }
            />
          </TouchableOpacity>
          {batchBusy ? (
            <ActivityIndicator size="small" color={colors.primary} style={styles.selectionBusy} />
          ) : null}
        </View>
      ) : null}

      {/* 列表自身负责滚动：FlatList 不能再嵌进 ScrollView，否则虚拟化失效（NA-HOME-08）。
          空态/错误态没有长列表，仍用 ScrollView 保证小屏可滚动。 */}
      {showListSkeleton ? (
        /* NA-UX-11：首屏无数据时先给列表结构骨架，不再同时显示「欢迎空态 + 全屏转圈」 */
        <View style={styles.scrollContainer} testID="state.home.listSkeleton">
          <ListSkeleton
            rows={6}
            colors={colors}
            accessibilityLabel="正在加载笔记列表"
            testID="skeleton.home"
          />
        </View>
      ) : validNotes.length > 0 ? (
        <FlatList
          testID="notes.list"
          key={`flatlist-${isLandscape ? 'landscape' : 'portrait'}-${columnCount}`}
          data={gridNotes}
          renderItem={renderNoteItem}
          extraData={`${selectionMode ? 'select' : 'view'}:${listSelectedIds(selectedIds).sort().join('|')}:${JSON.stringify(commentCounts)}`}
          keyExtractor={(item, idx) => {
            if (!item) {
              return `invalid_${idx}`;
            }
            if (item.__placeholder) {
              return item.id || `placeholder_${idx}`;
            }
            if (item._id !== undefined) {
              return typeof item._id === 'object' ? item._id.toString() : String(item._id);
            }
            if (item.id !== undefined) {
              return typeof item.id === 'object' ? item.id.toString() : String(item.id);
            }
            return `temp_${idx}`;
          }}
          style={styles.scrollContainer}
          contentContainerStyle={[styles.scrollContentContainer, styles.listContainer]}
          numColumns={columnCount}
          columnWrapperStyle={[
            styles.columnWrapper,
            { justifyContent: 'flex-start' },
          ]}
          onScroll={handleListScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={true}
          bounces={true}
          // NA-HOME-04：下拉刷新列表
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          // 触底加载下一页；onScroll 同时兜底，避免 onEndReached 在短列表上不触发
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          // 性能优化配置
          removeClippedSubviews={true}
          maxToRenderPerBatch={6}
          updateCellsBatchingPeriod={100}
          initialNumToRender={12}
          windowSize={10}
          ListHeaderComponent={
            loadError ? (
              <View
                style={[styles.loadErrorBanner, { borderColor: colors.error || '#DC2626' }]}
                testID="state.home.loadError.banner"
              >
                <Icon name="alert-circle" size={18} color={colors.error || '#DC2626'} />
                <Text
                  style={[styles.loadErrorBannerText, { color: colors.error || '#DC2626' }]}
                  testID="state.home.loadError.bannerMessage"
                  numberOfLines={2}
                >
                  {loadError}
                </Text>
                <TouchableOpacity
                  onPress={handleRetryLoad}
                  accessibilityRole="button"
                  accessibilityLabel="重试加载笔记"
                  testID="action.home.retryLoadBanner"
                >
                  <Text style={[styles.loadErrorBannerAction, { color: colors.primary }]}>
                    重试
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null
          }
          ListFooterComponent={
            hasMore || isLoadingMore || loadMoreError ? (
              <View style={styles.loadMoreContainer} testID="state.home.loadMore.container">
                {loadMoreError ? (
                  <TouchableOpacity
                    style={styles.loadMoreButton}
                    onPress={handleLoadMore}
                    disabled={isLoadingMore}
                    accessibilityRole="button"
                    accessibilityLabel="重试加载更多笔记"
                    accessibilityState={{ disabled: isLoadingMore }}
                    testID="action.home.loadMoreRetry"
                  >
                    <Icon name="refresh" size={16} color={colors.primary} />
                    <Text style={[styles.loadMoreText, { color: colors.primary }]}>加载失败，点击重试</Text>
                  </TouchableOpacity>
                ) : isLoadingMore ? (
                  <View style={styles.loadMoreButton} testID="state.home.loadMore.loading">
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[styles.loadMoreText, { color: colors.textSecondary }]}>正在加载更多...</Text>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.loadMoreButton}
                    onPress={handleLoadMore}
                    accessibilityRole="button"
                    accessibilityLabel="加载更多笔记"
                    testID="action.home.loadMore"
                  >
                    <Icon name="chevron-down" size={16} color={colors.primary} />
                    <Text style={[styles.loadMoreText, { color: colors.primary }]}>加载更多</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null
          }
        />
      ) : (
        <ScrollView
          style={styles.scrollContainer}
          contentContainerStyle={styles.scrollContentContainer}
          showsVerticalScrollIndicator={true}
          bounces={true}
          alwaysBounceVertical={true}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
        >
          {loadError ? renderLoadErrorState() : renderEmptyState()}
        </ScrollView>
      )}

      {/* 悬浮按钮 - 固定在右下角，横屏时调整位置 */}
      <View style={[
        styles.buttonContainer,
        // 横屏模式下的样式调整
        isLandscape && {
          right: 32,
          bottom: 32,
        },
      ]}>
        <TouchableOpacity
          style={[
            styles.addButton,
            { backgroundColor: colors.primary },
            // 横屏模式下的样式调整
            isLandscape && {
              width: 60,
              height: 60,
              borderRadius: 30,
            },
          ]}
          onPress={openCreateOptions}
          disabled={isNavigatingQuickEntry}
          accessibilityRole="button"
          accessibilityLabel="新建笔记"
          accessibilityHint="打开新建内容选项"
          accessibilityState={{ disabled: isNavigatingQuickEntry }}
          testID="action.home.create"
        >
          <View style={styles.addButtonInner}>
            <Icon name="add" size={30} color={colors.onPrimary} />
          </View>
          <View style={styles.addButtonPulse} />
        </TouchableOpacity>

        {/* 创建内容弹窗 */}
        <CreateContentModal
          visible={showCreateOptions}
          onClose={closeCreateOptions}
          onCreateNote={createNote}
          onCreateTextNote={createTextNote}
          onCreateCardNote={createCardNote}
          onCreateFromTemplate={openTemplatePicker}
          onCreateLinedNote={() => Alert.alert('提示', '普通笔记功能已移除，请使用Markdown导入')}
          onImportMarkdown={importMarkdown}
          onImportMarkdownFolder={importMarkdownFolder}
          onImportPDF={importPDF}
          onImportWord={importWord}
          onImportPPT={importPPT}
          onCreateCanvas={createCanvas}
          navigation={navigation}
        />

        {/* 卡片类型选择弹窗 */}
        <CardTypeModal
          visible={showCardTypeModal}
          onClose={closeCardTypeModal}
          onSelectType={handleCardTypeSelect}
        />

        {/* 模板选择弹窗 */}
        <TemplatePickerModal
          visible={showTemplatePicker}
          onClose={closeTemplatePicker}
          onSelectTemplate={handleSelectTemplate}
        />

        {/* 画布样式选择弹窗 */}
        <CanvasStyleModal
          visible={showCanvasStyleModal}
          onClose={closeCanvasStyleModal}
          onSelect={handleCanvasStyleSelect}
        />

        {/* PPT处理进度模态框 */}
        <ProcessingProgressModal
          visible={showProcessingProgress}
          progress={processingProgress}
          message={processingMessage}
          stage={processingStage}
          cancelable={false}
        />

        {/* 笔记样式选择弹窗 */}
        <NoteStyleModal
          visible={showNoteStyleModal}
          onClose={closeNoteStyleModal}
          onSelect={handleNoteStyleSelect}
        />
      </View>

      {/* 重命名对话框 - 仅在 Android 上使用 */}
      <RenameDialog
        visible={renameDialogVisible}
        onClose={() => setRenameDialogVisible(false)}
        onSubmit={(newTitle) => {
          if (noteToRename && newTitle && newTitle.trim()) {
            // 立即关闭对话框，然后更新标题
            setRenameDialogVisible(false);
            // 使用requestAnimationFrame确保对话框关闭动画开始后再执行更新
            requestAnimationFrame(() => {
              updateNoteTitle(noteToRename, newTitle.trim());
            });
          } else {
            // 如果输入无效，也关闭对话框
            setRenameDialogVisible(false);
          }
        }}
        title="重命名笔记"
        message="请输入新的名称"
        initialValue={noteToRename?.title || ''}
      />

      <NoteActionsSheet
        visible={Boolean(actionNote)}
        note={actionNote}
        colors={colors}
        onClose={() => setActionNote(null)}
        onTogglePin={handleTogglePin}
        onToggleFavorite={handleToggleFavorite}
        onToggleArchive={handleToggleArchive}
        onOrganize={handleOrganizeNote}
        onDuplicate={handleDuplicateNote}
        onShowInfo={handleShowNoteInfo}
        onRename={handleRenameNote}
        onExport={handleExportNote}
        onPrint={
          isPrintableTextNote(actionNote) ? handlePrintNote : undefined
        }
        onDelete={note => handleDeleteNote(note._id || note.id)}
        showManualOrder={manualSortActive}
        canMoveUp={canMoveActionNoteUp}
        canMoveDown={canMoveActionNoteDown}
        onMoveUp={note => handleMoveNote(note, 'up')}
        onMoveDown={note => handleMoveNote(note, 'down')}
      />

      {organizeNote ? (
        <NoteOrganizationModal
          visible
          noteId={organizeNote._id}
          initialTags={organizeNote.tags || []}
          initialCategoryId={organizeNote.category_id || null}
          initialIsPublic={organizeNote.is_public === true}
          initialIsEncrypted={organizeNote.is_encrypted === true}
          onClose={() => setOrganizeNote(null)}
          onSaved={() => {
            setOrganizeNote(null);
            showToast.success('标签与分类已保存');
            if (loadNotesRef.current) {
              loadNotesRef.current();
            }
          }}
        />
      ) : null}

      {/* NA-HOME-11：标签筛选面板 */}
      <SmartViewModal
        visible={smartViewModalVisible}
        selected={smartView}
        onSelect={setSmartView}
        onClose={() => setSmartViewModalVisible(false)}
      />

      <TagFilterModal
        visible={tagFilterModalVisible}
        selectedTag={tagFilter}
        onSelect={setTagFilter}
        onClose={() => setTagFilterModalVisible(false)}
      />

      {/* NA-HOME-19：批量标签面板 */}
      <BatchTagModal
        visible={batchTagModalVisible}
        selectedCount={selectedIds.size}
        onCancel={() => setBatchTagModalVisible(false)}
        onConfirm={handleBatchTags}
      />

      {/* NA-ORG-13：批量移动分类面板 */}
      <BatchCategoryModal
        visible={batchCategoryModalVisible}
        selectedCount={selectedIds.size}
        onCancel={() => setBatchCategoryModalVisible(false)}
        onConfirm={handleBatchCategories}
      />
    </SafeAreaView>
  );
};


const getStyles = (colors) => StyleSheet.create({
  container: {
    flex: 1,
  },
  // 滚动容器样式
  scrollContainer: {
    flex: 1,
    width: '100%',
  },
  // 滚动内容容器样式
  scrollContentContainer: {
    flexGrow: 1, // 允许内容拉伸以填充可用空间
    paddingBottom: 100, // 底部添加额外的内边距，确保内容不被底部按钮遮挡
  },
  // 搜索栏和排序控件的容器
  searchSortContainer: {
    flexDirection: 'row', // 水平排列
    alignItems: 'center', // 垂直居中
    justifyContent: 'space-between', // 两端对齐
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginBottom: 8,
    backgroundColor: 'rgba(255,255,255,0.95)', // 与头部相同的背景色
    zIndex: 9, // 确保在滚动内容之上，但在头部之下
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0,0,0,0.05)',
  },
  // 搜索栏容器
  searchBarContainer: {
    flex: 1, // 占据剩余空间
    marginRight: 2, // 进一步减少右侧间距
  },
  // 分类按钮 - 与排序按钮保持一致的样式
  categoryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 17, // 与排序按钮的紧凑模式保持一致
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 2, // 进一步减少右侧间距
    minWidth: 40,
    justifyContent: 'center',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
  },
  categoryButtonText: {
    marginHorizontal: 0,
    fontSize: 12,
    fontWeight: '500', // 与排序按钮字体一致，不加粗
  },
  // 排序控件容器
  sortControlContainer: {
    alignItems: 'flex-end', // 右对齐
  },
  // 常驻工具入口（AI 助手 / 知识图谱）
  homeToolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: 8,
  },
  homeToolButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
  homeToolText: {
    marginLeft: 5,
    fontSize: 12,
    fontWeight: '500',
  },
  // 首页视图过滤（全部 / 收藏 / 归档）
  listFilterBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 8,
  },
  listFilterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  listFilterText: {
    marginLeft: 5,
    fontSize: 13,
    fontWeight: '500',
  },
  categoryChipClear: {
    marginLeft: 4,
  },
  batchManageButton: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  batchManageText: {
    marginLeft: 4,
    fontSize: 13,
    fontWeight: '500',
  },
  selectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  selectionCountText: {
    fontSize: 13,
    fontWeight: '600',
    marginRight: 4,
  },
  selectionTextButton: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  selectionButtonText: {
    fontSize: 13,
    fontWeight: '500',
  },
  selectionSpacer: {
    flex: 1,
  },
  selectionActionButton: {
    padding: 6,
    marginLeft: 2,
  },
  selectionBusy: {
    marginLeft: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(33,150,243,0.16)',
    elevation: 3,
    shadowColor: '#1E3A8A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.95)', // 添加背景色，确保内容滚动时头部不透明
    zIndex: 10, // 确保头部在其他内容之上
  },
  headerTitle: {
    flex: 1,
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  // RISK-VOICE-001：首页头部语音搜索入口（与「分类」按钮同尺寸的圆形图标按钮）
  voiceEntryButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  // NA-SYNC-19：头部同步状态入口，保持 44dp 触控目标
  syncIndicator: {
    marginLeft: 4,
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContainer: {
    paddingVertical: 16,
    paddingHorizontal: 8,
  },
  columnWrapper: {
    justifyContent: 'space-between', // 均匀分布
    paddingHorizontal: 8, // 添加水平内边距
  },
  noteItem: {
    padding: 8,
    borderRadius: 10,
    marginBottom: 12,
    minHeight: 180,
    elevation: 2,
    shadowColor: '#1E3A8A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    margin: 0,
    borderWidth: 1,
    borderColor: 'rgba(33,150,243,0.16)',
    backgroundColor: 'rgba(255,255,255,0.95)',
  },
  noteItemPlaceholder: {
    margin: 0,
    opacity: 0,
    minHeight: 180,
    borderRadius: 10,
  },
  noteTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 2,
  },
  selectionBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteTitle: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
    lineHeight: 16,
    color: colors.text,
  },
  noteContent: {
    fontSize: 11,
    marginBottom: 4,
    lineHeight: 14,
  },
  noteFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
    paddingTop: 4,
    paddingBottom: 2,
    borderTopWidth: 0.5,
    borderTopColor: 'rgba(0,0,0,0.05)',
  },
  noteSnippet: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  noteMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  syncBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    backgroundColor: 'rgba(217,119,6,0.14)',
    marginRight: 6,
  },
  syncBadgeText: {
    fontSize: 10,
    fontWeight: '500',
    marginLeft: 2,
  },
  // NA-EXT-08：卡片评论数（无评论时不渲染，不占位）。
  commentBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
  },
  commentBadgeText: {
    fontSize: 10,
    marginLeft: 2,
  },
  // 分页「加载更多」（里程碑 5.1 续 / WS-P）
  loadMoreContainer: {
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 18,
  },
  loadMoreText: {
    marginLeft: 6,
    fontSize: 13,
  },
  noteDate: {
    fontSize: 9,
    fontWeight: '400',
    color: 'rgba(0,0,0,0.5)',
  },
  noteActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cloudIcon: {
    marginRight: 8,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    padding: 3,
    borderRadius: 8,
    width: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  coverTouchable: {
    width: '100%',
    flex: 1,
  },
  // 封面样式
  coverContainer: {
    height: undefined,
    aspectRatio: 1.8,
    width: '100%',
    borderRadius: 6,
    backgroundColor: '#FFF8E1', // 默认淡黄色背景
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    marginBottom: 6, // 减小底部边距
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
    position: 'relative',
  },
  // 不同类型的背景颜色
  pdfBackground: {
    backgroundColor: '#FFEBEE', // 淡红色背景用于PDF
  },
  wordBackground: {
    backgroundColor: '#E3F2FD', // 淡蓝色背景用于Word
  },
  imageBackground: {
    backgroundColor: '#E8F5E9', // 淡绿色背景用于图片
  },
  markdownBackground: {
    backgroundColor: '#ECEFF1', // 灰蓝色背景用于Markdown/TXT
  },
  pptBackground: {
    backgroundColor: '#FBE9E7', // 淡橙色背景用于PPT
  },
  cardBackground: {
    backgroundColor: '#FFF3E0', // 淡橙色背景用于卡片笔记
  },
  canvasBackground: {
    backgroundColor: '#F3E5F5', // 淡紫色背景用于画布
  },
  textBackground: {
    backgroundColor: '#cee7faff', // 淡蓝色背景用于文本
    //backgroundColor: '#FFF8E1', // 淡黄色背景用于文本
  },
  // PDF预览样式
  pdfPreview: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(229, 57, 53, 0.05)',
  },
  pdfPlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(229, 57, 53, 0.05)',
  },
  pdfPlaceholderText: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: '600',
    color: '#E53935',
  },
  // Word预览样式
  wordPreview: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(25, 118, 210, 0.05)',
  },
  wordPlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(25, 118, 210, 0.05)',
  },
  wordPlaceholderText: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: '600',
    color: '#1976D2',
  },
  // 图片预览样式
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(76, 175, 80, 0.05)',
  },
  // 画布预览样式
  canvasPreview: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(156, 39, 176, 0.1)',
  },
  canvasPlaceholderText: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: '600',
  },
  // 文本预览样式
  textPreview: {
    width: '100%',
    height: '100%',
    padding: 12,
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 152, 0, 0.05)',
  },
  coverText: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: '600',
  },
  coverContent: {
    fontSize: 12,
    lineHeight: 18,
    opacity: 0.9,
  },
  fileTypeIndicator: {
    position: 'absolute',
    top: 4, // 减小边距
    right: 4, // 减小边距
    width: 20, // 减小尺寸
    height: 20, // 减小尺寸
    borderRadius: 10, // 减小圆角
    backgroundColor: '#E53935',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 1, // 减小阴影
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1, // 减小阴影
  },
  buttonContainer: {
    position: 'absolute',
    right: 24,
    bottom: 24,
    flexDirection: 'column',
    alignItems: 'center',
    gap: 16,
  },
  addButton: {
    width: 70,
    height: 70,
    borderRadius: 35,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    position: 'relative',
    zIndex: 1,
    borderWidth: 4,
    borderColor: 'rgba(255, 255, 255, 0.9)',
  },
  addButtonInner: {
    width: '100%',
    height: '100%',
    borderRadius: 35,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  syncButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    borderWidth: 3,
    borderColor: 'rgba(255, 255, 255, 0.9)',
  },
  syncButtonInner: {
    width: '100%',
    height: '100%',
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  addButtonPulse: {
    position: 'absolute',
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    opacity: 0.6,
    zIndex: -1,
    // 添加动画效果
    animationName: 'pulse',
    animationDuration: '2s',
    animationIterationCount: 'infinite',
  },
  // 加载指示器样式
  loaderContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    zIndex: 999,
    backdropFilter: 'blur(5px)',
  },
  // 空状态样式
  emptyContainer: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: 30,
    paddingTop: 100, // 增加顶部内边距，避免被上方控件遮挡
    paddingBottom: 50,
  },
  // 加载失败态（NA-HOME-03）
  loadErrorRetryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  loadErrorRetryText: {
    fontSize: 16,
    fontWeight: '600',
    marginLeft: 6,
  },
  loadErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 10,
  },
  loadErrorBannerText: {
    flex: 1,
    fontSize: 13,
    marginHorizontal: 8,
  },
  loadErrorBannerAction: {
    fontSize: 14,
    fontWeight: '600',
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  // 创建选项弹出菜单样式
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    backdropFilter: 'blur(5px)',
  },
  createOptionsContainer: {
    width: '90%',
    borderRadius: 24,
    padding: 24,
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  createOptionsTitle: {
    textAlign: 'center',
    marginBottom: 24,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  createOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.03)',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  createOptionIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  createOptionContent: {
    flex: 1,
    marginLeft: 4,
  },
  createOptionText: {
    fontWeight: '700',
    marginBottom: 6,
    fontSize: 18,
  },
  createOptionDescription: {
    fontSize: 14,
    lineHeight: 20,
    opacity: 0.8,
  },
  emptyTitle: {
    fontSize: 32,
    fontWeight: '800',
    marginTop: 24,
    marginBottom: 16,
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  emptySubtitle: {
    fontSize: 18,
    textAlign: 'center',
    marginBottom: 40,
    lineHeight: 28,
    opacity: 0.8,
    paddingHorizontal: 30,
  },
  // AI助手卡片样式
  aiAssistantCard: {
    width: '90%',
    padding: 24,
    borderRadius: 24,
    marginTop: 30,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
  },
  aiAssistantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  aiAssistantTitle: {
    fontSize: 22,
    fontWeight: '700',
    marginLeft: 16,
    letterSpacing: -0.5,
  },
  aiAssistantDesc: {
    fontSize: 16,
    lineHeight: 24,
    marginBottom: 24,
    opacity: 0.9,
  },
  aiAssistantButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 16,
    alignSelf: 'flex-start',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  aiAssistantButtonText: {
    fontSize: 16,
    fontWeight: '700',
    marginRight: 8,
  },
});


export default HomeScreen;
