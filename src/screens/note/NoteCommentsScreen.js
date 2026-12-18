/**
 * 笔记评论区（NA-EXT-01）。
 *
 * 入口：编辑页顶栏「评论」→ 先把本地笔记上行，再带服务端 Note UUID 进入本页。
 * 页面只调用真实后端 /notes/comments/：
 * - list：分页加载，loading / empty / error / success 四态；
 * - create / reply：输入框提交，失败内联提示，成功后静默刷新列表；
 * - like / unlike：按当前页内的本地点赞状态切换，失败提示不吞掉。
 *
 * 服务端只允许公开笔记或笔记所有者查看评论，无权时返回 403；
 * 页面把 403 展示为错误态而不是空列表，避免「看起来没有评论」误导用户。
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useTheme} from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import ListSkeleton from '../../components/common/ListSkeleton';
import * as noteCommentApi from '../../services/api/noteCommentApi';
import {describeError} from '../../utils/errorMessage';
import {withHorizontalSafeArea} from '../../utils/safeArea';

const PAGE_SIZE = 20;
const MAX_CONTENT_LENGTH = 2000;

const formatTime = value => {
  if (!value) {
    return '';
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const NoteCommentsScreen = ({route, navigation}) => {
  const {theme} = useTheme();
  const colors = theme?.colors || {};
  const insets = useSafeAreaInsets();
  const noteId = route?.params?.noteId;
  const noteTitle = route?.params?.title;

  const [comments, setComments] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadMoreError, setLoadMoreError] = useState('');

  const [content, setContent] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [replyTarget, setReplyTarget] = useState(null);

  const [likedIds, setLikedIds] = useState([]);
  const [likingId, setLikingId] = useState(null);
  const [actionError, setActionError] = useState('');

  const load = useCallback(
    async (nextPage = 1, mode = 'initial') => {
      if (!noteId) {
        setLoadError('缺少笔记信息，无法加载评论');
        setIsLoading(false);
        return;
      }
      if (mode === 'refresh') {
        setIsRefreshing(true);
      } else if (mode === 'more') {
        setIsLoadingMore(true);
        setLoadMoreError('');
      } else if (mode === 'initial') {
        setIsLoading(true);
        setLoadError('');
      }

      try {
        const result = await noteCommentApi.getComments(noteId, {
          page: nextPage,
          pageSize: PAGE_SIZE,
        });
        setComments(previous =>
          nextPage === 1 ? result.items : [...previous, ...result.items],
        );
        setPage(result.page);
        setTotalPages(result.totalPages);
        setTotal(result.total);
        setLoadError('');
        setLoadMoreError('');
      } catch (error) {
        const message = describeError(error, {action: '加载评论'}).message;
        if (nextPage === 1) {
          setLoadError(message);
        } else {
          setLoadMoreError(message);
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    },
    [noteId],
  );

  useEffect(() => {
    load(1, 'initial');
  }, [load]);

  const handleRefresh = useCallback(() => {
    load(1, 'refresh');
  }, [load]);

  const handleLoadMore = useCallback(() => {
    if (isLoadingMore || isLoading || page >= totalPages) {
      return;
    }
    load(page + 1, 'more');
  }, [isLoading, isLoadingMore, load, page, totalPages]);

  const handleReply = useCallback(comment => {
    setReplyTarget({id: comment.id, username: comment.username});
    setFormError('');
  }, []);

  const cancelReply = useCallback(() => {
    setReplyTarget(null);
    setFormError('');
  }, []);

  const handleSubmit = useCallback(async () => {
    if (isSubmitting) {
      return;
    }
    const text = content.trim();
    if (!text) {
      setFormError('请输入评论内容');
      return;
    }
    if (text.length > MAX_CONTENT_LENGTH) {
      setFormError(`评论不能超过 ${MAX_CONTENT_LENGTH} 个字符`);
      return;
    }
    if (!noteId) {
      setFormError('缺少笔记信息，无法发表评论');
      return;
    }

    setIsSubmitting(true);
    setFormError('');
    try {
      if (replyTarget) {
        await noteCommentApi.replyComment(replyTarget.id, text);
      } else {
        await noteCommentApi.createComment({note: noteId, content: text});
      }
      setContent('');
      setReplyTarget(null);
      await load(1, 'silent');
    } catch (error) {
      setFormError(describeError(error, {action: '发表评论'}).message);
    } finally {
      setIsSubmitting(false);
    }
  }, [content, isSubmitting, load, noteId, replyTarget]);

  const handleToggleLike = useCallback(
    async comment => {
      if (!comment?.id || likingId) {
        return;
      }
      const wasLiked = likedIds.includes(comment.id);
      setLikingId(comment.id);
      setActionError('');
      try {
        const result = wasLiked
          ? await noteCommentApi.unlikeComment(comment.id)
          : await noteCommentApi.likeComment(comment.id);
        setLikedIds(previous =>
          wasLiked
            ? previous.filter(id => id !== comment.id)
            : [...previous, comment.id],
        );
        if (Number.isFinite(result?.likesCount)) {
          setComments(previous =>
            previous.map(item =>
              item.id === comment.id
                ? {...item, likesCount: result.likesCount}
                : item,
            ),
          );
        }
      } catch (error) {
        setActionError(describeError(error, {action: '点赞评论'}).message);
      } finally {
        setLikingId(null);
      }
    },
    [likedIds, likingId],
  );

  const usernameById = useMemo(() => {
    const map = new Map();
    comments.forEach(item => map.set(item.id, item.username));
    return map;
  }, [comments]);

  const headerTitle = noteTitle ? `评论 · ${noteTitle}` : '评论';

  const renderComment = useCallback(
    ({item}) => {
      const liked = likedIds.includes(item.id);
      const parentName = item.parentId ? usernameById.get(item.parentId) : null;
      return (
        <View
          style={[
            styles.commentCard,
            {backgroundColor: colors.card, borderColor: colors.border},
            item.isReply && styles.replyCard,
          ]}
          testID={`item.noteComments.${item.id}`}
        >
          <View style={styles.commentHeader}>
            <Text
              style={[styles.username, {color: colors.text}]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
            >
              {item.username}
            </Text>
            <Text
              style={[styles.time, {color: colors.textSecondary}]}
              maxFontSizeMultiplier={1.4}
            >
              {formatTime(item.createdAt)}
            </Text>
          </View>
          {parentName ? (
            <Text
              style={[styles.replyHint, {color: colors.textSecondary}]}
              maxFontSizeMultiplier={1.4}
            >
              回复 @{parentName}
            </Text>
          ) : null}
          <Text
            style={[styles.commentContent, {color: colors.text}]}
            maxFontSizeMultiplier={1.6}
            testID={`text.noteComments.content.${item.id}`}
          >
            {item.content}
          </Text>
          <View style={styles.commentActions}>
            <TouchableOpacity
              onPress={() => handleReply(item)}
              accessibilityRole="button"
              accessibilityLabel={`回复 ${item.username} 的评论`}
              style={styles.actionButton}
              testID={`action.noteComments.reply.${item.id}`}
            >
              <Icon name="reply" size={18} color={colors.textSecondary} />
              <Text
                style={[styles.actionText, {color: colors.textSecondary}]}
                maxFontSizeMultiplier={1.4}
              >
                {item.repliesCount > 0 ? `回复 ${item.repliesCount}` : '回复'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => handleToggleLike(item)}
              disabled={likingId === item.id}
              accessibilityRole="button"
              accessibilityLabel={liked ? '取消点赞' : '点赞'}
              accessibilityState={{selected: liked, disabled: likingId === item.id}}
              style={styles.actionButton}
              testID={`action.noteComments.like.${item.id}`}
            >
              {likingId === item.id ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Icon
                  name={liked ? 'favorite' : 'favorite-border'}
                  size={18}
                  color={liked ? colors.error || '#D32F2F' : colors.textSecondary}
                />
              )}
              <Text
                style={[
                  styles.actionText,
                  {color: liked ? colors.error || '#D32F2F' : colors.textSecondary},
                ]}
                maxFontSizeMultiplier={1.4}
              >
                {item.likesCount}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    },
    [
      colors.border,
      colors.card,
      colors.error,
      colors.primary,
      colors.text,
      colors.textSecondary,
      handleReply,
      handleToggleLike,
      likedIds,
      likingId,
      usernameById,
    ],
  );

  return (
    <View
      style={[styles.container, {backgroundColor: colors.background}]}
      testID="screen.noteComments"
    >
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 6,
            borderBottomColor: colors.border,
            backgroundColor: colors.card,
          },
        ]}
        testID="header.noteComments"
      >
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.noteComments.back"
        />
        <Text
          style={[styles.headerTitle, {color: colors.text}]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
          testID="text.noteComments.headerTitle"
        >
          {headerTitle}
        </Text>
        <Text
          style={[styles.countText, {color: colors.textSecondary}]}
          maxFontSizeMultiplier={1.4}
          testID="text.noteComments.count"
        >
          {total > 0 ? `${total} 条` : ''}
        </Text>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={insets.top + 44}
      >
        {isLoading ? (
          /* NA-UX-11：评论是分页长列表，首屏用结构骨架代替居中转圈 */
          <ListSkeleton
            rows={5}
            colors={colors}
            accessibilityLabel="正在加载评论"
            testID="state.noteComments.state.loading"
          />
        ) : loadError && comments.length === 0 ? (
          <View style={styles.center} testID="state.noteComments.state.error">
            <Icon name="error-outline" size={32} color={colors.error || '#D32F2F'} />
            <Text
              style={[styles.errorText, {color: colors.error || '#D32F2F'}]}
              maxFontSizeMultiplier={1.5}
              testID="state.noteComments.error.message"
            >
              {loadError}
            </Text>
            <TouchableOpacity
              onPress={() => load(1, 'initial')}
              accessibilityRole="button"
              accessibilityLabel="重试加载评论"
              style={[styles.retryButton, {borderColor: colors.primary || '#2563EB'}]}
              testID="action.noteComments.retry"
            >
              <Text
                style={[styles.retryText, {color: colors.primary || '#2563EB'}]}
                maxFontSizeMultiplier={1.4}
              >
                重试
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <FlatList
            style={styles.flex}
            contentContainerStyle={
              comments.length === 0 ? styles.emptyContent : styles.listContent
            }
            data={comments}
            keyExtractor={item => String(item.id)}
            renderItem={renderComment}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={handleRefresh}
                colors={[colors.primary || '#2563EB']}
                tintColor={colors.primary || '#2563EB'}
              />
            }
            ListHeaderComponent={
              loadError ? (
                <View
                  style={[styles.refreshError, {borderColor: colors.error || '#D32F2F'}]}
                  testID="state.noteComments.refreshError"
                >
                  <Text
                    style={[styles.refreshErrorText, {color: colors.error || '#D32F2F'}]}
                    maxFontSizeMultiplier={1.4}
                  >
                    {loadError}
                  </Text>
                  <TouchableOpacity
                    onPress={handleRefresh}
                    accessibilityRole="button"
                    accessibilityLabel="重新加载评论"
                    testID="action.noteComments.refreshRetry"
                  >
                    <Text
                      style={[styles.refreshRetryText, {color: colors.primary || '#2563EB'}]}
                      maxFontSizeMultiplier={1.4}
                    >
                      重试
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null
            }
            ListEmptyComponent={
              <View style={styles.emptyBox} testID="state.noteComments.state.empty">
                <Icon name="forum" size={36} color={colors.textSecondary} />
                <Text
                  style={[styles.emptyText, {color: colors.textSecondary}]}
                  maxFontSizeMultiplier={1.5}
                >
                  还没有评论，来说点什么吧
                </Text>
              </View>
            }
            ListFooterComponent={
              <View>
                {loadMoreError ? (
                  <Text
                    style={[styles.footerError, {color: colors.error || '#D32F2F'}]}
                    maxFontSizeMultiplier={1.4}
                    testID="state.noteComments.loadMoreError"
                  >
                    {loadMoreError}
                  </Text>
                ) : null}
                {page < totalPages ? (
                  <TouchableOpacity
                    onPress={handleLoadMore}
                    disabled={isLoadingMore}
                    accessibilityRole="button"
                    accessibilityLabel="加载更多评论"
                    accessibilityState={{disabled: isLoadingMore, busy: isLoadingMore}}
                    style={[styles.loadMoreButton, {borderColor: colors.border}]}
                    testID="action.noteComments.loadMore"
                  >
                    {isLoadingMore ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Text
                        style={[styles.loadMoreText, {color: colors.primary || '#2563EB'}]}
                        maxFontSizeMultiplier={1.4}
                      >
                        加载更多
                      </Text>
                    )}
                  </TouchableOpacity>
                ) : null}
                {actionError ? (
                  <Text
                    style={[styles.footerError, {color: colors.error || '#D32F2F'}]}
                    maxFontSizeMultiplier={1.4}
                    testID="state.noteComments.actionError"
                  >
                    {actionError}
                  </Text>
                ) : null}
              </View>
            }
            testID="list.noteComments"
          />
        )}

        <View
          style={[
            styles.composer,
            {borderTopColor: colors.border, backgroundColor: colors.card},
          ]}
        >
          {replyTarget ? (
            <View style={styles.replyBanner} testID="state.noteComments.replyTarget">
              <Text
                style={[styles.replyBannerText, {color: colors.textSecondary}]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.4}
              >
                正在回复 @{replyTarget.username}
              </Text>
              <TouchableOpacity
                onPress={cancelReply}
                accessibilityRole="button"
                accessibilityLabel="取消回复"
                testID="action.noteComments.cancelReply"
              >
                <Icon name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.composerRow}>
            <TextInput
              style={[
                styles.input,
                {
                  color: colors.text,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                },
              ]}
              value={content}
              onChangeText={text => {
                setContent(text);
                if (formError) {
                  setFormError('');
                }
              }}
              placeholder={replyTarget ? '写下回复…' : '写下评论…'}
              placeholderTextColor={colors.textDisabled || colors.textSecondary}
              multiline
              maxLength={MAX_CONTENT_LENGTH}
              maxFontSizeMultiplier={1.6}
              testID="input.noteComments.content"
            />
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityLabel={replyTarget ? '发送回复' : '发表评论'}
              accessibilityState={{
                disabled: isSubmitting,
                busy: isSubmitting,
              }}
              style={[
                styles.submitButton,
                {
                  backgroundColor:
                    isSubmitting || !content.trim()
                      ? colors.border
                      : colors.primary || '#2563EB',
                },
              ]}
              testID="action.noteComments.submit"
            >
              {isSubmitting ? (
                <ActivityIndicator
                  size="small"
                  color={colors.onPrimary || '#FFFFFF'}
                />
              ) : (
                <Icon
                  name="send"
                  size={20}
                  color={colors.onPrimary || '#FFFFFF'}
                />
              )}
            </TouchableOpacity>
          </View>
          {formError ? (
            <Text
              style={[styles.formError, {color: colors.error || '#D32F2F'}]}
              accessibilityRole="alert"
              maxFontSizeMultiplier={1.4}
              testID="state.noteComments.formError"
            >
              {formError}
            </Text>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {flex: 1},
  flex: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  headerTitle: {flex: 1, fontSize: 17, fontWeight: '600'},
  countText: {fontSize: 13},
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
  centerText: {fontSize: 14},
  errorText: {fontSize: 14, textAlign: 'center'},
  retryButton: {
    marginTop: 4,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  retryText: {fontSize: 14, fontWeight: '600'},
  listContent: {padding: 12, paddingBottom: 4},
  emptyContent: {flexGrow: 1},
  emptyBox: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10},
  emptyText: {fontSize: 14},
  commentCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  replyCard: {marginLeft: 22},
  commentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  username: {flex: 1, fontSize: 14, fontWeight: '600'},
  time: {fontSize: 12},
  replyHint: {fontSize: 12, marginTop: 4},
  commentContent: {fontSize: 15, lineHeight: 22, marginTop: 6},
  commentActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 18,
    marginTop: 8,
  },
  actionButton: {flexDirection: 'row', alignItems: 'center', gap: 4},
  actionText: {fontSize: 13},
  footerError: {fontSize: 13, textAlign: 'center', marginVertical: 8},
  refreshError: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
    gap: 8,
  },
  refreshErrorText: {flex: 1, fontSize: 13},
  refreshRetryText: {fontSize: 14, fontWeight: '600'},
  loadMoreButton: {
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginVertical: 8,
  },
  loadMoreText: {fontSize: 14},
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  replyBannerText: {flex: 1, fontSize: 13},
  composerRow: {flexDirection: 'row', alignItems: 'flex-end', gap: 8},
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 15,
  },
  submitButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formError: {fontSize: 13, marginTop: 6},
});

export default withHorizontalSafeArea(NoteCommentsScreen);
