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
  SafeAreaView,
} from 'react-native';
import useOrientation from '../../utils/hooks/useOrientation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import RenameDialog from '../../components/common/RenameDialog';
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
import ProcessingProgressModal from '../../components/common/ProcessingProgressModal';
// OfflineIndicator 已移除
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import CreateContentModal from '../../components/common/CreateContentModal';
import CardTypeModal from '../../components/common/CardTypeModal';
import CanvasStyleModal from '../../components/canvas/CanvasStyleModal';
import NoteStyleModal from '../../components/note/NoteStyleModal';
import TemplatePickerModal from '../../components/common/TemplatePickerModal';
import fileHistoryService from '../../services/fileHistoryService';
import Realm from 'realm';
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
 * - 排序无法下推 Realm（title/type/size）时，保持既有「一次性取全量 summary + JS 侧 sortNotes」，
 *   避免跨页顺序不一致（详见 resolveListSortPolicy）。
 * - 任何异常 / 空结果依然回退 getAllNotes()，保证最坏情况与今天一致。
 *
 * @param {string} [sortOption] 当前 UI 排序 id
 * @returns {Promise<Object>} { success, data, isOffline, paginated?, hasMore? }
 */
const loadNotesListPayload = async (sortOption) => {
  const policy = resolveListSortPolicy(sortOption);

  // —— 可下推排序：Realm 侧排序 + 只取第一页 ——
  if (policy.paginated) {
    try {
      const page = await getNoteSummariesFromOfflineStorage({
        skip: 0,
        limit: LIST_PAGE_SIZE,
        sort: policy.sort,
      });
      const data = Array.isArray(page) ? page : [];
      const untaggedCount = data.filter(isUntaggedSummary).length;

      if (untaggedCount > 0) {
        // 未打标保护：本次回退全量渲染（不回归），并触发一次后台自愈回填
        console.log(
          `HomeScreen: 首页 ${untaggedCount}/${data.length} 条缺少预览元数据（未打标），` +
          '回退到 getAllNotes() 并触发后台自愈回填',
        );
        return withPreviewSelfHealFlag(notesApi.getAllNotes(), untaggedCount);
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
      return notesApi.getAllNotes();
    }
  }

  // —— 不可下推排序：保持既有一次性全量（顺序由 JS 侧 sortNotes 决定）——
  try {
    console.log(`HomeScreen: 当前排序无法下推 Realm（${policy.reason}），一次性加载全量 summary`);
    const collected = [];
    let skip = 0;

    for (;;) {
      const page = await notesApi.getAllNotesSummaries({ skip, limit: LIST_SUMMARY_LIMIT });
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
      return notesApi.getAllNotes();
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
      return withPreviewSelfHealFlag(notesApi.getAllNotes(), untaggedCount);
    }

    console.log('HomeScreen: 使用轻量 summary 列表，条数:', collected.length);
    return { success: true, data: collected, isOffline: true, source: 'summary' };
  } catch (summaryError) {
    console.warn('HomeScreen: 加载轻量 summary 失败，回退到 getAllNotes():', summaryError);
  }

  return notesApi.getAllNotes();
};

const HomeScreen = ({ navigation }) => {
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
  // 列表分页状态（仅 Realm 可下推排序生效；不可下推排序一次性全量，hasMore 恒为 false）
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(null);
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
  const columnCount = isLandscape ? 4 : 3;
  const gridGap = 10;
  const gridItemWidth = useMemo(() => {
    const totalPadding = 32; // 左右两侧各16
    const totalGap = (columnCount - 1) * gridGap;
    return (screenWidth - totalPadding - totalGap) / columnCount;
  }, [screenWidth, columnCount]);

  const validNotes = useMemo(
    () => (notes || []).filter(note => note && (note._id || note.id)),
    [notes]
  );

  // 横屏固定4列、竖屏固定3列：不足用占位项补齐，保持一行列数视觉稳定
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
  const [showCreateOptions, setShowCreateOptions] = useState(false);
  const [showCardTypeModal, setShowCardTypeModal] = useState(false);
  const [showCanvasStyleModal, setShowCanvasStyleModal] = useState(false);
  const [showNoteStyleModal, setShowNoteStyleModal] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [sortOption, setSortOption] = useState('updated_desc');
  // 与 sortOption 同步的 ref：避免把 sortOption 加进 loadNotes 依赖而让初始化 effect 反复重跑。
  // 注意：这两个 ref 必须声明在 sortOption 之后（WS-R 修正了原先「先用后声明」的 TDZ 顺序，
  // 原顺序会让组件首次渲染直接抛 ReferenceError）。
  const sortOptionRef = useRef(sortOption);
  // 当前列表数据对应的排序 key（避免「仅 ref 同步」触发重复加载）
  const loadedSortKeyRef = useRef(sortOption);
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
  const homeState = isLoading ? 'loading' : validNotes.length === 0 ? 'empty' : 'ready';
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
  }, []);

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

  // 处理模板选择
  const handleSelectTemplate = async (template) => {
    if (isNavigatingQuickEntry) {return;}
    setShowTemplatePicker(false);
    if (!template) {return;}

    // 处理模板内容中的占位符
    let content = template.content.replace(/\{\{date\}\}/g, new Date().toLocaleDateString());

    const realm = await realmService.getRealm();
    let newNote;
    // 写入侧打标（里程碑 5.1）：模板笔记同样产出列表预览元数据，
    // 否则首页轻量 summary 无法渲染这条笔记的摘要（会触发未打标保护整体回退）
    const templateNote = withLocalPreviewMetadata({
      _id: new Realm.BSON.UUID().toHexString(),
      title: template.title,
      content: content,
      created_at: new Date(),
      updated_at: new Date(),
      type: 'markdown', // 确保新笔记是Markdown类型
    });
    realm.write(() => {
      newNote = realm.create('Note', templateNote);
    });

    if (newNote) {
      navigation.navigate('CardNote', {
        noteId: newNote._id,
        title: newNote.title || '新建笔记',
      });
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
    try {
      // 注意：setIsLoading(true) 已经在调用此方法的地方设置
      console.log('开始加载笔记...');

      // 设置超时，确保不会一直等待API响应
      const timeoutPromise = new Promise((resolve) => {
        setTimeout(() => {
          console.log('加载笔记超时，尝试从备份恢复');
          resolve({ success: false, timeout: true });
        }, 10000); // 10秒超时，增加超时时间
      });

      // 首先尝试从本地存储获取「轻量 summary」列表（里程碑 5.1：列表字段裁剪 + 正文延迟加载）。
      // summary 不含 content/pages/strokeData；任何异常或空结果都会自动回退到全量 getAllNotes()，
      // 因此最坏情况与改动前完全一致。
      const offlineResponse = await Promise.race([
        loadNotesListPayload(sortOptionRef.current),
        timeoutPromise,
      ]);

      // 记录本次数据的排序 / 分页状态：timeout 与各类回退分支一律视为「已取全量、无更多」
      const paginatedPayload = Boolean(offlineResponse && offlineResponse.paginated === true);
      listCursorRef.current = paginatedPayload && Array.isArray(offlineResponse.data)
        ? offlineResponse.data.length
        : 0;
      setHasMore(Boolean(offlineResponse && offlineResponse.hasMore));
      setLoadMoreError(null);
      loadedSortKeyRef.current = sortOptionRef.current;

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
            }
          } catch (mongoError) {
            console.log('从MongoDB获取备份笔记失败，但这是正常的，因为可能是新用户:', mongoError);
            // 对于新用户，返回空数组而不是错误
            dispatch(setNotesAction([]));
          }

          setIsLoading(false);
          return; // 提前返回，避免重复设置 isLoading
        } catch (backupError) {
          console.error('从AsyncStorage恢复备份失败:', backupError);
          dispatch(setNotesAction([]));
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
      // 不显示弹窗，避免影响用户体验
      console.error('错误详情:', error);

      // 加载失败时，返回空数组
      console.log('加载失败，返回空数组');
      dispatch(setNotesAction([]));
      setIsLoading(false);
    }
    // 不在这里设置 setIsLoading(false)，因为调用方会在 finally 块中设置
  }, [dispatch, startIntelligentPreload]);

  // 始终保持 reloadNotesRef 指向最新的 loadNotes（自愈重载复用同一条加载路径）
  useEffect(() => {
    loadNotesRef.current = loadNotes;
  }, [loadNotes]);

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

  // 当笔记或排序选项变化时，重新排序
  useEffect(() => {
    console.log('HomeScreen: 重新排序触发，原因:', {
      allNotesLength: allNotes ? allNotes.length : 0,
      sortOption,
      isLoading,
      notesStateLoading: notesState.isLoading,
      fileHistoryCacheLength: fileHistoryCache.length,
    });

    if (!allNotes || allNotes.length === 0) {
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
      const ordered = [...allNotes].sort(comparator);
      console.log('HomeScreen: 按 Realm 等价排序排列已加载 summary:', ordered.length, '条');
      setNotes(ordered);
      return;
    }

    const sortedNotes = sortNotes(allNotes, sortOption);
    console.log('HomeScreen: 排序完成，结果:', sortedNotes.length, '条笔记');
    console.log('HomeScreen: 排序后前3条:', sortedNotes.slice(0, 3).map(n => n.title || n.name));
    setNotes(sortedNotes);
  }, [allNotes, sortOption, isLoading, notesState.isLoading, fileHistoryCache, forceUpdate, sortNotes]);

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

    try {
      const page = await getNoteSummariesFromOfflineStorage({
        skip,
        limit: LIST_PAGE_SIZE,
        sort: policy.sort,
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
      setLoadMoreError((moreError && moreError.message) || '加载失败，请重试');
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
              Alert.alert('成功', '导入PDF成功');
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

            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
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

          Alert.alert('导入成功', 'Word文档已成功转换为PDF并导入，您可以在主页中查看');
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
          Alert.alert('导入成功', 'PPT演示文稿已成功导入，您可以在主页中查看');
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

  // 导入Markdown/TXT 文件
  const importMarkdown = useCallback(async () => {
    try {
      const mdTypes = Platform.select({ ios: ['net.daringfireball.markdown', types.plainText], android: ['text/markdown', 'text/plain'] });
      let results = await DocumentPicker.pick({ type: mdTypes, allowMultiSelection: false, mode: 'import', copyTo: 'documentDirectory' });
      const okExt = (name = '') => /\.(md|markdown|txt)$/i.test(name);
      if (!results || results.length === 0 || !okExt(results[0]?.name || results[0]?.fileCopyUri || '')) {
        try { results = await DocumentPicker.pick({ type: [types.allFiles], allowMultiSelection: false, mode: 'import', copyTo: 'documentDirectory' }); } catch (err) {
          console.error('导入Markdown文件失败:', err);
          Alert.alert('导入失败', '无法选择文件，请检查权限或重试。');
          return;
        }
      }
      if (results && results.length > 0) {
        const file = results[0];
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
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          is_synced: false,
          is_deleted: false, // 确保笔记未被删除
          is_offline: true,
          imported: true,
          preview_image: null,
          metadata: JSON.stringify({ filePath: file.uri || file.fileCopyUri, fileSize: file.size || null, lastOpenedTime: new Date().toISOString() }),
          tags: [],
        };
        // 写入侧打标：Markdown/TXT 导入同样补列表预览元数据
        const taggedLocalNote = withLocalPreviewMetadata(localNote);
        try {
          const realm = await realmService.getRealm();
          realm.write(() => {
            // 使用'modified'模式：如果Note已存在则更新，不存在则创建
            realm.create('Note', taggedLocalNote, 'modified');
          });
          console.log('HomeScreen: Markdown文件保存成功:', { action: 'saveNote', id: localNote._id || localNote.id, type: localNote.file_type || localNote.type });
        } catch (e) {
          console.warn('HomeScreen: Markdown文件保存失败:', e);
        }

        // 使用addNote添加单个笔记，避免覆盖现有数据（用打标后的对象，保证 Redux 与本地库一致）
        dispatch(addNote(taggedLocalNote));
        console.log('HomeScreen: Markdown文件导入完成，笔记ID:', localNote._id);

        // 日志已在上面的try-catch块中输出
        Alert.alert('成功', '已添加到列表，点击即可打开预览');
      }
    } catch (error) {
      if (error.code !== 'DOCUMENT_PICKER_CANCELED') {
        console.error('导入Markdown/TXT失败:', error);
        Alert.alert('错误', error.message || '导入失败，请稍后重试');
      }
    }
  }, [dispatch]);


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

        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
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
      Alert.alert('成功', '导入Word文档成功（本地模式）');
    } catch (error) {
      console.error('本地导入失败:', error);
      setIsLoading(false);
      Alert.alert('错误', '本地导入失败: ' + (error.message || '未知错误'));
    }
  };

  // 优化的笔记项组件，使用memo避免不必要的重新渲染
  const NoteItem = memo(({ item, index, onPress, onLongPress }) => {
    const renderContentPreview = () => {
      // summary 形态直接用写入侧生成的 previewText，避免为渲染预览而读取正文；
      // 老形态回退到实时剥离 markdown（行为与改动前一致）
      const previewText = getItemPreviewText(item);
      if (!previewText) {return null;}
      return (
        <Text style={styles.noteSnippet} numberOfLines={3}>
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

        // 格式化为 "YYYY/M/D HH:MM AM/PM"
        const year = date.getFullYear();
        const month = date.getMonth() + 1;
        const day = date.getDate();
        const hours = date.getHours();
        const minutes = date.getMinutes();
        const ampm = hours >= 12 ? 'PM' : 'AM';
        const formattedHours = hours % 12 || 12;

        return `${year}/${month}/${day} ${formattedHours}:${minutes.toString().padStart(2, '0')} ${ampm}`;
      } catch (error) {
        console.error('日期格式化错误:', error);
        return dateString; // 出错时返回原始字符串
      }
    };

    // 处理文件点击（异步：轻量 summary 的正文需要按 id 延迟加载）
    const handleFilePress = async (item) => {
      // 记录「最近访问」（WS-T）：单字段写入 Note.last_opened_at，不 await、不阻塞导航
      markNoteOpenedAt(item && (item._id || item.id));

      // 统一提取可能的文件 uri
      const possibleUris = [item.file_uri, item.uri, item.path, item.file_path, item.url].filter(Boolean);

      // 文件类型判定（统一小写）
      const name = (item.file_name || item.title || '').toLowerCase();
      const uri = (possibleUris[0] || '').toLowerCase();
      const type = (item.file_type || item.type || '').toLowerCase().trim();

      const isPdf = type === 'pdf' || name.endsWith('.pdf') || uri.endsWith('.pdf');
      const isDoc = ['doc', 'docx', 'word'].some(t => type === t) || name.endsWith('.doc') || name.endsWith('.docx') || uri.endsWith('.doc') || uri.endsWith('.docx');
      const isPpt = ['ppt', 'pptx'].some(t => type === t) || name.endsWith('.ppt') || name.endsWith('.pptx') || uri.endsWith('.ppt') || uri.endsWith('.pptx');
      const isMd  = ['markdown', 'txt', 'text'].some(t => type === t) || name.endsWith('.md') || name.endsWith('.markdown') || name.endsWith('.txt') || uri.endsWith('.md') || uri.endsWith('.markdown') || uri.endsWith('.txt');

      const detection = {
        fileName: item.file_name || item.title || '',
        fileType: item.file_type || item.type || '',
        fileUri: possibleUris[0] || null,
        detectedType: { isPdf, isDoc, isPpt, isMd },
      };
      console.log('File type detection:', detection);

      if (!possibleUris.length && (isPdf || isDoc || isPpt || isMd)) {
        console.log('Routing decision:', { decision: 'invalid-file-uri', ...detection });
        Alert.alert('文件错误', '无法打开文件，路径不存在或导入失败。请删除后重新导入。');
        return;
      }

      if (isPdf) {
        const params = {
          uri: possibleUris[0],
          title: item.title || (item.file_name ? item.file_name.split('.')[0] : '未命名PDF'),
          noteId: item._id || item.id || `temp_${Date.now()}`,
        };
        console.log('Navigation params:', { screen: 'PDFViewer', params });
        navigation.navigate('PDFViewer', params);
        return;
      }
      if (isDoc) {
        const params = {
          uri: possibleUris[0],
          title: item.title || (item.file_name ? item.file_name.split('.')[0] : '未命名文档'),
          noteId: item._id || item.id || `temp_${Date.now()}`,
          type: name.endsWith('.docx') || uri.endsWith('.docx') ? 'docx' : 'doc',
        };
        console.log('Navigation params:', { screen: 'DocViewer', params });
        navigation.navigate('DocViewer', params);
        return;
      }
      if (isPpt) {
        const params = {
          uri: possibleUris[0],
          title: item.title || (item.file_name ? item.file_name.split('.')[0] : '演示文稿'),
          noteId: item._id || item.id || `temp_${Date.now()}`,
          type: 'pptx',
        };
        console.log('Navigation params:', { screen: 'PPTViewer', params });
        navigation.navigate('PPTViewer', params);
        return;
      }
      if (isMd) {
        const params = {
          uri: possibleUris[0],
          title: item.title || (item.file_name ? item.file_name.split('.')[0] : 'Markdown'),
          noteId: item._id || item.id || `temp_${Date.now()}`,
        };
        console.log('Navigation params:', { screen: 'MarkdownViewer', params });
        navigation.navigate('MarkdownViewer', params);
        return;
      }

      if (item.type === 'canvas') {
        const noteId = item._id || item.id || `temp_${Date.now()}`;
        navigation.navigate('InfiniteCanvas', { noteId, title: item.title || '无限草稿' });
        return;
      }

      if (item.type === 'paged_note' || item.noteType === 'paged_note') {
        const noteId = item._id || item.id || `temp_${Date.now()}`;
        navigation.navigate('FluidPagedNote', {
          noteId,
          title: item.title || '新建笔记',
          noteStyle: item.noteStyle || 'blank',
        });
        return;
      }

      if (item.type === 'card' || item.noteType === 'card') {
        const noteId = item._id || item.id || `temp_${Date.now()}`;
        // summary 形态没有 content：按 id 延迟加载正文，失败回退空串（不阻断导航）
        const content = await resolveItemContent(item, notesApi.getById);
        navigation.navigate('CardNote', {
          noteId,
          title: item.title || '新建卡片笔记',
          content,
        });
        return;
      }

      // 默认情况：如果没有明确的类型，尝试根据内容判断或创建为卡片笔记
      console.warn('未识别的笔记类型，使用默认处理:', {
        type: item.type,
        noteType: item.noteType,
        file_type: item.file_type,
      });

      // 如果有内容但没有明确类型，当作卡片笔记处理
      const noteId = item._id || item.id || `temp_${Date.now()}`;
      // summary 形态没有 content：按 id 延迟加载正文，失败回退空串（不阻断导航）
      const content = await resolveItemContent(item, notesApi.getById);
      navigation.navigate('CardNote', {
        noteId,
        title: item.title || '笔记',
        content,
      });
    };


    // 统一使用外层计算宽度，确保横4竖3的列宽稳定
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
        ]}
      >
        <TouchableOpacity
          style={styles.coverTouchable}
          onPress={() => handleFilePress(item)}
          onLongPress={onLongPress}
          activeOpacity={0.7}
        >
          {renderCover()}

          <Text style={[styles.noteTitle, { color: colors.text }]} numberOfLines={1}>
            {item.title || item.name || (item.file_name ? item.file_name.split('.')[0] : '未命名笔记')}
          </Text>

          <View style={styles.noteFooter}>
            <Text style={[styles.noteDate, { color: colors.textSecondary }]}>
              {formatDate(item.updatedAt || item.updated_at)}
            </Text>

            <View style={styles.actionButtons}>
              <TouchableOpacity
                onPress={(e) => {
                  e.stopPropagation();
                  handleRenameNote(item);
                }}
                style={[styles.actionButton, { backgroundColor: 'rgba(33, 150, 243, 0.1)' }]}
                hitSlop={{ top: 10, right: 5, bottom: 10, left: 5 }}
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
      prevProps.item?.updated_at === nextProps.item?.updated_at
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
        updated_at: new Date().toISOString(),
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
              console.error('后台更新数据库失败，但UI已更新:', error);
              // 静默处理，不打扰用户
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
              // 根据笔记类型执行不同的导出操作
              if (note.file_uri) {
                // 如果是文件类型的笔记，直接导出文件
                const RNFS = require('react-native-fs');
                const fileName = note.title || '导出文件';
                const destPath = `${RNFS.DownloadDirectoryPath}/${fileName}${getFileExtension(note.file_uri)}`;

                await RNFS.copyFile(note.file_uri, destPath);
                Alert.alert('成功', `文件已导出到: ${destPath}`);
              } else {
                // 如果是文本笔记，导出为TXT文件
                const RNFS = require('react-native-fs');
                const fileName = `${note.title || '笔记'}.txt`;
                const destPath = `${RNFS.DownloadDirectoryPath}/${fileName}`;

                // 导出前按 id 延迟加载正文：summary 形态没有 content，
                // 失败回退空串，绝不阻断导出流程（里程碑 5.1）
                const content = await resolveItemContent(note, notesApi.getById);
                await RNFS.writeFile(destPath, content, 'utf8');
                Alert.alert('成功', `笔记已导出到: ${destPath}`);
              }
            } catch (error) {
              console.error('导出笔记失败:', error);
              Alert.alert('错误', '导出失败，请稍后重试');
            }
          },
        },
        {
          text: '分享',
          onPress: () => {
            // 分享功能可以在这里实现
            Alert.alert('提示', '分享功能即将推出');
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
        '确定要删除这个笔记吗？此操作无法撤销。',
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
                // 1. 立即更新UI，提供快速响应
                dispatch(deleteNote(id));
                const updatedNotes = notes.filter(note => {
                  const noteId = note._id || note.id;
                  return noteId !== id;
                });
                setNotes(updatedNotes);

                // 2. 在后台执行API删除
                setTimeout(async () => {
                  try {
                    await notesApi.deleteNote(id);
                    console.log('笔记已从后台删除:', id);
                  } catch (deleteError) {
                    console.warn('后台删除失败，但UI已更新:', deleteError);
                    // 如果后台删除失败，可以考虑回滚UI状态
                    // 但为了用户体验，这里选择静默处理
                  }
                }, 0);

              } catch (error) {
                console.error('删除笔记失败:', error);
                Alert.alert('错误', '删除失败: ' + (error.message || '未知错误'));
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

  // 渲染空状态的欢迎界面
  const renderEmptyState = () => (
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
          testID="entry.knowledgeGraph.home"
        >
          <Text style={[styles.aiAssistantButtonText, { color: colors.onSecondary || '#FFFFFF' }]}>查看图谱</Text>
          <Icon name="arrow-forward-outline" size={18} color={colors.onSecondary || '#FFFFFF'} />
        </TouchableOpacity>
      </View>
    </View>
  );

  // 渲染加载指示器
  const renderLoader = () => {
    if (isLoading) {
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

    return (
      <NoteItem
        item={item}
        index={index}
        onPress={() => {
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
              const noteType = item.noteType || item.note_type || 'card';
              // summary 形态没有 content：先按 id 延迟加载正文，失败回退空串（不阻断导航）
              const content = await resolveItemContent(item, notesApi.getById);

              if (noteType === 'paged_note') {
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
          Alert.alert(
            '笔记操作',
            `选择对"${item.title || '未命名笔记'}"的操作`,
            [
              { text: '重命名', onPress: () => handleRenameNote(item) },
              { text: '导出/分享', onPress: () => handleExportNote(item) },
              { text: '删除', onPress: () => handleDeleteNote(item._id || item.id), style: 'destructive' },
              { text: '取消', style: 'cancel' },
            ]
          );
        }}
      />
    );
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      testID="screen.home"
    >
      <View testID={`state.home.state.${homeState}`} />
      <View testID={`state.home.loading.visibility.${isLoading ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.createOptions.visibility.${showCreateOptions ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.processingProgress.visibility.${showProcessingProgress ? 'visible' : 'hidden'}`} />
      <View testID={`state.home.quickNavigation.visibility.${isNavigatingQuickEntry ? 'visible' : 'hidden'}`} />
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
        {/* RISK-VOICE-001：语音搜索入口（此前 VoiceSearchScreen 无任何可达入口） */}
        <TouchableOpacity
          style={styles.voiceEntryButton}
          onPress={() => guardQuickNavigate('VoiceSearch')}
          disabled={isNavigatingQuickEntry}
          accessibilityLabel="语音搜索"
          testID="action.home.voiceSearch"
        >
          <Icon name="mic-none" size={22} color={colors.primary} />
        </TouchableOpacity>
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

      {/* 可滚动内容区域 */}
      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={styles.scrollContentContainer}
        showsVerticalScrollIndicator={true}
        bounces={true}
        onScroll={handleListScroll}
        scrollEventThrottle={16}
      >
        {validNotes.length > 0 ? (
          <FlatList
            key={`flatlist-${isLandscape ? 'landscape' : 'portrait'}-${columnCount}`}
            data={gridNotes}
            renderItem={renderNoteItem}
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
            contentContainerStyle={styles.listContainer}
            numColumns={columnCount}
            columnWrapperStyle={[
              styles.columnWrapper,
              { justifyContent: 'flex-start' },
            ]}
            getItemLayout={(_, index) => ({
              length: gridItemWidth,
              offset: gridItemWidth * Math.floor(index / columnCount),
              index,
            })}
            scrollEnabled={false} // 禁用FlatList的滚动，由外层ScrollView处理
            // 分页（WS-P）：触底加载下一页；非滚动列表里 onEndReached 可能提前触发，
            // 因此 handleEndReached 里用「刚滚动到触底」兜底，真正可靠的触发点是外层 ScrollView 的 onScroll
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.5}
            // 性能优化配置
            removeClippedSubviews={true}
            maxToRenderPerBatch={6}
            updateCellsBatchingPeriod={100}
            initialNumToRender={12}
            windowSize={10}
          />
        ) : (
          renderEmptyState()
        )}

        {/* 分页（WS-P）：hasMore 为真时必须有可见的「加载更多」，绝不静默截断 */}
        {hasMore || isLoadingMore || loadMoreError ? (
          <View style={styles.loadMoreContainer} testID="state.home.loadMore.container">
            {loadMoreError ? (
              <TouchableOpacity
                style={styles.loadMoreButton}
                onPress={handleLoadMore}
                disabled={isLoadingMore}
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
                testID="action.home.loadMore"
              >
                <Icon name="chevron-down" size={16} color={colors.primary} />
                <Text style={[styles.loadMoreText, { color: colors.primary }]}>加载更多</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}
      </ScrollView>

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
          onCreateCardNote={createCardNote}
          onCreateFromTemplate={openTemplatePicker}
          onCreateLinedNote={() => Alert.alert('提示', '普通笔记功能已移除，请使用Markdown导入')}
          onImportMarkdown={importMarkdown}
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
  noteTitle: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
    marginBottom: 2,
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
