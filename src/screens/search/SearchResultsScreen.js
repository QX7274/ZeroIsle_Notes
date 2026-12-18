/**
 * 搜索结果页面
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Alert,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useDispatch } from 'react-redux';
import { Text } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { UnifiedSearchBar } from '../../components/search';
import SearchFilters from '../../components/search/SearchFilters';
import SearchHistory from '../../components/search/SearchHistory';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { ScreenState } from '../../components/common';
import ListSkeleton from '../../components/common/ListSkeleton';
import { showToast } from '../../components/common/ToastHelper';
import NoteActionsSheet from '../../components/note/NoteActionsSheet';
// AUD-C-004：搜索是 createAsyncThunk，必须 dispatch 真实 thunk 再 unwrap；
// 旧代码 dispatch({type:'search/search',...}) 拿到的是普通 action，没有 unwrap。
import { search, addToSearchHistory } from '../../redux/slices/searchSlice';
import { updateNote, deleteNote } from '../../redux/slices/notesSlice';
// NA-SEARCH-13：保存搜索/订阅（关键词 + 当前筛选条件）。
import {
  isSavedSearch,
  loadSavedSearches,
  removeSavedSearch,
  saveSavedSearch,
} from '../../services/search/savedSearchesStore';
// 「最近访问」记录（WS-U）：点击搜索结果打开既有笔记时单字段写 last_opened_at
import { markNoteOpenedAt } from '../../services/offline/getNotes';
import realmService from '../../services/database/realmService';
import {
  buildSearchResultNavigation,
  findLocalNoteForSearchResult,
  getSearchResultEntityId,
  getSearchResultTypeLabel,
} from '../../utils/searchResultNavigation';
import {
  buildHighlightSegments,
  getSearchResultSnippet,
} from '../../utils/searchHighlight';
import {
  applySearchResultFilters,
  getSearchResultType,
} from '../../utils/searchResultFilters';
import { withHorizontalSafeArea } from '../../utils/safeArea';

/** 非笔记实体的搜索结果类型：它们没有对应的 Note，不记录访问时间 */
const NON_NOTE_RESULT_TYPES = Object.freeze([
  'tag',
  'category',
  'knowledge',
  'knowledge_node',
  'transcription',
  'community_post',
  'community_comment',
]);

/** 离线结果只有 `_id`，在线结果的实体 id 在 `object_id`；不能再直接读 `item.id`。 */
const resultAnchorId = (item, index = 0) =>
  String(
    item?.id ??
      item?._id ??
      item?.object_id ??
      item?.entity_id ??
      `result-${index}`,
  );

/**
 * NA-SEARCH-05：内容类型/标签/日期筛选与排序已抽到
 * `utils/searchResultFilters`，屏幕只维护筛选状态。
 */

// NA-SEARCH-14：结果一次取回，先按页增量渲染，避免长列表首屏全量挂载。
// 这是客户端分页，不代表服务端已支持分页。
const SEARCH_RESULTS_PAGE_SIZE = 20;

// NA-SEARCH-13：保存搜索按入口作用域隔离，与统一搜索栏的 searchScope 保持一致。
const SAVED_SEARCH_SCOPE = 'home';

