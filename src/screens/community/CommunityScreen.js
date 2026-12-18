import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useDispatch, useSelector } from 'react-redux';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../../context/ThemeContext';
import { Card, ScreenState, Skeleton } from '../../components/common';
import { showToast } from '../../components/common/ToastHelper';
import { UnifiedSearchBar } from '../../components/search';
import {
  fetchCommunityCategories,
  fetchPostDetail,
  fetchPosts,
  likePost,
  selectCommunityCategories,
  toggleBookmark,
} from '../../redux/slices/communitySlice';
import networkService from '../../services/network/networkService';
import networkErrorService from '../../services/networkErrorService';
import realmService from '../../services/database/realmService';
import { SPACING } from '../../utils/constants/dimensions';
import tryRestoreDevSession from '../../services/auth/devSessionRestore';
import { withHorizontalSafeArea } from '../../utils/safeArea';

const FALLBACK_THEME = {
  background: '#F2F7FB',
  card: '#FFFFFF',
  text: '#102A43',
  textSecondary: '#5B7083',
  primary: '#2196F3',
  border: '#D7E8F8',
};

const DEV_COMMUNITY_QA_USER_ID = '1';
const resolveInlineCommunityError = (message) => {
  const normalized = String(message || '').trim();

  if (!normalized) {
    return '社区内容加载失败，请稍后刷新重试';
  }

  if (normalized === 'Request failed with status code 500') {
    return '社区服务暂时不可用，请稍后刷新重试';
  }

  if (normalized === 'Request failed with status code 404') {
    return '社区内容暂未找到，请稍后刷新重试';
  }

  if (normalized === 'Request failed with status code 429') {
    return '社区请求过于频繁，请稍后再试';
  }

  return normalized;
};

