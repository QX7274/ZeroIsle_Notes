/**
 * 分页笔记 - 原生实现版本
 *
 * 核心特性：
 * - 原生绘制引擎（GPU 加速）
 * - 统一手势与输入处理
 * - 历史笔画离屏缓存
 * - 样式保持（横线/网格/点阵/Cornell）
 * - 压感与预测支持
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  Alert,
  Modal,
  requireNativeComponent,
  AppState,
  findNodeHandle,
  TouchableOpacity,
} from 'react-native';

const RNNativePagedNoteView = requireNativeComponent('NativePagedNoteView');

/**
 * NA-SEARCH-12：页面文本（含 OCR 插入文本）变化后刷新该笔记的搜索索引。
 * 索引失败只告警，绝不阻断页面保存。
 */
const refreshNoteSearchIndex = (realm, targetNoteId) => {
  try {
    const indexedNote = realm.objectForPrimaryKey('Note', targetNoteId);
    if (indexedNote) {
      upsertNoteIndexSafe(realm, indexedNote);
    }
  } catch (indexError) {
    console.warn('[PagedNote] 刷新搜索索引失败:', indexError?.message || indexError);
  }
};
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { useAutoSaveTimer } from '../../hooks/useAutoSaveTimer';
import { useDispatch, useSelector } from 'react-redux';
import { addNote } from '../../redux/slices/notesSlice';
import { recognizeTextInRegion } from '../../native/recognitionBridge';
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import realmService from '../../services/database/realmService';
import permanentStorageBridge from '../../native/permanentStorageBridge';
import { upsertNoteIndexSafe } from '../../services/search/noteIndexService';
import ViewerLayout from '../../components/viewer/ViewerLayout';
import {
  startMeasurement,
  finishMeasurement,
} from '../../utils/performanceMonitor';
import BackButton from '../../components/viewer/BackButton';
import SaveButton from '../../components/common/SaveButton';
import LoadingIndicator from '../../components/common/LoadingIndicator';
import NoteTitleEditorModal from '../../components/note/NoteTitleEditorModal';
import {
  buildShareImageFileName,
  shareViewAsImage,
} from '../../utils/shareViewAsImage';
import {
  buildSharePdfFileName,
  shareViewAsPdf,
} from '../../utils/shareViewAsPdf';


// 导入原生工具栏桥接Hook
import { useNativeToolbarBridge, SELECTED_STROKE_MOVE_STEP } from '../../hooks/useNativeToolbarBridge';
import PageControl from '../../components/viewer/PageControl';
import PagedNotePageManager from '../../components/note/PagedNotePageManager';
import ZoomIndicator from '../../components/common/ZoomIndicator';
import { useAutoSaveOnExit } from '../../hooks/useAutoSaveOnExit';
import notesApi from '../../services/api/notesApi';

// 导入内存监控服务
import MemoryMonitor from '../../services/memory/MemoryMonitor';

// NA-PAGED-10：与原生 styleConfig.background 的取值保持一致。
const PAGE_STYLE_OPTIONS = Object.freeze([
  {key: 'blank', label: '空白'},
  {key: 'lined', label: '横线'},
  {key: 'grid', label: '网格'},
  {key: 'dotted', label: '点阵'},
]);
import {
  buildPagedNoteRecord,
  buildPagedNoteStoragePayload,
  MAX_PAGED_NOTE_PAGES,
  resolvePagedNotePageState,
  resolveExportedUiPage,
} from './pagedNoteHelpers';
import {
  PAGE_MANAGER_OPERATIONS,
  normalizePagedPages,
  applyPagedPageOperation,
  buildPagedPagesPayload,
} from './pagedNotePageOps';
import { generateNoteDataHash } from '../../services/data/noteDataHash';
import { resolveLocalOwnerId, markNoteOpenedAt } from '../../services/offline/getNotes';
import {
  buildNotePreview,
  mergePreviewMetadata,
  withPreviewMetadata,
} from '../../models/utils/notePreview';