const SearchResultsScreen = ({ navigation, route }) => {
  const themeContext = useTheme();
  const insets = useSafeAreaInsets();
  const colors = (themeContext && themeContext.colors) ? themeContext.colors : {
    primary: '#007AFF',
    text: '#000000',
    textSecondary: '#8E8E93',
    card: '#FFFFFF',
    background: '#F2F2F2',
    border: '#E5E5EA',
    error: '#FF3B30',
    primaryLight: '#E3F2FD',
  };
  const dispatch = useDispatch();

  // 从路由参数获取搜索结果和查询
  const initialResults = route.params?.results || [];
  const initialQuery = route.params?.query || '';
  const initialSearchMode = route.params?.searchMode || 'text';

  // 状态
  const [results, setResults] = useState(initialResults);
  const [filteredResults, setFilteredResults] = useState(initialResults);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [currentQuery, setCurrentQuery] = useState(initialQuery);
  // NA-SEARCH-06：本地/离线结果必须与在线结果可区分。
  // 多模态搜索固定查本地数据，会在 options 里带 isOfflineSearch。
  const [isOfflineSearch, setIsOfflineSearch] = useState(
    Boolean(route.params?.isOfflineSearch) ||
      Boolean(route.params?.isLocalSearch),
  );
  const [filters, setFilters] = useState({
    contentType: 'all',
    tags: [],
    dateFrom: null,
    dateTo: null,
    sortBy: 'relevance',
  });
  // NA-SEARCH-13：保存搜索（关键词 + 筛选快照），持久化在本地。
  const [savedSearches, setSavedSearches] = useState([]);
  // NA-SEARCH-14：增量渲染窗口，避免一次挂载全部结果。
  const [visibleCount, setVisibleCount] = useState(SEARCH_RESULTS_PAGE_SIZE);
  // NA-SEARCH-15：长按结果打开笔记操作面板。
  const [actionTarget, setActionTarget] = useState(null);

  const currentQuerySaved = useMemo(
    () => isSavedSearch(savedSearches, currentQuery, initialSearchMode),
    [savedSearches, currentQuery, initialSearchMode],
  );
  const visibleResults = useMemo(
    () => filteredResults.slice(0, visibleCount),
    [filteredResults, visibleCount],
  );
  const hasMoreResults = visibleCount < filteredResults.length;

  // 保存搜索在页面打开时从 Realm 恢复；失败降级为空列表，不影响搜索。
  useEffect(() => {
    let cancelled = false;
    loadSavedSearches(SAVED_SEARCH_SCOPE)
      .then(list => {
        if (!cancelled) {
          setSavedSearches(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSavedSearches([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 处理搜索
  const handleSearch = useCallback((newResults, query, options = {}) => {
    setResults(newResults);
    setFilteredResults(newResults);
    setCurrentQuery(query || currentQuery);
    setError(null);
    setShowHistory(false);
    setVisibleCount(SEARCH_RESULTS_PAGE_SIZE);

    if (options?.isOfflineSearch || options?.isLocalSearch) {
      setIsOfflineSearch(true);
    }

    // 记录搜索历史
    if (query) {
      dispatch(addToSearchHistory({
        query,
        mode: initialSearchMode,
        timestamp: new Date().toISOString(),
      }));
    }
  }, [dispatch, initialSearchMode, currentQuery]);

  // 应用过滤器（NA-SEARCH-05）：纯函数在 utils/searchResultFilters，日期按
  // createdAt/created_at 比较；本地结果已补齐这两个字段。
  const applyFilters = useCallback((resultsToFilter, currentFilters) => {
    setFilteredResults(
      applySearchResultFilters(resultsToFilter, currentFilters),
    );
  }, []);

  // 处理刷新
  const handleRefresh = useCallback(async () => {
    // NA-SEARCH-03：空查询时下拉刷新不能静默 return，否则用户以为刷新失败。
    if (!currentQuery) {
      showToast.info('请输入关键词后再刷新');
      return;
    }
    setIsRefreshing(true);
    setError(null);
    try {
      // 重新执行搜索（unwrap 返回 {results, ...}，不是结果数组本身）
      const payload = await dispatch(search({
        query: currentQuery,
        mode: initialSearchMode,
      })).unwrap();
      const newResults = payload?.results || [];

      // 在线重搜成功即恢复在线标记；离线回退由 payload.isOfflineSearch 标记。
      setIsOfflineSearch(Boolean(payload?.isOfflineSearch));
      setResults(newResults);
      applyFilters(newResults, filters);
      setVisibleCount(SEARCH_RESULTS_PAGE_SIZE);
    } catch (refreshError) {
      setError(refreshError?.message || '刷新搜索结果失败');
    } finally {
      setIsRefreshing(false);
    }
  }, [currentQuery, initialSearchMode, filters, dispatch, applyFilters]);

  // 当过滤器变化时应用过滤
  useEffect(() => {
    applyFilters(results, filters);
  }, [filters, results, applyFilters]);

  // 处理过滤器应用
  const handleApplyFilters = (newFilters) => {
    setFilters(newFilters);
    setShowFilters(false);
    setVisibleCount(SEARCH_RESULTS_PAGE_SIZE);
  };

  const loadMoreResults = useCallback(() => {
    setVisibleCount(count =>
      Math.min(count + SEARCH_RESULTS_PAGE_SIZE, filteredResults.length),
    );
  }, [filteredResults.length]);

  // 保存/取消保存当前关键词与筛选条件（NA-SEARCH-13）。
  const handleToggleSavedSearch = useCallback(async () => {
    const query = String(currentQuery || '').trim();
    if (!query) {
      showToast.info('请先输入关键词');
      return;
    }
    try {
      const next = currentQuerySaved
        ? await removeSavedSearch(SAVED_SEARCH_SCOPE, {
            query,
            mode: initialSearchMode,
          })
        : await saveSavedSearch(SAVED_SEARCH_SCOPE, {
            query,
            mode: initialSearchMode,
            filters,
          });
      setSavedSearches(next);
      showToast.success(currentQuerySaved ? '已取消保存搜索' : '已保存搜索');
    } catch (saveError) {
      console.warn('[SearchResults] 保存搜索失败:', saveError?.message || saveError);
      showToast.error('保存搜索失败，请重试');
    }
  }, [currentQuery, currentQuerySaved, initialSearchMode, filters]);

  // 点击已保存搜索：带着保存时的筛选条件重跑。
  const handleSavedSearchPress = useCallback(
    saved => {
      if (!saved?.query) {
        return;
      }
      const query = saved.query;
      const mode = saved.mode || 'text';
      setCurrentQuery(query);
      setShowHistory(false);
      setIsLoading(true);
      setError(null);
      setVisibleCount(SEARCH_RESULTS_PAGE_SIZE);
      if (saved.filters) {
        setFilters(saved.filters);
      }

      dispatch(search({ query, mode }))
        .unwrap()
        .then(payload => {
          handleSearch(payload?.results || [], query, {
            isOfflineSearch: Boolean(payload?.isOfflineSearch),
          });
        })
        .catch(searchError => {
          setError('搜索失败: ' + (searchError?.message || searchError));
        })
        .finally(() => {
          setIsLoading(false);
        });
    },
    [dispatch, handleSearch],
  );

  // 长按保存搜索可取消保存。
  const handleRemoveSavedSearch = useCallback(saved => {
    if (!saved?.query) {
      return;
    }
    Alert.alert('取消保存', `不再保存「${saved.query}」？`, [
      { text: '保留', style: 'cancel' },
      {
        text: '取消保存',
        style: 'destructive',
        onPress: async () => {
          const next = await removeSavedSearch(SAVED_SEARCH_SCOPE, {
            query: saved.query,
            mode: saved.mode,
          });
          setSavedSearches(next);
          showToast.success('已取消保存搜索');
        },
      },
    ]);
  }, []);

  // NA-SEARCH-15：只有本机已有 Note 的结果才能收藏/归档/删除；
  // 只有服务端索引、未同步到本机的笔记先提示同步，避免操作空对象。
  const handleResultLongPress = useCallback(async result => {
    const type = getSearchResultType(result);
    if (NON_NOTE_RESULT_TYPES.includes(type)) {
      showToast.info('该结果不是笔记，暂不支持此操作');
      return;
    }
    let localNote = null;
    try {
      const realm = await realmService.getRealm();
      localNote = findLocalNoteForSearchResult(realm, result);
    } catch (realmError) {
      console.warn('读取本地笔记失败，长按操作不可用:', realmError);
    }
    if (!localNote) {
      showToast.info('该笔记尚未同步到本机，请先同步后再操作');
      return;
    }
    setActionTarget({ result, note: localNote });
  }, []);

  const handleToggleTargetFlag = useCallback(
    async field => {
      const note = actionTarget?.note;
      const noteId = note && String(note._id || note.id || '');
      if (!noteId) {
        showToast.error('操作失败：笔记 ID 无效');
        return;
      }
      const nextValue =
        field === 'is_favorite'
          ? note.is_favorite !== true
          : note.is_archived !== true;
      try {
        const action = await dispatch(
          updateNote({ id: noteId, noteData: { [field]: nextValue } }),
        );
        if (!action || action.meta?.requestStatus === 'rejected') {
          throw new Error(
            (action && action.payload) || '笔记状态更新失败，请重试',
          );
        }
        setResults(previous =>
          previous.map(item =>
            item === actionTarget?.result ||
            String(getSearchResultEntityId(item)) === noteId
              ? { ...item, [field]: nextValue }
              : item,
          ),
        );
        showToast.success(
          field === 'is_favorite'
            ? nextValue
              ? '已收藏笔记'
              : '已取消收藏'
            : nextValue
              ? '已归档笔记'
              : '已取消归档',
        );
      } catch (updateError) {
        showToast.error(updateError.message || '操作失败，请重试');
      }
    },
    [actionTarget, dispatch],
  );

  const handleDeleteTarget = useCallback(
    note => {
      const noteId = note && String(note._id || note.id || '');
      if (!noteId) {
        showToast.error('删除失败：笔记 ID 无效');
        return;
      }
      const resultId = String(
        getSearchResultEntityId(actionTarget?.result) || '',
      );
      const deletedIds = new Set([noteId, resultId].filter(Boolean));
      Alert.alert(
        '确认删除',
        '笔记将移到「最近删除」，可在那里恢复或彻底删除。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: async () => {
              try {
                await dispatch(deleteNote(noteId)).unwrap();
                setResults(previous =>
                  previous.filter(
                    item =>
                      item !== actionTarget?.result &&
                      !deletedIds.has(
                        String(getSearchResultEntityId(item) || ''),
                      ),
                  ),
                );
                showToast.success('笔记已移到最近删除');
              } catch (deleteError) {
                showToast.error(
                  (deleteError && deleteError.message) ||
                    '删除笔记失败，请重试',
                );
              }
            },
          },
        ],
      );
    },
    [actionTarget, dispatch],
  );

  // 处理历史项点击（接收完整对象）
  const handleHistoryItemPress = (historyItem) => {
    const history = typeof historyItem === 'string'
      ? { query: historyItem, mode: 'text' }
      : (historyItem || {});

    setCurrentQuery(history.query);
    setIsLoading(true);

    // 执行搜索（thunk 的 unwrap 结果形如 {results: [...]}）
    dispatch(search({
      query: history.query,
      mode: history.mode || 'text',
    }))
      .unwrap()
      .then(payload => {
        handleSearch(payload?.results || [], history.query);
      })
      .catch(searchErr => {
        setError('搜索失败: ' + (searchErr?.message || searchErr));
      })
      .finally(() => {
        setIsLoading(false);
        setShowHistory(false);
      });
  };

  // 处理结果点击——先解析本地 Note，再按真实笔记类型进入对应页面。
  const handleResultPress = async (result) => {
    console.log('点击搜索结果:', result);

    let localNote = null;
    try {
      const realm = await realmService.getRealm();
      localNote = findLocalNoteForSearchResult(realm, result);
    } catch (realmError) {
      console.warn('读取本地笔记失败，按搜索结果自身字段跳转:', realmError);
    }

    const resultType = String(result?.type || result?.entity_type || '').toLowerCase();
    // 记录「最近访问」（WS-U）：在线结果的 id 是索引 id，必须用 object_id/本地 id。
    if (!NON_NOTE_RESULT_TYPES.includes(resultType)) {
      const openedId = localNote?._id || getSearchResultEntityId(result);
      if (openedId) {
        markNoteOpenedAt(openedId);
      }
    }

    const target = buildSearchResultNavigation(result, localNote);
    if (!target) {
      Alert.alert(
        '无法打开',
        '原文件不在本机或搜索结果缺少文件地址，请先同步该笔记后再试。',
      );
      return;
    }

    try {
      navigation.navigate(target.screen, target.params);
    } catch (navigationError) {
      console.error('搜索结果跳转失败:', navigationError);
      Alert.alert('跳转失败', '无法打开该文件，请稍后重试');
    }
  };

  // 渲染结果项
  const renderResultItem = ({ item, index }) => {
    const resultType = getSearchResultType(item);
    const snippet = getSearchResultSnippet(item);

    // 根据结果类型选择图标
    let iconName = 'description';
    if (resultType === 'tag') {iconName = 'local-offer';}
    else if (resultType === 'knowledge' || resultType === 'knowledge_node') {iconName = 'bubble-chart';}
    else if (resultType === 'pdf') {iconName = 'picture-as-pdf';}
    else if (resultType === 'canvas') {iconName = 'gesture';}
    else if (
      resultType === 'paged_note' ||
      resultType === 'paged' ||
      resultType === 'fluid_paged'
    ) {iconName = 'draw';}
    else if (resultType === 'card') {iconName = 'sticky-note-2';}
    else if (resultType === 'image') {iconName = 'image';}
    else if (resultType === 'audio') {iconName = 'audiotrack';}
    else if (resultType === 'video') {iconName = 'movie';}

    return (
      <TouchableOpacity
        style={[styles.resultItem, { backgroundColor: colors.card }]}
        onPress={() => handleResultPress(item)}
        onLongPress={() => handleResultLongPress(item)}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${getSearchResultTypeLabel(item)}：${item.title}`}
        accessibilityHint="双击打开，长按查看更多操作"
        testID={`item.searchResult.${resultAnchorId(item, index)}`}
      >
        <View style={[styles.resultIconContainer, { backgroundColor: colors.primaryLight }]}>
          <Icon name={iconName} size={24} color={colors.primary} />
        </View>
        <View style={styles.resultContent}>
          <Text
            variant="body"
            size="medium"
            bold
            numberOfLines={1}
            style={styles.resultTitle}
          >
            {item.title}
          </Text>
          <Text
            variant="body"
            size="small"
            color="textSecondary"
            numberOfLines={2}
            style={styles.resultExcerpt}
            testID={`text.searchResult.excerpt.${resultAnchorId(item, index)}`}
          >
            {buildHighlightSegments(snippet, currentQuery).map(
              (segment, segmentIndex) =>
                segment.highlight ? (
                  <Text
                    key={`segment-${segmentIndex}`}
                    style={[
                      styles.resultHighlight,
                      { backgroundColor: `${colors.primary}33` },
                    ]}
                  >
                    {segment.text}
                  </Text>
                ) : (
                  <Text key={`segment-${segmentIndex}`}>{segment.text}</Text>
                ),
            )}
          </Text>
          <View style={styles.resultMeta}>
            <Text
              variant="caption"
              color="textTertiary"
              style={styles.resultType}
            >
              {getSearchResultTypeLabel(item)}
            </Text>
            {item.updatedAt && (
              <Text
                variant="caption"
                color="textTertiary"
              >
                {item.updatedAt}
              </Text>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  // 渲染空状态
  const renderEmptyState = () => (
    <ScreenState
      status="empty"
      scope="searchResults"
      icon="search-off"
      title="没有找到相关结果"
      message="尝试使用不同的关键词或搜索方式"
    />
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]} testID="screen.searchResults">
      {/* 自动化取证锚点：零尺寸、无样式，不参与布局，仅承载页面状态 */}
      <View testID={`state.searchResults.state.${isLoading ? 'loading' : error ? 'error' : filteredResults.length > 0 ? 'ready' : 'empty'}`} />
      <View testID={`state.searchResults.history.visibility.${showHistory ? 'visible' : 'hidden'}`} />
      <View testID={`state.searchResults.filters.visibility.${showFilters ? 'visible' : 'hidden'}`} />
      <View testID={`state.searchResults.refreshing.visibility.${isRefreshing ? 'visible' : 'hidden'}`} />
      <View testID={`state.searchResults.results.count.${filteredResults.length}`} />
      <View testID={`state.searchResults.results.total.${results.length}`} />
      <View testID={`state.searchResults.filters.modified.${Object.values(filters).some(v => Array.isArray(v) ? v.length > 0 : v !== null && v !== 'all' && v !== 'relevance') ? 'true' : 'false'}`} />
      <View testID={`state.searchResults.offline.${isOfflineSearch ? 'true' : 'false'}`} />
      <View testID={`state.searchResults.saved.count.${savedSearches.length}`} />
      <View testID={`state.searchResults.saved.current.${currentQuerySaved ? 'true' : 'false'}`} />
      <View testID={`state.searchResults.pagination.visible.${Math.min(visibleCount, filteredResults.length)}`} />
      <View testID={`state.searchResults.pagination.hasMore.${hasMoreResults ? 'true' : 'false'}`} />
      <View testID={`state.searchResults.actions.visibility.${actionTarget ? 'visible' : 'hidden'}`} />
      {actionTarget && (
        <View testID={`state.searchResults.action.noteId.${String(actionTarget.note?._id || actionTarget.note?.id || '')}`} />
      )}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
        <ScreenHeaderBackButton onPress={() => navigation.goBack()} testID="action.searchResults.back" style={styles.backButton} />
        <Text
          variant="heading"
          level="h6"
          style={styles.headerTitle}
        >
          搜索结果
        </Text>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.headerButton}
            onPress={handleToggleSavedSearch}
            accessibilityRole="button"
            accessibilityLabel={currentQuerySaved ? '取消保存搜索' : '保存搜索'}
            accessibilityState={{ selected: currentQuerySaved }}
            testID="action.searchResults.toggleSaved"
          >
            <Icon
              name={currentQuerySaved ? 'bookmark' : 'bookmark-border'}
              size={24}
              color={currentQuerySaved ? colors.primary : colors.text}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => setShowHistory(!showHistory)}
            accessibilityRole="button"
            accessibilityLabel="搜索历史"
            accessibilityState={{ expanded: showHistory }}
            testID="action.searchResults.toggleHistory"
          >
            <Icon
              name="history"
              size={24}
              color={showHistory ? colors.primary : colors.text}
            />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.headerButton}
            onPress={() => setShowFilters(!showFilters)}
            accessibilityRole="button"
            accessibilityLabel="搜索筛选"
            accessibilityState={{ expanded: showFilters }}
            testID="action.searchResults.toggleFilters"
          >
            <Icon
              name="filter-list"
              size={24}
              color={showFilters ? colors.primary : colors.text}
            />
            {Object.values(filters).some(v =>
              Array.isArray(v) ? v.length > 0 : v !== null && v !== 'all' && v !== 'relevance'
            ) && (
              <View style={[styles.filterBadge, { backgroundColor: colors.primary }]} testID="state.searchResults.filters.badge.visible" />
            )}
          </TouchableOpacity>
        </View>
      </View>

      <UnifiedSearchBar
        searchScope="home"
        resultScreenName="SearchResults"
        initialQuery={currentQuery}
        onSearch={handleSearch}
        onFocus={() => setShowHistory(true)}
      />

      {savedSearches.length > 0 && (
        <View style={[styles.savedRow, { borderBottomColor: colors.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.savedRowContent}
            testID="list.searchResults.savedSearches"
          >
            {savedSearches.map((saved, index) => (
              <TouchableOpacity
                key={`${saved.query}-${saved.mode}-${index}`}
                style={[
                  styles.savedChip,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                  },
                ]}
                onPress={() => handleSavedSearchPress(saved)}
                onLongPress={() => handleRemoveSavedSearch(saved)}
                accessibilityRole="button"
                accessibilityLabel={`已保存搜索：${saved.query}`}
                accessibilityHint="双击重新搜索，长按删除"
                testID={`item.searchResult.saved.${index}`}
              >
                <Icon name="bookmark" size={14} color={colors.primary} />
                <Text
                  variant="caption"
                  color="textSecondary"
                  numberOfLines={1}
                  style={styles.savedChipText}
                >
                  {saved.query}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}

      {showFilters && (
        <SearchFilters
          onApplyFilters={handleApplyFilters}
          initialFilters={filters}
        />
      )}

      {showHistory && (
        <SearchHistory
          onHistoryItemPress={handleHistoryItemPress}
          visible={showHistory}
        />
      )}

      {isLoading ? (
        <View testID="state.searchResults.loading">
          <ListSkeleton
            rows={6}
            colors={colors}
            testID="skeleton.searchResults"
            accessibilityLabel="搜索中..."
          />
        </View>
      ) : error ? (
        <ScreenState
          status="error"
          scope="searchResults"
          title="搜索失败"
          message={error}
          onRetry={handleRefresh}
          style={styles.errorContainer}
        />
      ) : (
        <FlatList
          data={visibleResults}
          renderItem={renderResultItem}
          keyExtractor={(item, index) => resultAnchorId(item, index)}
          contentContainerStyle={styles.resultsList}
          ListEmptyComponent={renderEmptyState}
          ListFooterComponent={
            filteredResults.length > SEARCH_RESULTS_PAGE_SIZE ? (
              <View style={styles.listFooter} testID="panel.searchResults.pagination">
                <Text variant="caption" color="textSecondary">
                  已显示 {Math.min(visibleCount, filteredResults.length)} /{' '}
                  {filteredResults.length}
                </Text>
                {hasMoreResults && (
                  <TouchableOpacity
                    style={styles.loadMoreButton}
                    onPress={loadMoreResults}
                    accessibilityRole="button"
                    accessibilityLabel="加载更多搜索结果"
                    testID="action.searchResults.loadMore"
                  >
                    <Text variant="caption" color="primary">
                      加载更多
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : null
          }
          onEndReached={hasMoreResults ? loadMoreResults : undefined}
          onEndReachedThreshold={0.3}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
          testID="list.searchResults.results"
        />
      )}

      {/* 结果统计 */}
      {!isLoading && !error && filteredResults.length > 0 && (
        <View style={[styles.resultsStats, { backgroundColor: colors.card }]} testID="panel.searchResults.stats">
          <Text
            variant="caption"
            color="textSecondary"
          >
            找到 {filteredResults.length} 个结果
            {filteredResults.length > SEARCH_RESULTS_PAGE_SIZE &&
              ` (已显示 ${Math.min(visibleCount, filteredResults.length)})`}
            {filteredResults.length !== results.length && ` (已过滤，共 ${results.length} 个)`}
            {isOfflineSearch && ' (本地搜索)'}
          </Text>
        </View>
      )}

      <NoteActionsSheet
        visible={Boolean(actionTarget)}
        note={actionTarget?.note}
        colors={colors}
        onClose={() => setActionTarget(null)}
        onToggleFavorite={() => handleToggleTargetFlag('is_favorite')}
        onToggleArchive={() => handleToggleTargetFlag('is_archived')}
        onDelete={handleDeleteTarget}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  backButton: {
    marginRight: 8,
    flexShrink: 0,
  },
  headerTitle: {
    flex: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerButton: {
    padding: 8,
    marginLeft: 8,
    position: 'relative',
  },
  filterBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  savedRow: {
    borderBottomWidth: 1,
    paddingVertical: 8,
  },
  savedRowContent: {
    paddingHorizontal: 16,
  },
  savedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginRight: 8,
    maxWidth: 200,
  },
  savedChipText: {
    marginLeft: 4,
  },
  listFooter: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  loadMoreButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorText: {
    marginTop: 16,
    textAlign: 'center',
  },
  resultsList: {
    padding: 16,
    flexGrow: 1,
  },
  resultItem: {
    flexDirection: 'row',
    borderRadius: 8,
    marginBottom: 12,
    padding: 12,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  resultIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  resultContent: {
    flex: 1,
  },
  resultTitle: {
    marginBottom: 4,
  },
  resultExcerpt: {
    marginBottom: 8,
  },
  resultHighlight: {
    borderRadius: 2,
  },
  resultMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  resultType: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.05)',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  emptyTitle: {
    marginTop: 16,
    marginBottom: 8,
  },
  emptySubtitle: {
    textAlign: 'center',
  },
  resultsStats: {
    padding: 8,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(0,0,0,0.05)',
    alignItems: 'center',
  },
});

export default withHorizontalSafeArea(SearchResultsScreen);