const CommunityScreen = ({ navigation }) => {
  let palette = FALLBACK_THEME;
  try {
    const themeContext = useTheme();
    const colors = themeContext?.theme?.colors;
    if (colors) {
      palette = {
        background: colors.background || FALLBACK_THEME.background,
        card: colors.card || FALLBACK_THEME.card,
        text: colors.text || FALLBACK_THEME.text,
        textSecondary: colors.textSecondary || FALLBACK_THEME.textSecondary,
        primary: colors.primary || FALLBACK_THEME.primary,
        border: colors.border || FALLBACK_THEME.border,
      };
    }
  } catch (themeError) {
    console.warn('CommunityScreen theme fallback:', themeError?.message || themeError);
  }
  const insets = useSafeAreaInsets();

  const dispatch = useDispatch();
  const requestInFlightRef = useRef(false);
  const [requestInFlight, setRequestInFlight] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [activeCategory, setActiveCategory] = useState('all');
  const [loadMoreError, setLoadMoreError] = useState('');
  const [actionSource, setActionSource] = useState('');
  const [devQaResolvingPost, setDevQaResolvingPost] = useState(false);
  const [devQaDialog, setDevQaDialog] = useState({
    visible: false,
    title: '',
    message: '',
  });

  const { posts, isLoading, error, pagination, likedPosts, bookmarkedPosts } = useSelector((state) => state.community);
  const selectedCommunityCategories = useSelector(selectCommunityCategories);
  // AUD-E-003 后续：``|| []`` 在 render 里每次都会产生新数组，
  // 让下面的 useMemo 依赖每次变化（react-hooks/exhaustive-deps 报错）。
  // 在 useMemo 内部兜底即可保持引用稳定。
  const communityCategories = useMemo(
    () => selectedCommunityCategories || [],
    [selectedCommunityCategories],
  );
  const isAuthenticated = useSelector((state) => state.auth?.isAuthenticated);
  const currentUser = useSelector((state) => state.auth?.user);
  const hasMore = pagination.page < pagination.totalPages;
  const interactionBusy = isLoading || refreshing || requestInFlight;
  // AUD-E-003：分类以 community 接口为准，不再硬编码与笔记域无关的 slug。
  const categoryOptions = useMemo(
    () => [
      { key: 'all', label: '全部' },
      ...communityCategories
        .filter(category => category && category.id)
        .map(category => ({
          key: String(category.id),
          label: category.name || category.slug || '未命名分类',
        })),
    ],
    [communityCategories],
  );
  const currentCategoryLabel = categoryOptions.find((i) => i.key === activeCategory)?.label || '全部';

  const resetTransient = useCallback(() => {
    setLoadMoreError('');
  }, []);

  const closeDevQaDialog = useCallback(() => {
    setDevQaDialog((current) => ({
      ...current,
      visible: false,
    }));
  }, []);

  const openDevQaDialog = useCallback((title, message) => {
    setDevQaDialog({
      visible: true,
      title,
      message,
    });
  }, []);

  const beginRequestLock = useCallback(() => {
    if (requestInFlightRef.current) {
      return false;
    }

    requestInFlightRef.current = true;
    setRequestInFlight(true);
    return true;
  }, []);

  const releaseRequestLock = useCallback(() => {
    requestInFlightRef.current = false;
    setRequestInFlight(false);
  }, []);

  const ensureAuthenticatedForDetail = useCallback(async () => {
    if (isAuthenticated) {
      return true;
    }

    const restoredSession = await tryRestoreDevSession();
    if (restoredSession?.token) {
      dispatch({ type: 'auth/setIsAuthenticated', payload: true });
      dispatch({ type: 'auth/setUserInfo', payload: restoredSession.user });
      dispatch({ type: 'auth/setAuthToken', payload: restoredSession.token });
      if (restoredSession.refreshToken) {
        dispatch({ type: 'auth/setAuthRefreshToken', payload: restoredSession.refreshToken });
      }
      return true;
    }

    return false;
  }, [dispatch, isAuthenticated]);

  const loadPosts = useCallback(
    async (targetPage = 1, categoryOverride = undefined) => {
      if (!beginRequestLock()) {
        return;
      }

      const isOnline = await networkService.checkConnection();
      if (!isOnline) {
        releaseRequestLock();
        return;
      }

      try {
        const resolvedCategory = categoryOverride !== undefined
          ? categoryOverride
          : activeCategory === 'all'
            ? undefined
            : activeCategory;
        await dispatch(
          fetchPosts({
            page: targetPage,
            pageSize: 10,
            suppressGlobalErrorUI: true,
            category: resolvedCategory,
          })
        ).unwrap();
      } catch (requestError) {
        const errorMessage = resolveInlineCommunityError(requestError);
        if (targetPage === 1) {
          showToast.error(errorMessage);
        } else {
          setLoadMoreError(errorMessage);
        }
      } finally {
        releaseRequestLock();
      }
    },
    [activeCategory, beginRequestLock, dispatch, releaseRequestLock]
  );

  useEffect(() => {
    dispatch(fetchCommunityCategories());
  }, [dispatch]);

  useEffect(() => {
    const category = activeCategory === 'all' ? undefined : activeCategory;
    loadPosts(1, category);
  }, [activeCategory, loadPosts]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        releaseRequestLock();
        setRefreshing(false);
        setPage(1);
        setActionSource('');
        resetTransient();
      };
    }, [releaseRequestLock, resetTransient])
  );

  const handleRefresh = useCallback(() => {
    if (interactionBusy) {
      return;
    }
    setActionSource('refresh');
    setRefreshing(true);
    setPage(1);
    resetTransient();
    loadPosts(1).finally(() => setRefreshing(false));
  }, [interactionBusy, loadPosts, resetTransient]);

  const handleLoadMore = useCallback(() => {
    if (interactionBusy || !hasMore) {
      return;
    }
    if (!beginRequestLock()) {
      return;
    }
    setActionSource(loadMoreError ? 'retryLoadMore' : 'loadMore');
    const nextPage = page + 1;
    const category = activeCategory === 'all' ? undefined : activeCategory;
    dispatch(
      fetchPosts({
        page: nextPage,
        pageSize: 10,
        suppressGlobalErrorUI: true,
        category,
      })
    )
      .unwrap()
      .then(() => {
        setPage(nextPage);
        setLoadMoreError('');
      })
      .catch((requestError) => {
        if (networkErrorService.isNetworkError(requestError)) {
          networkErrorService.handleApiError(requestError, {
            context: '加载更多社区帖子',
          });
          return;
        }
        setLoadMoreError(requestError?.message || '加载更多失败，请重试');
      })
      .finally(() => {
        releaseRequestLock();
      });
  }, [activeCategory, beginRequestLock, dispatch, hasMore, interactionBusy, loadMoreError, page, releaseRequestLock]);

  const handleLike = useCallback(
    (postId) => {
      if (interactionBusy) {
        return;
      }
      setActionSource(`likePost.${postId}`);
      dispatch(likePost({ postId, liked: !likedPosts[postId] }));
    },
    [dispatch, interactionBusy, likedPosts]
  );

  const handleBookmark = useCallback(
    (postId) => {
      if (interactionBusy) {
        return;
      }
      setActionSource(`bookmarkPost.${postId}`);
      dispatch(toggleBookmark(postId));
    },
    [dispatch, interactionBusy]
  );

  const handleOpenDevQaPostDetail = useCallback(async () => {
    if (interactionBusy || devQaResolvingPost) {
      return;
    }

    setDevQaResolvingPost(true);
    try {
      const candidateIds = [];

      const appendCandidateId = (value) => {
        if (value === null || value === undefined) {
          return;
        }
        const normalizedId = String(value).trim();
        if (!normalizedId || candidateIds.includes(normalizedId)) {
          return;
        }
        candidateIds.push(normalizedId);
      };

      posts?.forEach((post) => appendCandidateId(post?.id));

      try {
        const realm = await realmService.getRealm();
        const cachedData = realm.objects('StorageItem').filtered('key = "community_posts"');
        const cachedPosts = cachedData.length > 0 ? JSON.parse(cachedData[0].value || '[]') : [];
        if (Array.isArray(cachedPosts)) {
          cachedPosts.forEach((post) => appendCandidateId(post?.id));
        }
      } catch (cacheReadError) {
        console.log('CommunityScreen dev QA cache lookup skipped:', cacheReadError?.message || cacheReadError);
      }

      if (candidateIds.length === 0) {
        const result = await dispatch(
          fetchPosts({
            page: 1,
            pageSize: 10,
            suppressGlobalErrorUI: false,
            category: activeCategory === 'all' ? undefined : activeCategory,
          })
        ).unwrap();

        (result?.posts || []).forEach((post) => appendCandidateId(post?.id));
      }

      for (const candidateId of candidateIds) {
        try {
          const detail = await dispatch(fetchPostDetail(candidateId)).unwrap();
          if (detail?.id) {
            setActionSource(`openDevQaPost.${detail.id}`);
            navigation.navigate('PostDetail', { postId: String(detail.id) });
            return;
          }
        } catch (detailError) {
          console.log('CommunityScreen dev QA skipped invalid post detail candidate:', candidateId, detailError?.message || detailError);
        }
      }

      openDevQaDialog(
        '当前暂无可验帖子',
        '社区深层页验证入口暂未解析到可正常打开的帖子详情。请先刷新社区列表，或稍后待后端存在有效帖子后再验收该链路。'
      );
    } catch (requestError) {
      if (networkErrorService.isNetworkError(requestError)) {
        networkErrorService.handleApiError(requestError, {
          context: '解析社区帖子详情验证入口',
          customMessage: '网络连接失败，暂时无法解析可用的帖子详情入口',
        });
      } else {
        openDevQaDialog(
          '帖子详情入口暂不可用',
          '社区深层页验证入口当前未命中可用帖子详情，已阻止跳入失效页面。请稍后重试，或先在社区中生成/确认一条有效帖子。'
        );
      }
    } finally {
      setDevQaResolvingPost(false);
    }
  }, [activeCategory, devQaResolvingPost, dispatch, interactionBusy, navigation, openDevQaDialog, posts]);

  const resolveDevQaPostDetail = useCallback(async () => {
    const candidateIds = [];

    const appendCandidateId = (value) => {
      if (value === null || value === undefined) {
        return;
      }
      const normalizedId = String(value).trim();
      if (!normalizedId || candidateIds.includes(normalizedId)) {
        return;
      }
      candidateIds.push(normalizedId);
    };

    posts?.forEach((post) => appendCandidateId(post?.id));

    try {
      const realm = await realmService.getRealm();
      const cachedData = realm.objects('StorageItem').filtered('key = "community_posts"');
      const cachedPosts = cachedData.length > 0 ? JSON.parse(cachedData[0].value || '[]') : [];
      if (Array.isArray(cachedPosts)) {
        cachedPosts.forEach((post) => appendCandidateId(post?.id));
      }
    } catch (cacheReadError) {
      console.log('CommunityScreen dev QA cache lookup skipped:', cacheReadError?.message || cacheReadError);
    }

    if (candidateIds.length === 0) {
      const result = await dispatch(
        fetchPosts({
          page: 1,
          pageSize: 10,
          suppressGlobalErrorUI: false,
          category: activeCategory === 'all' ? undefined : activeCategory,
        })
      ).unwrap();

      (result?.posts || []).forEach((post) => appendCandidateId(post?.id));
    }

    for (const candidateId of candidateIds) {
      try {
        const detail = await dispatch(fetchPostDetail(candidateId)).unwrap();
        if (detail?.id) {
          return detail;
        }
      } catch (detailError) {
        console.log('CommunityScreen dev QA skipped invalid post detail candidate:', candidateId, detailError?.message || detailError);
      }
    }

    return null;
  }, [activeCategory, dispatch, posts]);

  const handleOpenDevQaSearchUserResult = useCallback(() => {
    if (interactionBusy) {
      return;
    }

    const fallbackUser = {
      id: DEV_COMMUNITY_QA_USER_ID,
      username: '开发联调用户',
      nickname: '开发联调用户',
      bio: '用于社区搜索结果内容态真机联调的占位用户。',
      avatar: '',
    };
    const targetUser = currentUser || fallbackUser;

    setActionSource(`openDevQaSearchUser.${targetUser.id}`);
    navigation.navigate('CommunitySearch', {
      query: targetUser.nickname || targetUser.username || '开发联调用户',
      searchPerformed: true,
      source: 'community',
      results: [
        {
          id: String(targetUser.id || DEV_COMMUNITY_QA_USER_ID),
          type: 'user',
          displayTitle: targetUser.nickname || targetUser.username || '开发联调用户',
          name: targetUser.nickname || targetUser.username || '开发联调用户',
          nickname: targetUser.nickname || targetUser.username || '开发联调用户',
          username: targetUser.username || targetUser.nickname || '开发联调用户',
          avatar: targetUser.avatar || '',
          displayContent: targetUser.bio || '当前用于验证社区搜索结果进入个人主页链路。',
          bio: targetUser.bio || '当前用于验证社区搜索结果进入个人主页链路。',
          isFollowing: false,
        },
      ],
    });
  }, [currentUser, interactionBusy, navigation]);

  const handleOpenDevQaSearchPostResult = useCallback(async () => {
    if (interactionBusy || devQaResolvingPost) {
      return;
    }

    setDevQaResolvingPost(true);
    try {
      const detail = await resolveDevQaPostDetail();
      if (!detail?.id) {
        openDevQaDialog(
          '当前暂无可验搜索帖子',
          '社区搜索结果内容态暂未解析到可正常打开的帖子详情。请先刷新社区列表，或稍后待后端存在有效帖子后再验收该链路。'
        );
        return;
      }

      setActionSource(`openDevQaSearchPost.${detail.id}`);
      navigation.navigate('CommunitySearch', {
        query: detail.title || '开发联调帖子',
        searchPerformed: true,
        source: 'community',
        results: [
          {
            id: String(detail.id),
            type: 'post',
            title: detail.title || '未命名帖子',
            displayTitle: detail.title || '未命名帖子',
            displayContent: detail.content || '当前用于验证社区搜索结果进入帖子详情链路。',
            updatedAt: detail.timestamp || '',
            tags: Array.isArray(detail.tags) ? detail.tags : [],
          },
        ],
      });
    } catch (requestError) {
      if (networkErrorService.isNetworkError(requestError)) {
        networkErrorService.handleApiError(requestError, {
          context: '解析社区搜索帖子结果联调入口',
          customMessage: '网络连接失败，暂时无法解析可用的社区搜索帖子结果',
        });
      } else {
        openDevQaDialog(
          '搜索帖子结果入口暂不可用',
          '社区搜索结果联调入口当前未命中可用帖子详情，已阻止进入失效结果链路。请稍后重试，或先确认后端存在有效帖子。'
        );
      }
    } finally {
      setDevQaResolvingPost(false);
    }
  }, [devQaResolvingPost, interactionBusy, navigation, openDevQaDialog, resolveDevQaPostDetail]);

  const renderPostItem = useCallback(
    ({ item }) => (
      <Card style={[styles.postCard, { backgroundColor: `${palette.card}EE`, borderColor: `${palette.primary}20` }]}>
        <TouchableOpacity
          onPress={() => {
            if (interactionBusy) {
              return;
            }
            ensureAuthenticatedForDetail().then((authenticated) => {
              if (!authenticated) {
                openDevQaDialog('登录态恢复失败', '当前未能恢复真实认证状态，帖子详情接口会被后端拒绝。请稍后重试。');
                return;
              }

              setActionSource(`openPost.${item.id}`);
              navigation.navigate('PostDetail', { postId: item.id });
            });
          }}
          disabled={interactionBusy}
          testID={`item.community.post.${item.id}`}
        >
          <View testID={`state.community.postLike.${item.id}.${likedPosts[item.id] ? 'on' : 'off'}`} />
          <View testID={`state.community.postBookmark.${item.id}.${bookmarkedPosts[item.id] ? 'on' : 'off'}`} />
          <View style={styles.postHeader}>
            <View style={styles.authorContainer}>
              {item.authorAvatar ? (
                <Image source={{ uri: item.authorAvatar }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarFallback]} />
              )}
              <Text style={[styles.authorName, { color: palette.text }]}>{item.author}</Text>
            </View>
            <Text style={[styles.timestamp, { color: palette.textSecondary }]}>{new Date(item.timestamp).toLocaleDateString()}</Text>
          </View>
          <Text style={[styles.postTitle, { color: palette.text }]}>{item.title}</Text>
          <Text style={[styles.postPreview, { color: palette.textSecondary }]}>{item.preview}</Text>
          <View style={styles.tagsContainer}>
            {(item.tags || []).map((tag, index) => (
              <View key={`${item.id}-tag-${index}`} style={[styles.tag, { borderColor: `${palette.primary}2B` }]}>
                <Text style={[styles.tagText, { color: palette.primary }]}>{tag}</Text>
              </View>
            ))}
          </View>
          <View style={styles.postFooter}>
            <TouchableOpacity onPress={() => handleLike(item.id)} style={styles.statItem} disabled={interactionBusy} testID={`action.community.like.${item.id}`}>
              <Icon name={likedPosts[item.id] ? 'thumb-up' : 'thumb-up-off-alt'} size={16} color={likedPosts[item.id] ? palette.primary : palette.textSecondary} />
              <Text style={[styles.statText, { color: palette.textSecondary }]}>{item.likes}</Text>
            </TouchableOpacity>
            <View style={styles.statItem}>
              <Icon name="comment" size={16} color={palette.textSecondary} />
              <Text style={[styles.statText, { color: palette.textSecondary }]}>{item.comments}</Text>
            </View>
            <View style={styles.statItem}>
              <Icon name="file-download" size={16} color={palette.textSecondary} />
              <Text style={[styles.statText, { color: palette.textSecondary }]}>{item.downloads}</Text>
            </View>
            <TouchableOpacity
              onPress={() => handleBookmark(item.id)}
              style={styles.statItem}
              disabled={interactionBusy}
              accessibilityRole="button"
              accessibilityLabel={bookmarkedPosts[item.id] ? '取消收藏' : '收藏'}
              accessibilityState={{ selected: Boolean(bookmarkedPosts[item.id]), disabled: interactionBusy }}
              testID={`action.community.bookmark.${item.id}`}
            >
              <Icon name={bookmarkedPosts[item.id] ? 'bookmark' : 'bookmark-border'} size={16} color={bookmarkedPosts[item.id] ? palette.primary : palette.textSecondary} />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Card>
    ),
    [bookmarkedPosts, ensureAuthenticatedForDetail, handleBookmark, handleLike, interactionBusy, likedPosts, navigation, openDevQaDialog, palette.card, palette.primary, palette.text, palette.textSecondary]
  );

  const renderDevQaPanel = useCallback(() => (
    <View style={styles.devQaPanel} testID="panel.community.devQa">
      <View style={styles.devQaHead}>
        <Icon name="science" size={16} color={palette.primary} />
        <Text style={[styles.devQaTitle, { color: palette.text }]}>社区深层页验证入口</Text>
      </View>
      <Text style={[styles.devQaText, { color: palette.textSecondary }]}>
        仅开发联调可见，用于平板真机快速命中帖子详情、粉丝列表、关注列表、个人主页与社区搜索结果内容态。
      </Text>
      <View style={styles.devQaActions}>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={handleOpenDevQaPostDetail}
          disabled={devQaResolvingPost}
          testID="action.community.devQa.postDetail"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>
            {devQaResolvingPost ? '解析中…' : '帖子详情'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={() => navigation.navigate('Followers', { userId: DEV_COMMUNITY_QA_USER_ID })}
          testID="action.community.devQa.followers"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>粉丝列表</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={() => navigation.navigate('Following', { userId: DEV_COMMUNITY_QA_USER_ID })}
          testID="action.community.devQa.following"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>关注列表</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={() => navigation.navigate('UserProfile', {
            userId: currentUser?.id || DEV_COMMUNITY_QA_USER_ID,
            initialUser: currentUser || { id: DEV_COMMUNITY_QA_USER_ID, username: '开发联调用户' },
          })}
          testID="action.community.devQa.userProfile"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>个人主页</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={handleOpenDevQaSearchUserResult}
          testID="action.community.devQa.searchUserResult"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>搜索用户结果</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.devQaButton, { borderColor: `${palette.primary}33`, backgroundColor: `${palette.primary}12` }]}
          onPress={handleOpenDevQaSearchPostResult}
          disabled={devQaResolvingPost}
          testID="action.community.devQa.searchPostResult"
        >
          <Text style={[styles.devQaButtonText, { color: palette.primary }]}>
            {devQaResolvingPost ? '解析中…' : '搜索帖子结果'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  ), [currentUser, devQaResolvingPost, handleOpenDevQaPostDetail, handleOpenDevQaSearchPostResult, handleOpenDevQaSearchUserResult, navigation, palette.primary, palette.text, palette.textSecondary]);

  const footer = useMemo(() => {
    if (posts.length === 0) {
      return null;
    }
    if (isLoading) {
      return (
        <>
          <View style={styles.footerLoader} testID="state.community.loadingMore">
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={[styles.footerText, { color: palette.textSecondary }]}>加载更多中…</Text>
          </View>
          {__DEV__ ? <View style={styles.devQaFooterWrap}>{renderDevQaPanel()}</View> : null}
        </>
      );
    }
    if (!hasMore) {
      return (
        <>
          <View style={styles.footerLoader} testID="state.community.endOfList">
            <Icon name="check-circle" size={16} color={palette.primary} />
            <Text style={[styles.footerText, { color: palette.textSecondary }]}>已加载全部内容</Text>
          </View>
          {__DEV__ ? <View style={styles.devQaFooterWrap}>{renderDevQaPanel()}</View> : null}
        </>
      );
    }
    return __DEV__ ? <View style={styles.devQaFooterWrap}>{renderDevQaPanel()}</View> : null;
  }, [hasMore, isLoading, palette.primary, palette.textSecondary, posts.length, renderDevQaPanel]);

  const renderEmpty = () => (
    <View>
      {error ? (
        <ScreenState
          status="error"
          scope="community.feed"
          title="社区内容加载失败"
          message={resolveInlineCommunityError(error)}
          onRetry={handleRefresh}
        />
      ) : (
        <ScreenState
          status="empty"
          scope="community.feed"
          testID="state.community.empty"
          icon="forum"
          title="暂无社区内容"
          message="可下拉刷新，或切换分类后再试。"
          actionLabel="立即刷新"
          onAction={handleRefresh}
          actionTestID="action.community.refreshEmpty"
        />
      )}
      {__DEV__ ? renderDevQaPanel() : null}
    </View>
  );

  const renderSkeleton = () => (
    <View style={styles.skeletonContainer} testID="state.community.loading">
      {[1, 2, 3].map((item) => (
        <View key={item} style={[styles.postCard, styles.skeletonCard]}>
          <View style={styles.skeletonHeader}>
            <Skeleton circle width={40} height={40} />
            <View style={styles.skeletonMeta}>
              <Skeleton width={120} height={15} style={styles.skeletonLineTight} />
              <Skeleton width={80} height={10} />
            </View>
          </View>
          <Skeleton width="100%" height={20} style={styles.skeletonLine} />
          <Skeleton width="78%" height={14} style={styles.skeletonLineWide} />
          <View style={styles.skeletonFooter}>
            <Skeleton width={60} height={20} />
            <Skeleton width={60} height={20} />
            <Skeleton width={60} height={20} />
          </View>
        </View>
      ))}
    </View>
  );

  const pageState = isLoading && posts.length === 0 ? 'loading' : posts.length > 0 ? 'ready' : error ? 'error' : 'empty';
  const topInsetSpacing = Platform.OS === 'android' ? 0 : Math.max(insets.top, 12);
  const shouldShowInlineError = Boolean(error) && posts.length > 0;

  return (
    <>
      <View
        style={[
          styles.container,
          {
            backgroundColor: palette.background,
            paddingTop: topInsetSpacing,
            paddingBottom: Math.max(insets.bottom, SPACING.SMALL),
          },
        ]}
        testID={`state.community.pageState.${pageState}`}
      >
        <View testID={`state.community.busy.visibility.${interactionBusy ? 'visible' : 'hidden'}`} />
        <View testID={`state.community.actionSource.visibility.${actionSource ? 'visible' : 'hidden'}`} />
        <View testID={`state.community.activeCategory.${activeCategory}`} />
        {/* 自动化取证锚点：零尺寸，不参与布局。根 View 已被 pageState 占用，页面根锚点单独登记 */}
        <View testID="screen.community" />
        <View testID={`state.community.refreshing.visibility.${refreshing ? 'visible' : 'hidden'}`} />
        <View testID={`state.community.posts.count.${posts.length}`} />

        <View style={styles.header}>
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitle, { color: palette.text }]}>社区</Text>
            <Text style={[styles.headerSubtitle, { color: palette.textSecondary }]}>浏览帖子、动态和社区资源</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.headerButton}
              onPress={handleRefresh}
              disabled={interactionBusy}
              accessibilityRole="button"
              accessibilityLabel="刷新社区内容"
              accessibilityState={{ disabled: interactionBusy, busy: refreshing }}
              testID="action.community.refresh"
            >
              <Icon name="refresh" size={21} color={palette.text} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.headerButton}
              onPress={() => {
                if (interactionBusy) {
                  return;
                }
                setActionSource('openNotifications');
                navigation.navigate('Notifications');
              }}
              disabled={interactionBusy}
              accessibilityRole="button"
              accessibilityLabel="通知消息"
              accessibilityState={{ disabled: interactionBusy }}
              testID="action.community.notifications"
            >
              <Icon name="notifications" size={21} color={palette.text} />
            </TouchableOpacity>
          </View>
        </View>

        {shouldShowInlineError ? (
          <View style={styles.errorBanner} testID="state.community.errorBanner">
            <Icon name="cloud-off" size={16} color="#B91C1C" />
            <Text style={styles.errorBannerText}>{resolveInlineCommunityError(error)}</Text>
            <TouchableOpacity onPress={handleRefresh} disabled={interactionBusy} testID="action.community.retryInlineError">
              <Text style={styles.loadMoreRetryText}>刷新</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.searchContainer}>
          <UnifiedSearchBar
            searchScope="community"
            resultScreenName="CommunitySearch"
            disableAutoNavigate
            onSearch={(results, query, options = {}) => {
              if (interactionBusy) {
                return;
              }
              setActionSource('openSearchResults');
              navigation.navigate('CommunitySearch', {
                results: Array.isArray(results) ? results : [],
                query: query || '',
                searchMode: options.searchMode || 'text',
                isOfflineSearch: options.isOfflineSearch || false,
                searchPerformed: true,
                source: 'community',
              });
            }}
          />
        </View>

        <View style={styles.categoryWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {categoryOptions.map((option) => (              <TouchableOpacity
                key={option.key}
                style={[
                  styles.categoryButton,
                  activeCategory === option.key ? { backgroundColor: palette.primary, borderColor: palette.primary } : null,
                  interactionBusy ? styles.disabled : null,
                ]}
                onPress={() => {
                  if (interactionBusy || option.key === activeCategory) {
                    return;
                  }
                  setActionSource(`switchCategory.${option.key}`);
                  setPage(1);
                  resetTransient();
                  setActiveCategory(option.key);
                }}
                disabled={interactionBusy}
                testID={`filter.community.${option.key}`}
              >
                <Text style={activeCategory === option.key ? styles.categoryTextActive : [styles.categoryText, { color: palette.primary }]}>
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <View style={styles.activeHint}>
            <Icon name="tune" size={14} color={palette.primary} />
            <Text style={[styles.activeHintText, { color: palette.primary }]} testID="state.community.activeCategoryText">
              当前分类：{currentCategoryLabel}
            </Text>
          </View>
        </View>

        {loadMoreError ? (
          <View style={styles.loadMoreErrorBanner} testID="state.community.loadMoreError">
            <Icon name="warning-amber" size={16} color="#B45309" />
            <Text style={styles.loadMoreErrorText}>{loadMoreError}</Text>
            <TouchableOpacity onPress={handleLoadMore} disabled={interactionBusy} testID="action.community.retryLoadMore">
              <Text style={styles.loadMoreRetryText}>重试</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {isLoading && posts.length === 0 ? (
          renderSkeleton()
        ) : (
          <FlatList
            data={posts}
            renderItem={renderPostItem}
            keyExtractor={(item) => String(item.id)}
            contentContainerStyle={posts.length > 0 ? styles.listContainer : styles.emptyListContainer}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} colors={[palette.primary]} tintColor={palette.primary} />}
            onEndReached={handleLoadMore}
            onEndReachedThreshold={0.5}
            ListFooterComponent={footer}
            ListEmptyComponent={renderEmpty}
            testID="list.community.posts"
          />
        )}

        <TouchableOpacity
          style={[
            styles.fabButton,
            {
              backgroundColor: palette.primary,
              bottom: Math.max(insets.bottom, SPACING.LARGE),
            },
            interactionBusy ? styles.disabled : null,
          ]}
          onPress={() => {
            if (interactionBusy) {
              return;
            }
            setActionSource('createPost');
            navigation.navigate('CreatePost');
          }}
          disabled={interactionBusy}
          testID="action.community.createPost"
        >
          <Icon name="add" size={26} color="#FFFFFF" />
          <Text style={styles.fabButtonText}>发布</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={devQaDialog.visible}
        transparent
        animationType={modalAnimationType('fade')}
        onRequestClose={closeDevQaDialog}
      >
        <View style={styles.dialogOverlay}>
          <View style={[styles.dialogCard, { backgroundColor: palette.card, borderColor: `${palette.primary}22` }]}>
            <View style={[styles.dialogIconWrap, { backgroundColor: `${palette.primary}14`, borderColor: `${palette.primary}24` }]}>
              <Icon name="travel-explore" size={24} color={palette.primary} />
            </View>
            <Text style={[styles.dialogTitle, { color: palette.text }]}>{devQaDialog.title}</Text>
            <Text style={[styles.dialogMessage, { color: palette.textSecondary }]}>{devQaDialog.message}</Text>
            <TouchableOpacity
              style={[styles.dialogPrimaryButton, { backgroundColor: palette.primary }]}
              onPress={closeDevQaDialog}
              testID="action.community.devQa.dialog.confirm"
            >
              <Text style={styles.dialogPrimaryText}>知道了</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.LARGE,
    paddingTop: 0,
    paddingBottom: 10,
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderBottomWidth: 1,
    borderBottomColor: '#DDEAF7',
  },
  headerTitleWrap: {
    flex: 1,
    paddingRight: SPACING.MEDIUM,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 2,
  },
  headerSubtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  headerActions: { flexDirection: 'row', gap: 8 },
  headerButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CAE0F6',
    backgroundColor: 'rgba(33,150,243,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: { paddingHorizontal: SPACING.MEDIUM, marginTop: 4, marginBottom: 8 },
  categoryWrap: {
    paddingTop: 8,
    paddingBottom: 10,
    paddingHorizontal: SPACING.MEDIUM,
    backgroundColor: 'rgba(255,255,255,0.84)',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#DBEBFA',
  },
  categoryButton: {
    paddingHorizontal: SPACING.LARGE,
    paddingVertical: SPACING.SMALL + 2,
    borderRadius: 24,
    marginRight: SPACING.SMALL,
    borderWidth: 1,
    borderColor: '#B6D8F7',
    backgroundColor: 'rgba(255,255,255,0.80)',
  },
  categoryText: { fontSize: 15, fontWeight: '600' },
  categoryTextActive: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  activeHint: {
    marginTop: 10,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(33,150,243,0.24)',
    backgroundColor: 'rgba(33,150,243,0.10)',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  activeHintText: { marginLeft: 6, fontSize: 12, fontWeight: '600' },
  listContainer: { padding: SPACING.MEDIUM, paddingBottom: SPACING.XLARGE + 24 },
  emptyListContainer: {
    paddingHorizontal: SPACING.MEDIUM,
    paddingTop: SPACING.MEDIUM,
    paddingBottom: SPACING.XLARGE + 24,
  },
  postCard: {
    marginBottom: SPACING.MEDIUM,
    padding: SPACING.MEDIUM,
    borderRadius: 18,
    borderWidth: 1,
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    elevation: 3,
  },
  postHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.SMALL,
    paddingBottom: SPACING.SMALL,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4FA',
  },
  authorContainer: { flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 40, height: 40, borderRadius: 20, marginRight: SPACING.SMALL, backgroundColor: '#D9ECFD' },
  avatarFallback: { backgroundColor: '#D9ECFD' },
  authorName: { fontSize: 15, fontWeight: '700' },
  timestamp: { fontSize: 12 },
  postTitle: { fontSize: 18, fontWeight: '700', marginBottom: SPACING.SMALL },
  postPreview: { fontSize: 14, lineHeight: 21 },
  tagsContainer: { flexDirection: 'row', flexWrap: 'wrap', marginTop: SPACING.SMALL },
  tag: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, marginRight: 6, marginBottom: 6, borderWidth: 1 },
  tagText: { fontSize: 12, fontWeight: '600' },
  postFooter: { flexDirection: 'row', alignItems: 'center', marginTop: SPACING.SMALL, paddingTop: SPACING.SMALL, borderTopWidth: 1, borderTopColor: '#EEF4FA' },
  statItem: { flexDirection: 'row', alignItems: 'center', marginRight: SPACING.MEDIUM, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 18, backgroundColor: 'rgba(247,250,252,0.95)' },
  statText: { marginLeft: 6, fontSize: 12, fontWeight: '600' },
  skeletonContainer: { padding: SPACING.MEDIUM },
  skeletonCard: { padding: SPACING.MEDIUM },
  skeletonHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  skeletonMeta: { marginLeft: 10 },
  skeletonLineTight: { marginBottom: 6 },
  skeletonLine: { marginBottom: 10 },
  skeletonLineWide: { marginBottom: 16 },
  skeletonFooter: { flexDirection: 'row', justifyContent: 'space-between' },
  footerLoader: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D9EAF8',
    backgroundColor: 'rgba(255,255,255,0.88)',
    padding: SPACING.MEDIUM,
    marginTop: SPACING.SMALL,
  },
  devQaFooterWrap: {
    paddingTop: SPACING.SMALL,
    paddingBottom: SPACING.LARGE,
  },
  footerText: { marginLeft: 8, fontSize: 13, fontWeight: '600' },
  devQaPanel: {
    width: '100%',
    marginTop: SPACING.MEDIUM,
    paddingHorizontal: SPACING.LARGE,
    paddingTop: SPACING.LARGE,
    paddingBottom: SPACING.LARGE,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#D6E9FB',
    backgroundColor: 'rgba(255,255,255,0.82)',
  },
  devQaHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  devQaTitle: {
    marginLeft: 6,
    fontSize: 14,
    fontWeight: '700',
  },
  devQaText: {
    marginTop: 8,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  devQaActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginTop: SPACING.MEDIUM,
  },
  devQaButton: {
    minWidth: 88,
    marginHorizontal: 4,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  devQaButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  loadMoreErrorBanner: {
    marginHorizontal: SPACING.MEDIUM,
    marginTop: SPACING.SMALL,
    paddingHorizontal: SPACING.MEDIUM,
    paddingVertical: SPACING.SMALL,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FCD34D',
    backgroundColor: '#FFFBEB',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadMoreErrorText: { flex: 1, color: '#92400E', fontSize: 13, fontWeight: '600' },
  loadMoreRetryText: { color: '#1D4ED8', fontSize: 13, fontWeight: '700' },
  errorBanner: {
    marginHorizontal: SPACING.MEDIUM,
    marginBottom: SPACING.SMALL,
    paddingHorizontal: SPACING.MEDIUM,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEE2E2',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorBannerText: { color: '#B91C1C', flex: 1, fontSize: 13 },
  dialogOverlay: {
    flex: 1,
    paddingHorizontal: SPACING.LARGE,
    backgroundColor: 'rgba(15, 23, 42, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialogCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: SPACING.LARGE,
    paddingTop: SPACING.LARGE,
    paddingBottom: SPACING.MEDIUM,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.16,
    shadowRadius: 28,
    elevation: 10,
  },
  dialogIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.MEDIUM,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  dialogMessage: {
    marginTop: SPACING.SMALL,
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
  },
  dialogPrimaryButton: {
    minWidth: 144,
    borderRadius: 16,
    paddingHorizontal: SPACING.LARGE,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.LARGE,
  },
  dialogPrimaryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  fabButton: {
    position: 'absolute',
    right: SPACING.LARGE,
    width: 116,
    height: 50,
    borderRadius: 25,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1D4ED8',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 20,
    elevation: 8,
  },
  fabButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', marginLeft: 6 },
  disabled: { opacity: 0.56 },
});

export default withHorizontalSafeArea(CommunityScreen);