const SkiaPagedCanvasScreenNative = ({ route, navigation }) => {
  const { title, noteId, noteStyle, createNew, fromFileHistory } = route.params || {};
  const { colors } = useTheme();
  const dispatch = useDispatch();
  const autoSaveEnabled = useSelector(
    state => state.settings?.autoSave !== false
  );

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  // NA-PAGED-08：currentPage 统一为 1 基（原生 onPageChange/onReady 上报 0 基索引，进入 JS 时 +1）。
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  // NA-PAGED-04：纸张样式以落库的 pageStyle 为准；路由参数只在新建时提供初始值。
  const [pageStyle, setPageStyle] = useState(noteStyle || 'blank');
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [showZoomIndicator, setShowZoomIndicator] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastStrokeId, setLastStrokeId] = useState(null);
  // 撤销/重做可用状态：此前分页画布从不接收原生历史事件，导致撤销按钮永远是灰的
  const [toolbarHistoryState, setToolbarHistoryState] = useState({ canUndo: false, canRedo: false });
  const [selectedStrokeIds, setSelectedStrokeIds] = useState([]);

  // NA-PAGED-06：页面管理面板（新增/删除/重排/复制页）
  const [pageManagerVisible, setPageManagerVisible] = useState(false);
  // NA-PAGED-10：创建后更换纸张背景（原生 styleConfig.background 支持 blank/lined/grid/dotted）。
  const [pageStylePickerVisible, setPageStylePickerVisible] = useState(false);
  // NA-PAGED-07：标题重命名与图片导出/分享。
  // 路由 title 只用于初始值与加载副作用；displayTitle 是界面与保存使用的当前标题。
  // 保存回调通过 ref 读取标题，避免把 displayTitle 放进初始化 effect 的依赖而触发重载。
  const [displayTitle, setDisplayTitle] = useState(title || '分页笔记');
  const displayTitleRef = useRef(title || '分页笔记');
  const [titleEditorVisible, setTitleEditorVisible] = useState(false);
  const [shareImageBusy, setShareImageBusy] = useState(false);
  // NA-PAGED-07：PNG 与 PDF 都调用 captureRef，共用一个「导出中」闸门，
  // 避免两次截图同时操作同一个原生视图。
  const [exportPdfBusy, setExportPdfBusy] = useState(false);
  const [pageManagerBusy, setPageManagerBusy] = useState(false);
  const [pageManagerPages, setPageManagerPages] = useState([]);
  const [pageManagerError, setPageManagerError] = useState(null);

  // 区域选择相关状态
  const [isSelectingRegion, setIsSelectingRegion] = useState(false);
  const [selectionRect, setSelectionRect] = useState(null);
  const selectionStartRef = useRef(null);
  const pendingOCRResolverRef = useRef(null);

  const noteViewRef = useRef(null);
  const exportDebounceTimerRef = useRef(null);
  const exportInFlightRef = useRef(false);
  const lastExportAtRef = useRef(0);
  const pendingExportReasonRef = useRef(null);
  // AUD-A-006：手动保存必须等到原生导出并落库后才算成功。
  const exportWaitersRef = useRef([]);


  // ========== 使用原生工具栏桥接Hook ==========
  const toolbarPropsBase = useNativeToolbarBridge(noteViewRef, 'paged', {
    currentPage,
    totalPages,
    historyState: toolbarHistoryState,
    onHistoryStateChange: setToolbarHistoryState,
  });

  const onRequestRegionOCR = useCallback(async () => {
    try {
      return await new Promise((resolve) => {
        setSelectionRect(null);
        selectionStartRef.current = null;
        setIsSelectingRegion(true);
        pendingOCRResolverRef.current = resolve;
      });
    } catch (e) {
      console.error('[PagedNote] performRegionOCR failed:', e);
      return '';
    }
  }, []);

  const onRequestStrokeRecognition = useCallback(async () => {
    try {
      return await toolbarPropsBase.requestRecognition({
        selection: 'latest',
        scope: 'latest',
        count: lastStrokeId ? 1 : 5,
      });
    } catch (err) {
      console.error('[PagedNote] Manual handwriting recognition failed:', err);
      Alert.alert('错误', err?.message || '手写识别失败');
      return '';
    }
  }, [lastStrokeId, toolbarPropsBase]);

  /**
   * 选中笔迹的操作（删除/复制/完成）。
   *
   * 此前这里只有 selectedStrokeIds，却没有把它接到任何命令通道上，
   * 于是工具栏的「删除/复制」只能显示成「暂不支持」——
   * 原生其实一直会上报选中结果，缺的只是这条操作回路。
   * 现在把它接到 bridge 暴露的真实派发器上。
   */
  const onSelectedStrokesAction = useCallback((actionId, strokeIds) => {
    const ids = Array.isArray(strokeIds) ? strokeIds : [];
    if (ids.length === 0) {
      return;
    }
    if (actionId === 'delete') {
      toolbarPropsBase.onDeleteSelectedStrokes?.(ids);
      setSelectedStrokeIds([]);
      return;
    }
    if (actionId === 'duplicate') {
      toolbarPropsBase.onDuplicateSelectedStrokes?.(ids);
      return;
    }
    if (actionId === 'move') {
      // 主交互是拖拽；这里按固定步长微移，供无障碍与精确对齐使用。
      toolbarPropsBase.onMoveSelectedStrokes?.(ids, { dx: SELECTED_STROKE_MOVE_STEP, dy: 0 });
      return;
    }
    if (actionId === 'done') {
      toolbarPropsBase.onClearStrokeSelection?.();
      setSelectedStrokeIds([]);
    }
  }, [toolbarPropsBase]);

  // 工具栏属性单一来源：useNativeToolbarBridge 恒返回对象，region/handwriting 回调
  // 直接并入同一对象（RISK-NAV-002：不再保留恒被 `||` 短路掉的 safeToolbarProps 死代码）。
  const toolbarProps = useMemo(() => ({
    ...(toolbarPropsBase || {}),
    currentPage,
    totalPages,
    // 套索选中的笔迹（原生 onStrokesSelected 上报），供工具栏后续操作使用
    selectedStrokeIds,
    onSelectedStrokesAction,
    onRequestRegionOCR,
    onRequestStrokeRecognition,
  }), [
    toolbarPropsBase,
    currentPage,
    totalPages,
    selectedStrokeIds,
    onSelectedStrokesAction,
    onRequestRegionOCR,
    onRequestStrokeRecognition,
  ]);

  const zoomHideTimerRef = useRef(null);
  const handleRegionTouchStart = useCallback((e) => {
    const { pageX, pageY } = e.nativeEvent;
    selectionStartRef.current = { x: pageX, y: pageY };
    setSelectionRect({ x: pageX, y: pageY, width: 0, height: 0 });
  }, []);

  const handleRegionTouchMove = useCallback((e) => {
    if (!selectionStartRef.current) {return;}
    const { pageX, pageY } = e.nativeEvent;
    const start = selectionStartRef.current;
    const x = Math.min(start.x, pageX);
    const y = Math.min(start.y, pageY);
    const width = Math.abs(pageX - start.x);
    const height = Math.abs(pageY - start.y);
    setSelectionRect({ x, y, width, height });
  }, []);

  const persistNoteMeta = useCallback(async () => {
    if (!noteId) {return;}
    const realm = await realmService.getRealm();
    realm.write(() => {
      const note = realm.objectForPrimaryKey('Note', noteId);
      if (note) {
        Object.assign(note, {
          currentPage,
          totalPages,
          scale: zoomLevel,
          pageStyle: pageStyle || 'blank',
          updated_at: new Date(),
        });
      }
    });
  }, [noteId, currentPage, totalPages, zoomLevel, pageStyle]);

  // NA-PAGED-10：立即写入纸张样式，避免用户改完背景后杀进程丢失。
  const handleSelectPageStyle = useCallback(async (nextStyle) => {
    setPageStyle(nextStyle);
    setPageStylePickerVisible(false);
    if (!noteId) {return;}
    try {
      const realm = await realmService.getRealm();
      realm.write(() => {
        const note = realm.objectForPrimaryKey('Note', noteId);
        if (note) {
          note.pageStyle = nextStyle;
          note.updated_at = new Date();
        }
      });
    } catch (error) {
      console.warn('[PagedNote] 保存纸张样式失败:', error);
    }
  }, [noteId]);

  // NA-PAGED-07：重命名后走 notesApi.updateNote（本地写入 + 待同步队列 + 增量索引），
  // 失败回滚界面标题并明确提示，避免「看着改了、库里没改」。
  const handleRenameNote = useCallback(async nextTitle => {
    const trimmed = String(nextTitle || '').trim();
    if (!trimmed || trimmed === displayTitleRef.current) {
      setTitleEditorVisible(false);
      return;
    }
    const previous = displayTitleRef.current;
    displayTitleRef.current = trimmed;
    setDisplayTitle(trimmed);
    setTitleEditorVisible(false);
    if (!noteId) {
      return;
    }
    try {
      await notesApi.updateNote(noteId, { title: trimmed });
    } catch (error) {
      displayTitleRef.current = previous;
      setDisplayTitle(previous);
      Alert.alert('重命名失败', error?.message || '请稍后重试');
    }
  }, [noteId]);

  const handleShareImage = useCallback(async () => {
    if (shareImageBusy || exportPdfBusy) {
      return;
    }
    setShareImageBusy(true);
    try {
      await shareViewAsImage(noteViewRef.current, {
        fileName: buildShareImageFileName(displayTitleRef.current, '分页笔记'),
        title: displayTitleRef.current || '分页笔记',
      });
    } catch (error) {
      Alert.alert('分享失败', error?.message || '无法导出图片，请稍后重试');
    } finally {
      setShareImageBusy(false);
    }
  }, [shareImageBusy, exportPdfBusy]);

  const handleExportPdf = useCallback(async () => {
    if (shareImageBusy || exportPdfBusy) {
      return;
    }
    setExportPdfBusy(true);
    try {
      await shareViewAsPdf(noteViewRef.current, {
        fileName: buildSharePdfFileName(displayTitleRef.current, '分页笔记'),
        title: displayTitleRef.current || '分页笔记',
      });
    } catch (pdfError) {
      Alert.alert(
        '导出 PDF 失败',
        pdfError?.message || '无法生成 PDF，请稍后重试',
      );
    } finally {
      setExportPdfBusy(false);
    }
  }, [shareImageBusy, exportPdfBusy]);

  const dispatchExportNote = useCallback(() => {
    if (!noteViewRef.current || !noteId) {return false;}
    // 用命令名而不是数字 ID：iOS/Android 的原生侧都按名字查找命令，
    // 数字会在任一端静默丢弃（见 useNativeToolbarBridge 的 getCommandName 注释）。
    return toolbarPropsBase.exportNote(noteId);
  }, [noteId, toolbarPropsBase]);

  const scheduleExportNote = useCallback(async (reason, options = {}) => {
    const { immediate = false, minIntervalMs = 1200, timeoutMs = 15000 } = options;
    if (!hasUnsavedChanges || !noteId || !noteViewRef.current) {return undefined;}

    pendingExportReasonRef.current = reason;

    const waitForExportCompletion = () => new Promise(resolve => {
      const timer = setTimeout(() => {
        exportWaitersRef.current = exportWaitersRef.current.filter(waiter => waiter.timer !== timer);
        resolve({ success: false, error: '导出超时，笔迹可能尚未落盘' });
      }, timeoutMs);
      exportWaitersRef.current.push({ resolve, timer });
    });

    const runExport = async () => {
      if (!hasUnsavedChanges || exportInFlightRef.current) {return false;}
      exportInFlightRef.current = true;
      try {
        await persistNoteMeta();
        const dispatched = dispatchExportNote();
        if (!dispatched) {
          return false;
        }
        lastExportAtRef.current = Date.now();
        console.log(`[SkiaPagedCanvasScreenNative] 导出触发(${pendingExportReasonRef.current || 'unknown'})`);
        // 等待原生 onExportComplete/onError，确保笔迹真的落盘后才返回成功。
        return await waitForExportCompletion();
      } catch (err) {
        console.error('[SkiaPagedCanvasScreenNative] 导出调度失败:', err);
        return { success: false, error: err?.message || '导出调度失败' };
      } finally {
        exportInFlightRef.current = false;
        pendingExportReasonRef.current = null;
      }
    };

    if (immediate) {
      if (exportDebounceTimerRef.current) {
        clearTimeout(exportDebounceTimerRef.current);
        exportDebounceTimerRef.current = null;
      }
      return runExport();
    }

    const elapsed = Date.now() - lastExportAtRef.current;
    const waitMs = elapsed >= minIntervalMs ? minIntervalMs : (minIntervalMs - elapsed);

    if (exportDebounceTimerRef.current) {
      clearTimeout(exportDebounceTimerRef.current);
    }
    exportDebounceTimerRef.current = setTimeout(() => {
      exportDebounceTimerRef.current = null;
      runExport();
    }, waitMs);
    return undefined;
  }, [hasUnsavedChanges, noteId, persistNoteMeta, dispatchExportNote]);

  const settleExportCompletion = useCallback((result) => {
    const waiters = exportWaitersRef.current;
    exportWaitersRef.current = [];
    waiters.forEach(({ resolve, timer }) => {
      clearTimeout(timer);
      resolve(result);
    });
  }, []);

  /**
   * NA-PAGED-06：请求一份最新的页面快照。
   *
   * 页面结构只能以原生侧为准（用户可能刚画了新笔迹），因此先触发一次 exportNote，
   * 等 onExportComplete 把完整页面 JSON 交回来。若有导出正在进行，直接复用那一次。
   */
  const requestPagesSnapshot = useCallback(async () => {
    const waiter = new Promise(resolve => {
      const timer = setTimeout(() => {
        exportWaitersRef.current = exportWaitersRef.current.filter(entry => entry.timer !== timer);
        resolve({ success: false, error: '导出超时' });
      }, 15000);
      exportWaitersRef.current.push({ resolve, timer });
    });

    if (!exportInFlightRef.current) {
      exportInFlightRef.current = true;
      try {
        await persistNoteMeta();
        if (!dispatchExportNote()) {
          settleExportCompletion({ success: false, error: '原生组件未就绪' });
        }
      } catch (snapshotError) {
        settleExportCompletion({
          success: false,
          error: snapshotError?.message || '导出页面失败',
        });
      } finally {
        exportInFlightRef.current = false;
      }
    }

    const result = await waiter;
    return result && result.success && result.data ? result.data : null;
  }, [dispatchExportNote, persistNoteMeta, settleExportCompletion]);

  const handleRegionTouchEnd = useCallback(() => {
    // Selection is complete, wait for user to confirm or cancel
  }, []);


  // 初始化笔记
  useEffect(() => {
    console.log('[SkiaPagedCanvasScreenNative] 初始化原生分页笔记', { title, noteId, noteStyle, createNew });

    // 启动内存监控
    MemoryMonitor.startMonitoring();

    // 添加内存清理回调
    MemoryMonitor.addCleanupCallback(async () => {
      console.log('[SkiaPagedCanvasScreenNative] 执行内存清理...');
      // 清理不必要的缓存和临时数据
      if (noteViewRef.current) {
        // 原生端没有 cleanupMemory 命令；数字 8 在 Android 上会被当成
        // setCurrentTool（切错工具），因此这里只做 JS 侧清理，不再误发命令。
        try {
          lastExportAtRef.current = 0;
        } catch (err) {
          console.error('[SkiaPagedCanvasScreenNative] 内存清理失败:', err);
        }
      }
    });

    if (createNew && noteId) {
      // 创建新笔记并保存
      createNewNote();
    } else if (noteId) {
      // 记录「最近访问」（WS-U）：打开既有分页笔记才写；createNew 分支不记（新建不算访问）
      markNoteOpenedAt(noteId);
      loadNote(noteId);
    }
  }, [createNew, createNewNote, loadNote, noteId, noteStyle, title]);

  // ✅ 监听屏幕焦点变化，失焦时触发一次立即导出
  useEffect(() => {
    const unsubscribeFocus = navigation.addListener('focus', () => {
      console.log('[SkiaPagedCanvasScreenNative] 屏幕获得焦点');
    });

    const unsubscribeBlur = navigation.addListener('blur', () => {
      console.log('[SkiaPagedCanvasScreenNative] 屏幕失去焦点，触发保存...');
      scheduleExportNote('blur', { immediate: true });
    });

    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation, scheduleExportNote]);

  // ✅ 监听应用状态变化，应用进入后台时触发立即导出
  useEffect(() => {
    const handleAppStateChange = (nextAppState) => {
      if (nextAppState === 'background') {
        console.log('[SkiaPagedCanvasScreenNative] 应用进入后台，触发保存...');
        scheduleExportNote('app-background', { immediate: true });
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription?.remove();
    };
  }, [scheduleExportNote]);

  // 添加到文件历史（进入页面或标题变化时）
  useEffect(() => {
    let isMounted = true;

    try {
      const fileHistoryService = require('../../services/fileHistoryService').default;
      const effectiveTitle = (displayTitle || '分页笔记').trim();
      if (isMounted && noteId && effectiveTitle && fileHistoryService && fileHistoryService.addFile) {
        console.log('[SkiaPagedCanvasScreenNative] 添加到文件历史记录:', { noteId, effectiveTitle });
        fileHistoryService.addFile({
          uri: `paged_note://${noteId}`,
          title: effectiveTitle,
          type: 'paged_note',
          noteType: 'paged_note',
          fileName: effectiveTitle,
          noteId: noteId,
        });
      } else {
        console.log('[SkiaPagedCanvasScreenNative] 跳过添加到文件历史记录:', {
          isMounted,
          noteId,
          effectiveTitle,
          hasFileHistoryService: !!fileHistoryService,
          hasAddFile: !!(fileHistoryService && fileHistoryService.addFile),
        });
      }
    } catch (e) {
      console.error('[SkiaPagedCanvasScreenNative] 添加到文件历史记录失败:', e);
    }

    return () => {
      isMounted = false;
    };
  }, [noteId, displayTitle]);

  // ✅ 自动保存机制：仅调度导出，不在笔迹路径重复写库。
  // NA-STACK-08：定时器逻辑抽到 useAutoSaveTimer，可用假定时器行为测试。
  useAutoSaveTimer({
    enabled: autoSaveEnabled,
    hasUnsavedChanges,
    noteId,
    ready: Boolean(noteViewRef.current),
    onAutoSave: () => {
      console.log('[SkiaPagedCanvasScreenNative] 自动保存调度触发...');
      scheduleExportNote('auto-save', { immediate: false, minIntervalMs: 1200 });
    },
    delayMs: 3000,
  });

  // ✅ 组件卸载时保存数据
  useEffect(() => {
    const noteView = noteViewRef.current;

    return () => {
      if (hasUnsavedChanges && noteView && noteId) {
        dispatchExportNote();
      }
      if (exportDebounceTimerRef.current) {
        clearTimeout(exportDebounceTimerRef.current);
        exportDebounceTimerRef.current = null;
      }

      MemoryMonitor.stopMonitoring();
    };
  }, [hasUnsavedChanges, noteId, dispatchExportNote]);

  // ✅ 清理定时器
  useEffect(() => {
    return () => {
      if (zoomHideTimerRef.current) {
        clearTimeout(zoomHideTimerRef.current);
        zoomHideTimerRef.current = null;
      }
    };
  }, [insertRecognizedText]);

  // 处理原生组件就绪事件
  const handleReady = useCallback(async (event) => {
    const { totalPages: readyTotalPages, currentPage: readyCurrentPage } = event.nativeEvent;
    console.log('[SkiaPagedCanvasScreenNative] 原生组件就绪', { totalPages: readyTotalPages, currentPage: readyCurrentPage });

    // NA-PAGED-05/08：不再把「超过 100 页」当损坏数据重置为 1 页；
    // 页数与页码统一归一为 1 基，超上限时保留可见上限并提示。
    const {
      total: readyPageTotal,
      uiPage: readyUiPage,
      capped: pageCountCapped,
    } = resolvePagedNotePageState(readyTotalPages, readyCurrentPage);
    setTotalPages(readyPageTotal);
    setCurrentPage(readyUiPage);
    if (pageCountCapped) {
      Alert.alert(
        '页数过多',
        `单篇分页笔记最多显示 ${MAX_PAGED_NOTE_PAGES} 页，超出部分暂不支持在页码控件中跳转。`,
      );
    }

    setIsLoading(false);

    // ✅ 在组件就绪后延迟导入页面数据，确保原生组件完全准备好
    if (noteId && noteViewRef.current) {
      // 使用延迟确保原生组件完全初始化
      setTimeout(async () => {
        try {
          const realm = await realmService.getRealm();
          const noteData = realm.objectForPrimaryKey('Note', noteId);

          if (noteData) {
            console.log('📥 [分页笔记] 准备导入数据:', {
              hasPages: !!noteData.pages,
              pagesLength: noteData.pages?.length || 0,
              currentPage: noteData.currentPage,
              totalPages: noteData.totalPages,
            });

            if (noteData.pages) {
              console.log('📥 [分页笔记] 开始导入页面数据');
              const nodeHandle = findNodeHandle(noteViewRef.current);
              if (nodeHandle) {
                // 确保数据格式正确
                const pagesData = typeof noteData.pages === 'string'
                  ? noteData.pages
                  : JSON.stringify(noteData.pages);

                toolbarPropsBase.importAnnotations(pagesData);
                console.log('✅ [分页笔记] 页面数据已发送至原生组件，数据长度:', pagesData.length);
              } else {
                console.error('❌ [分页笔记] 无法获取原生组件句柄');
              }
            } else if (noteData.currentPage !== undefined && noteData.currentPage > 0) {
              // 没有页面数据，恢复页面位置
              console.log('📥 [分页笔记] 恢复页面位置:', noteData.currentPage);
              const nodeHandle = findNodeHandle(noteViewRef.current);
              if (nodeHandle) {
                toolbarPropsBase.setPage(noteData.currentPage - 1); // 转换为0-based
              }
            } else {
              console.log('ℹ️ [分页笔记] 没有需要导入的数据');
            }
          } else {
            console.log('ℹ️ [分页笔记] 数据库中没有找到笔记数据');
          }
        } catch (error) {
          console.error('[分页笔记] 导入页面数据失败:', error);
        }
      }, 500); // 延迟500ms确保原生组件完全准备好
    }
  }, [noteId, toolbarPropsBase]);

  const createNewNote = useCallback(async () => {
    try {
      if (!noteId) {
        console.error('[SkiaPagedCanvasScreenNative] 缺少noteId，无法创建笔记');
        Alert.alert('错误', '无法创建笔记：缺少笔记ID');
        return;
      }

      console.log('[SkiaPagedCanvasScreenNative] 创建新笔记，ID:', noteId);
      // owner 由调用方注入，避免再落 'current_user' 哨兵 / 无主记录
      const ownerId = await resolveLocalOwnerId();
      const newNote = buildPagedNoteRecord({
        noteId,
        title: displayTitleRef.current,
        noteStyle,
        userId: ownerId,
      });

      const realm = await realmService.getRealm();
      let savedNote;
      realm.write(() => {
        // 使用'modified'模式：如果Note已存在则更新，不存在则创建
        savedNote = realm.create('Note', withPreviewMetadata(newNote), 'modified');
      });

      dispatch(addNote(savedNote));
      console.log('[SkiaPagedCanvasScreenNative] 新笔记创建成功');
      // 同步创建原生侧永久存储记录（带更好的错误处理）
      try {
        // 确保 permanentStorageBridge 已初始化
        if (permanentStorageBridge && typeof permanentStorageBridge.createNote === 'function') {
          await permanentStorageBridge.createNote({
            ...buildPagedNoteStoragePayload({
              noteId,
              title: displayTitleRef.current,
              noteStyle,
            }),
          });
          console.log('[PagedNote] 原生永久存储创建成功');
        } else {
          console.warn('[PagedNote] permanentStorageBridge 未初始化或方法不存在，跳过原生存储');
        }
      } catch (e) {
        console.warn('[PagedNote] 原生永久存储创建失败，将继续使用本地数据库:', e?.message || e);
        // 不抛出错误，继续执行
      }
      setIsLoading(false);
    } catch (error) {
      console.error('[SkiaPagedCanvasScreenNative] 创建新笔记失败:', error);
      Alert.alert('错误', '创建笔记失败');
      setError('创建笔记失败');
      setIsLoading(false);
    }
  }, [noteId, noteStyle, dispatch]);

  const loadNote = useCallback(async (id) => {
    // NA-UX-17：画布/分页笔记从读取 Realm 到恢复状态完成的时间。
    const loadMeasurement = startMeasurement('canvas.load', {
      screen: 'paged',
    });
    setIsLoading(true);
    setError(null);

    try {
      console.log('[SkiaPagedCanvasScreenNative] 加载笔记ID:', id);

      // 从数据库加载笔记元数据（包括保存的位置和状态）
      const realm = await realmService.getRealm();
      const noteData = realm.objectForPrimaryKey('Note', id);

      if (noteData) {
        console.log('[SkiaPagedCanvasScreenNative] 恢复笔记状态:', {
          currentPage: noteData.currentPage,
          totalPages: noteData.totalPages,
          scale: noteData.scale,
          pageStyle: noteData.pageStyle,
          hasPagesData: !!noteData.pages,
        });

        // 恢复保存的状态；currentPage 以 1 基落库，0 视为无效（等待 onReady 校正）。
        if (noteData.currentPage !== undefined && noteData.currentPage >= 1) {
          setCurrentPage(noteData.currentPage);
        }
        if (noteData.totalPages !== undefined && noteData.totalPages > 0) {
          setTotalPages(noteData.totalPages);
        }
        if (noteData.scale !== undefined) {
          setZoomLevel(noteData.scale);
        }
        // 兼容旧记录：历史上纸张样式写在 noteStyle，新记录统一写 pageStyle。
        const storedStyle = noteData.pageStyle || noteData.noteStyle;
        if (storedStyle) {
          setPageStyle(storedStyle);
        }

        // ✅ 数据导入将在handleReady中进行，不使用setTimeout
        console.log('ℹ️ [分页笔记] 数据将在handleReady中导入');
      }

      setIsLoading(false);
    } catch (err) {
      console.error('[SkiaPagedCanvasScreenNative] 加载笔记失败:', err);
      setError('加载笔记失败');
      setIsLoading(false);
    } finally {
      finishMeasurement(loadMeasurement);
    }
  }, []);

  const handleStrokeCommitted = useCallback((event) => {
    const strokeData = event.nativeEvent;
    if (!strokeData?.strokeId) {return;}

    setLastStrokeId(strokeData.strokeId);
    setHasUnsavedChanges(true);
    // 落笔即可撤销；新笔迹会清空重做栈
    setToolbarHistoryState((prev) => (
      prev.canUndo && !prev.canRedo ? prev : { canUndo: true, canRedo: false }
    ));

    scheduleExportNote('stroke-committed', { immediate: false, minIntervalMs: 1200 });

    toolbarPropsBase.scheduleRecognition({
      selection: 'latest',
      scope: 'latest',
      strokeId: strokeData.strokeId,
      strokeIds: [strokeData.strokeId],
      count: 1,
      documentPage: currentPage,
    });
  }, [scheduleExportNote, toolbarPropsBase, currentPage]);

  // 原生事件驱动：同步撤销/重做可用状态
  const handleHistoryStateChange = useCallback((event) => {
    const state = event?.nativeEvent || event || {};
    setToolbarHistoryState((prev) => {
      const canUndo = typeof state.canUndo === 'boolean' ? state.canUndo : prev.canUndo;
      const canRedo = typeof state.canRedo === 'boolean' ? state.canRedo : prev.canRedo;
      if (canUndo === prev.canUndo && canRedo === prev.canRedo) {
        return prev;
      }
      return { canUndo, canRedo };
    });
  }, []);

  // 套索选中笔迹：交给工具栏/后续操作使用
  const handleStrokesSelected = useCallback((event) => {
    const payload = event?.nativeEvent || {};
    setSelectedStrokeIds(Array.isArray(payload.strokeIds) ? payload.strokeIds : []);
  }, []);

  const insertRecognizedText = useCallback((text) => {
    // 将识别文本插入到笔记中（命令ID: 2）
    if (noteViewRef.current) {
      try {
        toolbarPropsBase.insertRecognizedText(text);
      } catch (err) {
        console.error('[SkiaPagedCanvasScreenNative] 插入文本命令失败:', err);
      }
    }
  }, [toolbarPropsBase]);

  const handleHandwritingRecognized = useCallback((event) => {
    const { strokeId, recognizedText: legacyText, text, confidence } = event.nativeEvent;
    const recognizedText = typeof text === 'string' && text.length > 0 ? text : legacyText;
    console.log('[SkiaPagedCanvasScreenNative] 手写识别结果:', { strokeId, recognizedText, confidence });

    // 显示识别结果
    if (recognizedText && confidence > 0.7) {
      Alert.alert('识别结果', `识别文本: ${recognizedText}\n置信度: ${(confidence * 100).toFixed(1)}%`, [
        { text: '取消', style: 'cancel' },
        { text: '插入文本', onPress: () => insertRecognizedText(recognizedText) },
      ]);
    }
  }, [insertRecognizedText]);

  // 处理导出完成事件 - 保存笔迹数据到数据库
  const handleExportComplete = useCallback(async (event) => {
    const { noteId: exportedNoteId, data, success, error: exportError } = event.nativeEvent;

    if (!success) {
      console.error('[SkiaPagedCanvasScreenNative] 导出失败', exportError);
      settleExportCompletion({ success: false, error: exportError || '原生导出失败' });
      return;
    }

    try {
      console.log('[SkiaPagedCanvasScreenNative] 导出成功，保存数据到数据库...', {
        exportedNoteId,
        dataLength: data?.length || 0,
        dataType: typeof data,
      });

      // 解析导出的数据
      const noteData = typeof data === 'string' ? JSON.parse(data) : data;

      // NA-PAGED-06：导出里的 currentPage 是原生 0 基索引，而 Realm 列/JS state 是 1 基。
      // 旧代码直接写 noteData.currentPage，导致「第 3 页保存后 reopen 落在第 2 页」。
      const exportedTotalPages = Number(noteData.totalPages) > 0
        ? Math.floor(Number(noteData.totalPages))
        : totalPages;
      const exportedUiPage = resolveExportedUiPage(
        noteData.currentPage,
        exportedTotalPages,
        currentPage,
      );

      // 保存到数据库
      const realm = await realmService.getRealm();

      // 🔍 验证 Schema 是否包含 pages 和 pageStyle 字段
      const schema = realm.schema.find(s => s.name === 'Note');
      const hasPages = schema && 'pages' in schema.properties;
      const hasPageStyle = schema && 'pageStyle' in schema.properties;
      console.log('🔍 [PagedNote] Schema 检查:', {
        hasPages,
        hasPageStyle,
      });
      if (!hasPages || !hasPageStyle) {
        console.error('❌❌❌ [PagedNote] Schema 缺少关键字段！需要完全重启应用！');
      }

      // owner 必须在 write 回调外解析（回调是同步的），避免再落 'current_user' 哨兵 / 无主记录
      const ownerId = await resolveLocalOwnerId();
      realm.write(() => {
        let note = realm.objectForPrimaryKey('Note', exportedNoteId);

        // 如果note不存在，创建一个新的
        if (!note) {
          console.log('[SkiaPagedCanvasScreenNative] Note不存在，创建新的Note记录');
          note = realm.create('Note', withPreviewMetadata(buildPagedNoteRecord({
            noteId: exportedNoteId,
            title: displayTitleRef.current || '分页笔记',
            noteStyle: pageStyle || 'blank',
            pages: [],
            currentPage: exportedUiPage,
            totalPages: exportedTotalPages,
            scale: noteData.scale || zoomLevel,
            userId: ownerId,
          })), 'modified');
        }

        // ✅ data已经是JSON字符串，直接保存
        const pagesDataStr = typeof data === 'string' ? data : JSON.stringify(data);

        Object.assign(note, {
          pages: pagesDataStr, // 保存完整的页面数据JSON
          currentPage: exportedUiPage,
          totalPages: exportedTotalPages,
          pageStyle: noteData.pageStyle || pageStyle || 'blank',
          scale: noteData.scale || zoomLevel,
          // 本地笔迹变化后必须待同步，避免下行同步用服务端旧页面覆盖。
          is_synced: false,
          syncStatus: 'pending',
          updated_at: new Date(),
        });
        // 大字段在同一事务内补写，重算预览元数据，保证徽标与实际数据一致
        note.metadata = mergePreviewMetadata(note.metadata, buildNotePreview({
          content: note.content,
          pages: note.pages,
          strokeData: note.strokeData,
        }));
        note.dataHash = generateNoteDataHash(note);

        console.log('✅✅✅ [SkiaPagedCanvasScreenNative] 页面数据已保存到数据库', {
          noteId: exportedNoteId,
          currentPage: note.currentPage,
          totalPages: note.totalPages,
          pageStyle: note.pageStyle,
          scale: note.scale,
          pagesDataLength: note.pages?.length || 0,
        });

        // 🔍 立即读取验证
        const verification = realm.objectForPrimaryKey('Note', exportedNoteId);
        console.log('🔍 [PagedNote] 保存后立即验证:', {
          noteExists: !!verification,
          totalPages: verification?.totalPages,
          pageStyle: verification?.pageStyle,
          pagesLength: verification?.pages?.length || 0,
        });
      });

      // NA-SEARCH-12：页面文本变化后刷新搜索索引（失败不阻断保存）。
      refreshNoteSearchIndex(realm, exportedNoteId);

      setHasUnsavedChanges(false);
      console.log('[SkiaPagedCanvasScreenNative] 页面数据保存完成');
      // data 一并交给等待者：页面管理需要最新快照（NA-PAGED-06），保存流程会忽略它。
      settleExportCompletion({ success: true, noteId: exportedNoteId, data: noteData });

      // 同步写入原生永久存储（参考PDF实现）
      try {
        // 确保 permanentStorageBridge 已初始化
        if (permanentStorageBridge && typeof permanentStorageBridge.updateNote === 'function') {
          await permanentStorageBridge.updateNote(exportedNoteId, {
            type: 'paged_note',
            pages: typeof data === 'string' ? data : JSON.stringify(data),
            currentPage: exportedUiPage,
            totalPages: exportedTotalPages,
            pageStyle: noteData.pageStyle || pageStyle || 'blank',
            scale: noteData.scale || zoomLevel,
            updated_at: new Date(),
          });
          console.log('[PagedNote] 原生永久存储更新成功');
        } else {
          console.warn('[PagedNote] permanentStorageBridge 未初始化或方法不存在，跳过原生存储更新');
        }
      } catch (e) {
        console.warn('[PagedNote] 原生永久存储更新失败，将继续使用本地数据库', e?.message || e);
      }

      // NA-PAGED-11：直接写 Realm 不会进 OfflineQueue，服务端永远收不到 pages。
      // 固定 queueKey 覆盖同一条快照，避免高频导出堆积全量笔迹记录。
      try {
        await notesApi.markNotePendingSync(exportedNoteId, { queueKey: 'paged_export' });
      } catch (queueError) {
        console.warn('[PagedNote] 笔记入同步队列失败，将在下次保存重试', queueError?.message || queueError);
      }
    } catch (error) {
      console.error('[SkiaPagedCanvasScreenNative] 保存页面数据失败:', error);
      console.error('[SkiaPagedCanvasScreenNative] 错误堆栈:', error.stack);
      settleExportCompletion({ success: false, error: error?.message || '保存页面数据失败' });
    }
  }, [pageStyle, currentPage, totalPages, zoomLevel, settleExportCompletion]);

  // NA-PAGED-06：把页面结构操作结果写回 Realm。pages 仍保存原生导出 JSON 格式，
  // currentPage 列写 1 基（与 loadNote/onReady 的口径一致）。
  const persistManagedPages = useCallback(async (pages, nextPage, payloadJson) => {
    const realm = await realmService.getRealm();
    let wrote = false;
    realm.write(() => {
      const note = realm.objectForPrimaryKey('Note', noteId);
      if (!note) {
        return;
      }
      Object.assign(note, {
        pages: payloadJson,
        currentPage: nextPage,
        totalPages: pages.length,
        is_synced: false,
        syncStatus: 'pending',
        updated_at: new Date(),
      });
      note.metadata = mergePreviewMetadata(note.metadata, buildNotePreview({
        content: note.content,
        pages: note.pages,
        strokeData: note.strokeData,
      }));
      note.dataHash = generateNoteDataHash(note);
      wrote = true;
    });
    if (!wrote) {
      throw new Error('笔记不存在，无法保存页面变更');
    }
    // NA-SEARCH-12：页面结构/文本变化后刷新搜索索引（失败不阻断保存）。
    refreshNoteSearchIndex(realm, noteId);
    try {
      await notesApi.markNotePendingSync(noteId, { queueKey: 'paged_export' });
    } catch (queueError) {
      // 页面变更已经落库；入队失败不阻断 UI，下一次保存会再入队。
      console.warn('[PagedNote] 页面变更入同步队列失败:', queueError?.message || queueError);
    }
  }, [noteId]);

  const applyPageManagerOperation = useCallback(async (operation) => {
    if (pageManagerBusy) {
      return;
    }
    setPageManagerBusy(true);
    setPageManagerError(null);
    try {
      const snapshot = await requestPagesSnapshot();
      const sourcePages = normalizePagedPages(snapshot);
      if (sourcePages.length === 0) {
        setPageManagerError('无法读取页面数据，请稍后重试');
        return;
      }

      const outcome = applyPagedPageOperation(sourcePages, currentPage, operation);
      setPageManagerPages(outcome.pages);
      if (!outcome.changed) {
        if (outcome.error) {
          setPageManagerError(outcome.error);
        }
        return;
      }

      const payload = buildPagedPagesPayload(outcome.pages, outcome.currentPage, {
        scale: zoomLevel,
      });
      const payloadJson = JSON.stringify(payload);
      // 先落库再导入：importNote 会触发 onReady，handleReady 会在 500ms 后按 Realm 重导，
      // 顺序反了会把刚做的页面变更覆盖回旧数据。
      await persistManagedPages(outcome.pages, outcome.currentPage, payloadJson);
      toolbarPropsBase.importAnnotations(payloadJson);

      setTotalPages(outcome.pages.length);
      setCurrentPage(outcome.currentPage);
      setHasUnsavedChanges(true);
    } catch (pageError) {
      console.error('[SkiaPagedCanvasScreenNative] 页面操作失败:', pageError);
      setPageManagerError(pageError?.message || '页面操作失败');
    } finally {
      setPageManagerBusy(false);
    }
  }, [
    currentPage,
    pageManagerBusy,
    persistManagedPages,
    requestPagesSnapshot,
    toolbarPropsBase,
    zoomLevel,
  ]);

  const openPageManager = useCallback(async () => {
    setPageManagerVisible(true);
    setPageManagerBusy(true);
    setPageManagerError(null);
    try {
      const snapshot = await requestPagesSnapshot();
      const pages = normalizePagedPages(snapshot);
      setPageManagerPages(pages);
      if (pages.length === 0) {
        setPageManagerError('无法读取页面数据，请稍后重试');
        return;
      }
      // 以原生快照为准校正当前页：用户可能刚翻页，JS 的 onPageChange 尚未反映到 state。
      if (snapshot && snapshot.currentPage !== undefined) {
        const snapshotPage = resolveExportedUiPage(
          snapshot.currentPage,
          pages.length,
          currentPage,
        );
        setCurrentPage(snapshotPage);
      }
    } catch (pageError) {
      setPageManagerPages([]);
      setPageManagerError(pageError?.message || '无法读取页面数据');
    } finally {
      setPageManagerBusy(false);
    }
  }, [currentPage, requestPagesSnapshot]);

  const closePageManager = useCallback(() => {
    if (!pageManagerBusy) {
      setPageManagerVisible(false);
      setPageManagerError(null);
    }
  }, [pageManagerBusy]);

  const handlePageManagerSelect = useCallback((pageNumber) => {
    const page = Math.min(Math.max(Number(pageNumber) || 1, 1), Math.max(totalPages, 1));
    setCurrentPage(page);
    toolbarPropsBase.setPage(page - 1);
    setPageManagerVisible(false);
    setPageManagerError(null);
  }, [toolbarPropsBase, totalPages]);

  const handleSave = useCallback(async () => {
    console.log('[SkiaPagedCanvasScreenNative] 保存笔记...');
    try {
      if (!noteViewRef.current || !noteId) {
        throw new Error('原生组件或笔记ID无效');
      }

      // AUD-A-006：等待原生导出 + Realm 落库确认，导出失败不再报「保存成功」。
      const exportResult = await scheduleExportNote('manual-save', { immediate: true });
      if (exportResult === false) {
        throw new Error('导出命令未能发送，请重试');
      }
      if (exportResult && exportResult.success === false) {
        throw new Error(exportResult.error || '导出未完成，笔迹尚未落盘');
      }

      setHasUnsavedChanges(false);
      console.log('[SkiaPagedCanvasScreenNative] 笔记保存成功');

      return { success: true };
    } catch (error) {
      console.error('[SkiaPagedCanvasScreenNative] 保存失败:', error);
      // SaveButton 依据异常展示错误弹窗；不能吞掉后返回 success。
      throw error instanceof Error ? error : new Error(String(error));
    }
  }, [noteId, scheduleExportNote]);


  const handleZoomChange = useCallback((event) => {
    const nativeEvent = event?.nativeEvent || {};
    const scale = typeof nativeEvent.scale === 'number' ? nativeEvent.scale : 1.0;
    const isScaling = nativeEvent.isScaling === true;

    console.log('[SkiaPagedCanvasScreenNative] 缩放变化:', scale, '是否正在缩放:', isScaling);
    setZoomLevel(scale);

    setShowZoomIndicator(true);
    if (zoomHideTimerRef.current) {
      clearTimeout(zoomHideTimerRef.current);
      zoomHideTimerRef.current = null;
    }

    if (isScaling) {
      return;
    }

    zoomHideTimerRef.current = setTimeout(() => {
      setShowZoomIndicator(false);
      zoomHideTimerRef.current = null;
    }, 1000);

    // 缩放变化走统一导出调度，避免直接高频写库
    scheduleExportNote();
  }, [scheduleExportNote]);

  const handlePageChange = useCallback((event) => {
    const { page } = event.nativeEvent;
    console.log('[SkiaPagedCanvasScreenNative] 页面变化:', page);
    // page从原生来是0-based，UI显示需要1-based
    setCurrentPage(page + 1);
  }, []);

  const handlePageAdded = useCallback((event) => {
    const { totalPages: newTotalPages } = event.nativeEvent;
    console.log('[SkiaPagedCanvasScreenNative] 页面添加事件，总页数:', newTotalPages);

    if (newTotalPages && newTotalPages > 0) {
      setTotalPages(newTotalPages);
      // 标记有未保存的更改（新增页面）
      setHasUnsavedChanges(true);
    }
  }, []);

  // ✅ 使用退出前自动保存Hook
  useAutoSaveOnExit(
    async () => {
      if (noteViewRef.current && noteId) {
        console.log('[分页笔记] 应用生命周期触发保存');
        await handleSave();
      }
    },
    [noteId]
  );

  const exitPagedNote = useCallback(() => {
    if (fromFileHistory) {
      navigation.navigate('Home');
    } else if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('Home');
    }
  }, [fromFileHistory, navigation]);

  // NA-PAGED-01：退出前复用带导出确认的 handleSave；保存失败不再静默离开。
  const handleGoBackWrapper = useCallback(async () => {
    if (noteViewRef.current && noteId) {
      console.log('🔄 [分页笔记] 退出前保存数据...');
      try {
        await handleSave();
        await realmService.forceFlush();
        console.log('✅ [分页笔记] 退出前保存完成');
      } catch (error) {
        console.error('[分页笔记] 退出前保存失败:', error);
        Alert.alert(
          '保存失败',
          '笔迹尚未确认落盘。可以留在页面重试，或仍然退出。',
          [
            { text: '留在页面', style: 'cancel' },
            { text: '仍然退出', style: 'destructive', onPress: exitPagedNote },
          ],
        );
        return;
      }
    }
    exitPagedNote();
  }, [exitPagedNote, handleSave, noteId]);

  // NA-PAGED-02：错误覆盖层提供重试与返回，避免只能杀进程。
  const handleRetryLoad = useCallback(() => {
    if (noteId) {
      loadNote(noteId);
      return;
    }
    createNewNote();
  }, [createNewNote, loadNote, noteId]);

  console.log('[SkiaPagedCanvasScreenNative] 渲染组件，isLoading:', isLoading, 'error:', error, 'noteId:', noteId);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]} testID="screen.pagedCanvas">
      {/* 状态锚点：零尺寸载体，不参与布局；仅由既有状态变量派生 */}
      <View testID={`state.pagedCanvas.loading.visibility.${isLoading ? 'visible' : 'hidden'}`} />
      <View testID={`state.pagedCanvas.error.visibility.${error ? 'visible' : 'hidden'}`} />
      <View testID={`state.pagedCanvas.dirty.visibility.${hasUnsavedChanges ? 'visible' : 'hidden'}`} />
      <View testID={`state.pagedCanvas.regionSelect.visibility.${isSelectingRegion ? 'visible' : 'hidden'}`} />
      <View testID={`state.pagedCanvas.zoomIndicator.visibility.${showZoomIndicator ? 'visible' : 'hidden'}`} />
      <View testID={`state.pagedCanvas.page.current.${currentPage}`} />
      <View testID={`state.pagedCanvas.page.total.${totalPages}`} />
      <ViewerLayout

        colors={colors}
        headerLeft={
          /* BackButton 位于禁改的公共组件内，锚点挂在布局等价的宿主 View 上 */
          <View testID="action.pagedCanvas.back" pointerEvents="box-none">
            <BackButton
              onPress={handleGoBackWrapper}
              color={colors.primary}
              background={colors.primary + '20'}
            />
          </View>
        }
        headerRight={
          <View style={styles.headerActions}>
            {/* NA-PAGED-07：重命名标题 */}
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={() => setTitleEditorVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="重命名分页笔记"
              testID="action.pagedCanvas.rename"
            >
              <Icon name="edit" size={22} color={colors.primary} />
            </TouchableOpacity>
            {/* NA-PAGED-07：把当前页截图交给系统分享面板 */}
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={handleShareImage}
              disabled={shareImageBusy || exportPdfBusy}
              accessibilityRole="button"
              accessibilityLabel="分享当前分页笔记"
              accessibilityState={{ disabled: shareImageBusy || exportPdfBusy }}
              testID="action.pagedCanvas.shareImage"
            >
              <Icon
                name="share"
                size={22}
                color={
                  shareImageBusy || exportPdfBusy
                    ? colors.textSecondary
                    : colors.primary
                }
              />
            </TouchableOpacity>
            {/* NA-PAGED-07：把当前页截图生成 PDF 后交给系统分享面板 */}
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={handleExportPdf}
              disabled={shareImageBusy || exportPdfBusy}
              accessibilityRole="button"
              accessibilityLabel="导出当前分页笔记为 PDF"
              accessibilityState={{ disabled: shareImageBusy || exportPdfBusy }}
              testID="action.pagedCanvas.exportPdf"
            >
              <Icon
                name="picture-as-pdf"
                size={22}
                color={
                  shareImageBusy || exportPdfBusy
                    ? colors.textSecondary
                    : colors.primary
                }
              />
            </TouchableOpacity>
            {/* NA-PAGED-10：创建后更换纸张/背景 */}
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={() => setPageStylePickerVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="更换纸张背景"
              testID="action.pagedCanvas.pageStyle"
            >
              <Icon name="texture" size={22} color={colors.primary} />
            </TouchableOpacity>
            {/* NA-PAGED-06：页面管理入口（新增/删除/重排/复制页） */}
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={openPageManager}
              accessibilityRole="button"
              accessibilityLabel="页面管理"
              testID="action.pagedCanvas.pageManager"
            >
              <Icon name="view-carousel" size={22} color={colors.primary} />
            </TouchableOpacity>
            {/* SaveButton 位于禁改的公共组件内，锚点挂在布局等价的宿主 View 上 */}
            <View testID="action.pagedCanvas.save" pointerEvents="box-none">
              <SaveButton
                onSave={handleSave}
                text="保存"
                showSuccessToast={true}
                showErrorAlert={true}
                style={styles.saveButton}
              />
            </View>
          </View>
        }
        title={displayTitle || '分页笔记（原生）'}
        showExternalToolbar={true}
        toolbarMode="paged"
        toolbarProps={{
          ...toolbarProps,
          mode: 'paged',
          currentPage: currentPage,
          performRegionOCR: async (rect) => {
            try {
              const nodeHandle = findNodeHandle(noteViewRef.current);
              if (!nodeHandle) {
                Alert.alert('错误', '视图无效');
                return '';
              }

              let results = [];
              // iOS
              if (Platform.OS === 'ios') {
                const { NativePagedNoteView } = require('react-native').NativeModules;
                if (NativePagedNoteView?.recognizeTextInRegion) {
                  results = await NativePagedNoteView.recognizeTextInRegion(nodeHandle, rect.x, rect.y, rect.width, rect.height);
                }
              }
              // Android
              else if (Platform.OS === 'android') {
                const { NativePagedNoteViewManager } = require('react-native').NativeModules;
                if (NativePagedNoteViewManager?.recognizeTextInRegion) {
                  results = await NativePagedNoteViewManager.recognizeTextInRegion(nodeHandle, rect.x, rect.y, rect.width, rect.height);
                }
              }

              if (!results || results.length === 0) {
                Alert.alert('提示', '未识别到文本');
                return '';
              }

              // Combine text from all recognized blocks
              const combinedText = results.map(block => block.text).join(' ');
              console.log('[PagedCanvas] Recognized text blocks:', results);
              return combinedText || '';

            } catch (e) {
              console.error('[PagedCanvas] performRegionOCR失败:', e);
              Alert.alert('错误', 'OCR识别失败');
              return '';
            }
          },
          onRequestStrokeRecognition: async () => {
            try {
              return await toolbarPropsBase.requestRecognition({
                selection: 'latest',
                scope: 'latest',
                strokeId: lastStrokeId,
                count: lastStrokeId ? 1 : 5,
                documentPage: currentPage,
              });
            } catch (error) {
              console.error('[PagedCanvas] 手写识别失败:', error);
              Alert.alert('错误', '手写识别失败: ' + error.message);
              return '';
            }
          },
        }}
        showHistoryNavigation={true}
        historyNavigationHeight={30}
        noteId={noteId}
        navigation={navigation}
      >
        <RNNativePagedNoteView
          ref={noteViewRef}
          style={styles.noteView}
          pointerEvents="auto"
          noteId={noteId}
          styleConfig={{ background: pageStyle || 'blank' }}
          currentTool={toolbarProps.currentTool}
          currentColor={toolbarProps.currentColor}
          currentStrokeWidth={toolbarProps.currentStrokeWidth}
          onReady={handleReady}
          onStrokeCommitted={handleStrokeCommitted}
          onPageChange={handlePageChange}
          onPageAdded={handlePageAdded}
          onZoomChange={handleZoomChange}
          onHandwritingRecognized={handleHandwritingRecognized}
          onExportComplete={handleExportComplete}
          onHistoryStateChange={handleHistoryStateChange}
          onStrokesSelected={handleStrokesSelected}


          onError={(event) => {
            const nativeError = event.nativeEvent || {};
            console.error('[SkiaPagedCanvasScreenNative] 原生组件错误:', nativeError);
            // Android 导出失败走 onError(EXPORT_FAILED)，需结束等待中的保存。
            if (exportInFlightRef.current) {
              settleExportCompletion({
                success: false,
                error: nativeError.message || '原生导出失败',
              });
            }
            setError(nativeError.message || '原生组件发生错误');






            setIsLoading(false);
          }}
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            console.log('[SkiaPagedCanvasScreenNative] 原生组件 onLayout，size:', width, 'x', height);
          }}
        />

        {/* 区域选择 Overlay (本地OCR) */}
        {isSelectingRegion && (
          <View
            style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.08)', zIndex: 1000 }]}
            onStartShouldSetResponder={() => true}
            onMoveShouldSetResponder={() => true}
            onResponderGrant={handleRegionTouchStart}
            onResponderMove={handleRegionTouchMove}
            onResponderRelease={handleRegionTouchEnd}
            testID="overlay.pagedCanvas.region"
          >
            {selectionRect && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: selectionRect.x,
                  top: selectionRect.y,
                  width: Math.max(selectionRect.width, 1),
                  height: Math.max(selectionRect.height, 1),
                  borderWidth: 2,
                  borderColor: colors.primary,
                  backgroundColor: colors.primary + '22',
                }}
              />
            )}
            <View style={{ position: 'absolute', bottom: 24, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center' }}>
              <View style={{ flexDirection: 'row', backgroundColor: colors.card, borderRadius: 24, overflow: 'hidden' }}>
                <Text onPress={() => {
                  setIsSelectingRegion(false);
                  setSelectionRect(null);
                  selectionStartRef.current = null;
                  if (pendingOCRResolverRef.current) {
                    pendingOCRResolverRef.current('');
                    pendingOCRResolverRef.current = null;
                  }
                }} style={{ paddingHorizontal: 16, paddingVertical: 10, color: colors.text }} accessibilityRole="button" accessibilityLabel="取消区域识别" testID="action.pagedCanvas.region.cancel">取消</Text>
                <Text onPress={async () => {
                  try {
                    if (!selectionRect || !noteViewRef.current) {throw new Error('No region selected');}
                    const { x, y, width, height } = selectionRect;
                    const reactTag = findNodeHandle(noteViewRef.current);
                    if (!reactTag) {throw new Error('Invalid view');}

                    const text = await recognizeTextInRegion('paged', reactTag, { x, y, width, height });

                    pendingOCRResolverRef.current && pendingOCRResolverRef.current(text || '');
                  } catch (err) {
                    console.error('[PagedNote RegionOCR] Recognition failed:', err);
                    pendingOCRResolverRef.current && pendingOCRResolverRef.current('');
                  } finally {
                    pendingOCRResolverRef.current = null;
                    setIsSelectingRegion(false);
                    setSelectionRect(null);
                    selectionStartRef.current = null;
                  }
                }} style={{ paddingHorizontal: 16, paddingVertical: 10, color: colors.primary, fontWeight: '600', borderLeftWidth: 1, borderLeftColor: colors.border }} accessibilityRole="button" accessibilityLabel="识别选中区域文字" testID="action.pagedCanvas.region.recognize">识别</Text>
              </View>
            </View>
          </View>
        )}


        {/* 加载覆盖层 */}
        {isLoading && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' }]}>
            <LoadingIndicator message="加载原生分页笔记..." />
          </View>
        )}

        {/* 错误覆盖层 */}
        {error && (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', padding: 20 }]}>
            <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
            <View style={styles.errorActions}>
              <TouchableOpacity
                style={[styles.errorButton, { borderColor: colors.primary }]}
                onPress={handleRetryLoad}
                accessibilityRole="button"
                accessibilityLabel="重试加载分页笔记"
                testID="action.pagedCanvas.error.retry"
              >
                <Text style={[styles.errorButtonText, { color: colors.primary }]}>重试</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.errorButton, { borderColor: colors.border }]}
                onPress={exitPagedNote}
                accessibilityRole="button"
                accessibilityLabel="返回上一页"
                testID="action.pagedCanvas.error.back"
              >
                <Text style={[styles.errorButtonText, { color: colors.text }]}>返回</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ViewerLayout>

      {/* 页码控制器 - 在ViewerLayout外部 */}
      {totalPages > 1 && (
        <PageControl
          total={totalPages}
          current={currentPage}
          onPrev={() => {
            if (currentPage > 1) {
              const newPage = currentPage - 1;
              setCurrentPage(newPage);
              if (noteViewRef.current) {
                toolbarPropsBase.setPage(newPage - 1); // 原生是0-based索引
              }
            }
          }}
          onNext={() => {
            if (currentPage < totalPages) {
              const newPage = currentPage + 1;
              setCurrentPage(newPage);
              if (noteViewRef.current) {
                toolbarPropsBase.setPage(newPage - 1);
              }
            }
          }}
          onSubmitPage={(pageNum) => {
            if (!isNaN(pageNum) && pageNum >= 1 && pageNum <= totalPages) {
              setCurrentPage(pageNum);
              if (noteViewRef.current) {
                toolbarPropsBase.setPage(pageNum - 1);
              }
            }
          }}
          storageKey="native_paged_note_page_control_pos"
        />
      )}

      {/* NA-PAGED-06：页面管理面板 */}
      <PagedNotePageManager
        visible={pageManagerVisible}
        pages={pageManagerPages}
        currentPage={currentPage}
        busy={pageManagerBusy}
        error={pageManagerError}
        paperStyle={pageStyle}
        onClose={closePageManager}
        onSelectPage={handlePageManagerSelect}
        onAdd={() => applyPageManagerOperation(PAGE_MANAGER_OPERATIONS.ADD)}
        onDuplicate={() => applyPageManagerOperation(PAGE_MANAGER_OPERATIONS.DUPLICATE)}
        onDelete={() => applyPageManagerOperation(PAGE_MANAGER_OPERATIONS.DELETE)}
        onMoveUp={() => applyPageManagerOperation(PAGE_MANAGER_OPERATIONS.MOVE_UP)}
        onMoveDown={() => applyPageManagerOperation(PAGE_MANAGER_OPERATIONS.MOVE_DOWN)}
      />

      {/* NA-PAGED-10：纸张背景选择 */}
      <Modal
        visible={pageStylePickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPageStylePickerVisible(false)}
      >
        <View style={styles.pageStyleBackdrop} testID="overlay.pagedCanvas.pageStyle">
          <View
            style={[styles.pageStylePanel, {backgroundColor: colors.surface}]}
            testID="modal.pagedCanvas.pageStyle"
          >
            <Text style={[styles.pageStyleTitle, {color: colors.text}]}>纸张背景</Text>
            {PAGE_STYLE_OPTIONS.map(option => (
              <TouchableOpacity
                key={option.key}
                style={[
                  styles.pageStyleOption,
                  {borderColor: colors.border},
                  pageStyle === option.key && {borderColor: colors.primary},
                ]}
                onPress={() => handleSelectPageStyle(option.key)}
                accessibilityRole="button"
                accessibilityState={{selected: pageStyle === option.key}}
                accessibilityLabel={`纸张背景${option.label}`}
                testID={`action.pagedCanvas.pageStyle.${option.key}`}
              >
                <Text style={[styles.pageStyleOptionText, {color: colors.text}]}>
                  {option.label}
                </Text>
                {pageStyle === option.key && (
                  <Icon name="check" size={20} color={colors.primary} />
                )}
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={[styles.pageStyleClose, {backgroundColor: colors.border}]}
              onPress={() => setPageStylePickerVisible(false)}
              accessibilityRole="button"
              accessibilityLabel="关闭纸张背景选择"
              testID="action.pagedCanvas.pageStyle.close"
            >
              <Text style={[styles.pageStyleOptionText, {color: colors.text}]}>关闭</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 缩放指示器 - 在ViewerLayout外部 */}
      <ZoomIndicator
        scale={zoomLevel}
        visible={showZoomIndicator}
        autoHideDelay={1000}
        topOffset={60}
      />

      {/* NA-PAGED-07：标题重命名 */}
      <NoteTitleEditorModal
        visible={titleEditorVisible}
        initialTitle={displayTitle}
        onClose={() => setTitleEditorVisible(false)}
        onSubmit={handleRenameNote}
        testID="pagedCanvas.titleEditor"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  noteView: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  errorText: {
    fontSize: 16,
    textAlign: 'center',
    padding: 20,
  },
  errorActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 8,
  },
  errorButton: {
    minHeight: 44,
    minWidth: 96,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginHorizontal: 8,
  },
  errorButtonText: {
    fontSize: 15,
    fontWeight: '600',
  },
  saveButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginRight: 4,
    minHeight: 24,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pageManagerButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginRight: 2,
  },
  // NA-PAGED-07：头部图标按钮统一 44dp 触达目标
  headerIconButton: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  // NA-PAGED-10：纸张背景选择弹窗
  pageStyleBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  pageStylePanel: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 480,
    borderRadius: 16,
    padding: 20,
  },
  pageStyleTitle: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
  },
  pageStyleOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  pageStyleOptionText: {
    fontSize: 15,
  },
  pageStyleClose: {
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
});

export default SkiaPagedCanvasScreenNative;
