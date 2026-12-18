/**
 * 社区状态管理Slice
 */

import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import communityApi from '../../services/api/communityApi';

const resolveCommunityErrorMessage = (error, fallbackMessage) => {
  const responseData = error?.response?.data;
  const responseStatus = error?.response?.status;
  const devErrorSignals = ['Traceback (most recent call last)', 'ImportError at ', 'Exception Type:', '<!DOCTYPE html', '<html'];

  const shouldMaskDevErrorPayload = (value) => {
    if (typeof value !== 'string') {
      return false;
    }

    const normalized = value.trim();
    if (!normalized) {
      return false;
    }

    return devErrorSignals.some(signal => normalized.includes(signal));
  };

  if (typeof responseData === 'string' && responseData.trim()) {
    if (shouldMaskDevErrorPayload(responseData)) {
      return responseStatus >= 500
        ? '社区服务暂时不可用，请稍后刷新重试'
        : fallbackMessage;
    }
    return responseData.trim();
  }

  if (responseData && typeof responseData === 'object') {
    const nestedMessage = responseData.message
      || responseData.detail
      || responseData.error
      || responseData.non_field_errors?.[0]
      || responseData.title?.[0]
      || responseData.content?.[0];

    if (typeof nestedMessage === 'string' && nestedMessage.trim()) {
      if (shouldMaskDevErrorPayload(nestedMessage)) {
        return responseStatus >= 500
          ? '社区服务暂时不可用，请稍后刷新重试'
          : fallbackMessage;
      }
      return nestedMessage.trim();
    }
  }

  if (responseStatus === 401) {
    return '登录状态已失效，请重新登录后再试';
  }

  if (responseStatus === 403) {
    return '当前账号暂无发帖权限，或本次发布内容被服务器拒绝，请检查后重试';
  }

  if (responseStatus === 400) {
    return '提交内容未通过校验，请检查标题、正文、分类、标签或附件后重试';
  }

  if (responseStatus === 404) {
    return '社区内容暂未找到，请稍后刷新重试';
  }

  if (responseStatus === 429) {
    return '社区请求过于频繁，请稍后再试';
  }

  if (responseStatus >= 500) {
    return '社区服务暂时不可用，请稍后刷新重试';
  }

  if (typeof error?.message === 'string' && error.message.trim() && error.message !== 'Rejected') {
    return error.message.trim();
  }

  return fallbackMessage;
};

// 异步Action: 获取社区帖子列表
export const fetchPosts = createAsyncThunk(
  'community/fetchPosts',
  async (params, { rejectWithValue }) => {
    try {
      const {
        page = 1,
        pageSize = 10,
        suppressGlobalErrorUI = false,
        tag,
        category,
        author,
        featured,
        ordering,
      } = params || {};

      // 调用实际的API
      const response = await communityApi.getPosts(
        {
          page,
          page_size: pageSize,
          tag,
          category,
          user: author,
          is_featured: featured,
          ordering,
        },
        {
          suppressGlobalErrorUI,
        }
      );

      if (!response.success) {
        return rejectWithValue(response.message || '获取社区帖子失败');
      }

      // 统一将后端字段映射为前端UI使用的字段
      const results = response.data?.results || response.data?.data?.results || response.data?.results || [];
      const count = response.data?.count ?? response.data?.data?.count ?? 0;

      const uiPosts = results.map(item => ({
        id: item.id,
        title: item.title,
        preview: item.excerpt,
        // 后端 user 为对象，包含 username 和 avatar
        author: item.user?.nickname || item.user?.username || '用户',
        authorAvatar: item.user?.avatar || '',
        likes: item.like_count ?? item.likes ?? 0,
        comments: item.comment_count ?? item.comments ?? 0,
        downloads: item.downloads ?? 0,
        timestamp: item.published_at || item.created_at,
        tags: item.tag_names || (Array.isArray(item.tags) ? item.tags.map(t => t.name || t) : []),
      }));

      return {
        posts: uiPosts,
        pagination: {
          page,
          totalPages: Math.ceil(count / pageSize),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取社区帖子失败'));
    }
  }
);

// 异步Action: 获取帖子详情
export const fetchPostDetail = createAsyncThunk(
  'community/fetchPostDetail',
  async (postId, { rejectWithValue }) => {
    try {
      // 调用实际的API
      const response = await communityApi.getPostDetail(postId);

      if (!response.success) {
        return rejectWithValue(response.message || '获取帖子详情失败');
      }

      // 将帖子详情映射到UI结构
      const item = response.data ?? response;
      const detail = {
        id: item.id,
        title: item.title,
        content: item.content,
        author: item.user?.nickname || item.user?.username || '用户',
        authorAvatar: item.user?.avatar || '',
        authorId: item.user?.id,
        likes: item.like_count ?? item.likes ?? 0,
        comments: item.comment_count ?? item.comments ?? 0,
        downloads: item.downloads ?? 0,
        timestamp: item.published_at || item.created_at,
        tags: Array.isArray(item.tags) ? item.tags.map(t => t.name || t) : (item.tag_names || []),
        attachments: item.attachments || [],
        followed: item.is_followed ?? false,
      };
      return detail;
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取帖子详情失败'));
    }
  }
);

// 异步Action: 获取帖子评论
export const fetchComments = createAsyncThunk(
  'community/fetchComments',
  async ({ postId, page = 1 }, { rejectWithValue }) => {
    try {
      const pageSize = 10;
      // 调用实际的API
      const response = await communityApi.getPostComments(postId, {
        page: page,
        page_size: pageSize,
        parent: null, // 获取顶级评论
      });

      if (!response.success) {
        return rejectWithValue(response.message || '获取评论失败');
      }

      const mapReply = (reply) => ({
        id: reply.id,
        authorId: reply.user?.id,
        author: reply.user?.nickname || reply.user?.username || '用户',
        authorAvatar: reply.user?.avatar || '',
        content: reply.content,
        likes: reply.like_count ?? 0,
        timestamp: reply.created_at,
        isLiked: reply.is_liked ?? false,
      });

      // 映射评论到UI结构
      const results = response.data?.results || response.data?.data?.results || response.data?.results || [];
      const count = response.data?.count ?? response.data?.data?.count ?? 0;

      const uiComments = await Promise.all(results.map(async (c) => {
        let replies = Array.isArray(c.replies) ? c.replies.map(mapReply) : [];

        const expectedReplyCount = Number(c.reply_count ?? 0);

        if (expectedReplyCount > 0 && replies.length < expectedReplyCount) {
          try {
            const replyResponse = await communityApi.getCommentReplies(c.id, {
              page: 1,
              // 拉满当前已知回复数，避免前台把固定 5 条误判成完整列表
              page_size: Math.max(5, Math.min(expectedReplyCount || 5, 50)),
            });
            const replyResults = replyResponse.data?.results || replyResponse.data?.data?.results || [];
            replies = replyResults.map(mapReply);
          } catch (_) {
            replies = [];
          }
        }

        return {
          id: c.id,
          authorId: c.user?.id,
          author: c.user?.nickname || c.user?.username || '用户',
          authorAvatar: c.user?.avatar || '',
          content: c.content,
          likes: c.like_count ?? 0,
          timestamp: c.created_at,
          isLiked: c.is_liked ?? false,
          replyCount: c.reply_count ?? replies.length ?? 0,
          replies,
        };
      }));

      return {
        page,
        comments: uiComments,
        pagination: {
          page: page,
          totalPages: Math.max(1, Math.ceil(count / pageSize)),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取评论失败'));
    }
  }
);

// 异步Action: 点赞帖子
export const likePost = createAsyncThunk(
  'community/likePost',
  async ({ postId, liked }, { rejectWithValue, getState }) => {
    try {
      // 这里的 liked 参数是用户期望的新状态
      // 我们在 pending 中已经乐观更新了状态
      const response = await communityApi.togglePostLike(postId);

      if (!response.success) {
        return rejectWithValue(response.message || '点赞操作失败');
      }

      return {
        postId,
        // 后端 PostViewSet.like 返回字段为 is_liked
        liked: (response.data?.is_liked ?? response.data?.is_active ?? false),
      };
    } catch (error) {
      return rejectWithValue(error.message || '点赞操作失败');
    }
  }
);

// 异步Action: 发布评论
export const postComment = createAsyncThunk(
  'community/postComment',
  async ({ postId, content, parentId = null }, { rejectWithValue }) => {
    try {
      // 调用实际的API
      const response = await communityApi.addComment(postId, {
        content: content,
        parent_id: parentId,
      });

      if (!response.success) {
        return rejectWithValue(response.message || '发布评论失败');
      }

      return response.data;
    } catch (error) {
      return rejectWithValue(error.message || '发布评论失败');
    }
  }
);

// 异步Action: 创建帖子
export const createPost = createAsyncThunk(
  'community/createPost',
  async (postData, { rejectWithValue }) => {
    try {
      // 处理FormData
      let formData = null;
      const hasCoverFile = Boolean(
        postData.cover_image
        && typeof postData.cover_image === 'object'
        && postData.cover_image.uri,
      );
      const attachmentFiles = Array.isArray(postData.attachments)
        ? postData.attachments.filter(attachment => attachment && attachment.uri)
        : [];

      if (hasCoverFile || attachmentFiles.length > 0) {
        formData = new FormData();

        // 添加基本字段
        formData.append('title', postData.title);
        formData.append('content', postData.content);
        formData.append('excerpt', postData.excerpt || '');

        if (postData.category_id) {
          formData.append('category_id', String(postData.category_id));
        }

        // 添加标签（后端按 id 或名称解析为 Tag 引用）
        if (postData.tags && postData.tags.length > 0) {
          postData.tags.forEach(tag => {
            const tagValue = typeof tag === 'string' ? tag : (tag.name || tag.id);
            if (tagValue) {
              formData.append('tags', tagValue);
            }
          });
        }

        // 添加其他字段
        formData.append('is_public', postData.is_public ? 'true' : 'false');
        formData.append('allow_comments', postData.allow_comments ? 'true' : 'false');

        // 添加封面图片（图片选择器返回 uri/fileName/type 资源对象）
        if (hasCoverFile) {
          const cover = postData.cover_image;
          formData.append('cover_image', {
            uri: cover.uri,
            name: cover.name || cover.fileName || `cover_${Date.now()}.jpg`,
            type: cover.type || 'image/jpeg',
          });
        }

        // 添加附件（AUD-E-002）：后端读取 attachment_count + attachments_meta + file_<i>，
        // 旧的 `attachment_<i>` 字段名会被静默丢弃。
        if (attachmentFiles.length > 0) {
          formData.append('attachment_count', String(attachmentFiles.length));
          formData.append(
            'attachments_meta',
            JSON.stringify(attachmentFiles.map((attachment, index) => ({
              index,
              name: attachment.name || `attachment_${index}`,
              type: attachment.type || 'application/octet-stream',
              size: attachment.size,
            }))),
          );
          attachmentFiles.forEach((attachment, index) => {
            formData.append(`file_${index}`, {
              uri: attachment.uri,
              name: attachment.name || `attachment_${index}`,
              type: attachment.type || 'application/octet-stream',
            });
          });
        }
      }

      // 调用实际的API
      const response = await communityApi.createPost(formData || postData);

      if (!response.success) {
        return rejectWithValue(response.message || '创建帖子失败，请重试');
      }

      return response.data;
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '创建帖子失败，请重试'));
    }
  }
);

// 异步Action: 切换关注作者
export const toggleUserFollow = createAsyncThunk(
  'community/toggleUserFollow',
  async (userId, { rejectWithValue }) => {
    try {
      const response = await communityApi.toggleFollow(userId);
      if (!response.success) {
        return rejectWithValue(response.message || '关注操作失败');
      }
      return {
        userId,
        followed: (response.data?.is_active ?? response.data?.is_followed ?? false),
      };
    } catch (error) {
      return rejectWithValue(error.message || '关注操作失败');
    }
  }
);

// 异步Action: 点赞/取消点赞评论
export const toggleCommentLike = createAsyncThunk(
  'community/toggleCommentLike',
  async (commentId, { rejectWithValue }) => {
    try {
      const response = await communityApi.toggleCommentLike(commentId);
      if (!response.success) {
        return rejectWithValue(response.message || '点赞评论失败');
      }
      return {
        commentId,
        liked: (response.data?.is_liked ?? response.data?.is_active ?? false),
        likeCount: response.data?.like_count,
      };
    } catch (error) {
      return rejectWithValue(error.message || '点赞评论失败');
    }
  }
);

// 异步Action: 获取关注者列表（followers）
export const fetchFollowers = createAsyncThunk(
  'community/fetchFollowers',
  async ({ userId, page = 1, pageSize = 20 }, { rejectWithValue }) => {
    try {
      const response = await communityApi.getUserFollowers(userId, {
        page,
        page_size: pageSize,
      }, {
        suppressGlobalErrorUI: true,
      });

      if (!response.success) {
        return rejectWithValue(response.message || '获取关注者失败');
      }

      const data = response.data || {};
      const results = data.results || data.data?.results || data || [];
      const count = data.count ?? data.data?.count ?? (Array.isArray(results) ? results.length : 0);

      const followers = (Array.isArray(results) ? results : []).map(item => ({
        id: item.id,
        userId: item.user?.id,
        nickname: item.user?.nickname || item.user?.username || '用户',
        avatar: item.user?.avatar || '',
        followedAt: item.created_at,
      }));

      return {
        followers,
        pagination: {
          page,
          totalPages: Math.ceil(count / pageSize),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取关注者失败'));
    }
  }
);

// 异步Action: 获取关注的人（following）
export const fetchFollowing = createAsyncThunk(
  'community/fetchFollowing',
  async ({ userId, page = 1, pageSize = 20 }, { rejectWithValue }) => {
    try {
      const response = await communityApi.getUserFollowing(userId, {
        page,
        page_size: pageSize,
      }, {
        suppressGlobalErrorUI: true,
      });

      if (!response.success) {
        return rejectWithValue(response.message || '获取关注列表失败');
      }

      const data = response.data || {};
      const results = data.results || data.data?.results || data || [];
      const count = data.count ?? data.data?.count ?? (Array.isArray(results) ? results.length : 0);

      // 由于后端Follow序列化未包含目标对象详情，这里仅展示目标ID
      const following = (Array.isArray(results) ? results : []).map(item => ({
        id: item.id,
        targetId: item.object_id,
        contentType: item.content_type,
        followedAt: item.created_at,
      }));

      return {
        following,
        pagination: {
          page,
          totalPages: Math.ceil(count / pageSize),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取关注列表失败'));
    }
  }
);

// 异步Action: 获取通知列表
export const fetchNotifications = createAsyncThunk(
  'community/fetchNotifications',
  async ({ page = 1, pageSize = 20 } = {}, { rejectWithValue }) => {
    try {
      const response = await communityApi.getUserNotifications({
        page,
        page_size: pageSize,
      });

      if (!response.success) {
        return rejectWithValue(response.message || '获取通知失败');
      }

      const data = response.data || {};
      const results = data.results || data.data?.results || data || [];
      const count = data.count ?? data.data?.count ?? (Array.isArray(results) ? results.length : 0);

      const notifications = (Array.isArray(results) ? results : []).map(n => ({
        id: n.id,
        title: n.title || n.type || '通知',
        message: n.message || n.content || '',
        is_read: n.is_read ?? false,
        created_at: n.created_at,
      }));

      return {
        notifications,
        pagination: {
          page,
          totalPages: Math.ceil(count / pageSize),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取通知失败'));
    }
  }
);

// 异步Action: 标记通知为已读
export const markNotificationRead = createAsyncThunk(
  'community/markNotificationRead',
  async (id, { rejectWithValue }) => {
    try {
      const response = await communityApi.markNotificationAsRead(id);
      if (!response.success) {
        return rejectWithValue(response.message || '标记通知失败');
      }
      return { id };
    } catch (error) {
      return rejectWithValue(error.message || '标记通知失败');
    }
  }
);

// 异步Action: 标记所有通知为已读
export const markAllNotificationsRead = createAsyncThunk(
  'community/markAllNotificationsRead',
  async (_, { rejectWithValue }) => {
    try {
      const response = await communityApi.markAllNotificationsAsRead();
      if (!response.success) {
        return rejectWithValue(response.message || '标记所有通知失败');
      }
      return true;
    } catch (error) {
      return rejectWithValue(error.message || '标记所有通知失败');
    }
  }
);

// 异步Action: 获取活动流
export const fetchActivity = createAsyncThunk(
  'community/fetchActivity',
  async ({ page = 1, pageSize = 20 } = {}, { rejectWithValue }) => {
    try {
      const response = await communityApi.getActivityStream({
        page,
        page_size: pageSize,
      });

      if (!response.success) {
        return rejectWithValue(response.message || '获取活动流失败');
      }

      const data = response.data || {};
      const results = data.results || data.data?.results || data || [];
      const count = data.count ?? data.data?.count ?? (Array.isArray(results) ? results.length : 0);

      const activity = (Array.isArray(results) ? results : []).map(a => ({
        id: a.id || a._id,
        type: a.type || a.event || 'activity',
        title: a.title || a.summary || '活动',
        message: a.message || a.detail || a.content || '',
        created_at: a.created_at || a.timestamp,
      })).filter(item => item.id);

      return {
        activity,
        pagination: {
          page,
          totalPages: Math.ceil(count / pageSize),
          totalItems: count,
        },
      };
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取活动流失败'));
    }
  }
);

// 异步Action: 获取社区分类与标签（AUD-E-003，不能复用笔记域数据源）
const normalizeCommunityCollection = (payload) => {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (Array.isArray(payload?.results)) {
    return payload.results;
  }
  if (Array.isArray(payload?.data?.results)) {
    return payload.data.results;
  }
  if (Array.isArray(payload?.data)) {
    return payload.data;
  }
  return [];
};

export const fetchCommunityCategories = createAsyncThunk(
  'community/fetchCommunityCategories',
  async (_, { rejectWithValue }) => {
    try {
      const response = await communityApi.getCategories();
      return normalizeCommunityCollection(response.data);
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取社区分类失败'));
    }
  }
);

export const fetchCommunityTags = createAsyncThunk(
  'community/fetchCommunityTags',
  async (_, { rejectWithValue }) => {
    try {
      const response = await communityApi.getTags();
      return normalizeCommunityCollection(response.data);
    } catch (error) {
      return rejectWithValue(resolveCommunityErrorMessage(error, '获取社区标签失败'));
    }
  }
);

// 初始状态
const initialState = {
  posts: [],
  categories: [],
  tags: [],
  currentPost: null,
  comments: [],
  isLoading: false,
  error: null,
  pagination: {
    page: 1,
    totalPages: 1,
    totalItems: 0,
  },
  commentsPagination: {
    page: 1,
    totalPages: 1,
    totalItems: 0,
  },
  likedPosts: {},
  bookmarkedPosts: {},
  likedComments: {},
  followedUsers: {},
  followers: [],
  followersPagination: { page: 1, totalPages: 1, totalItems: 0 },
  followersStatus: 'idle',
  followersError: null,
  following: [],
  followingPagination: { page: 1, totalPages: 1, totalItems: 0 },
  followingStatus: 'idle',
  followingError: null,
  notifications: [],
  notificationsPagination: { page: 1, totalPages: 1, totalItems: 0 },
  notificationsStatus: 'idle',
  notificationsError: null,
  activity: [],
  activityPagination: { page: 1, totalPages: 1, totalItems: 0 },
  activityStatus: 'idle',
  activityError: null,
};

// 创建Slice
const communitySlice = createSlice({
  name: 'community',
  initialState,
  reducers: {
    // 清除当前帖子
    clearCurrentPost: (state) => {
      state.currentPost = null;
      state.comments = [];
    },
    // 清除错误
    clearError: (state) => {
      state.error = null;
    },
    // 设置书签
    toggleBookmark: (state, action) => {
      const postId = action.payload;
      state.bookmarkedPosts[postId] = !state.bookmarkedPosts[postId];
    },
  },
  extraReducers: (builder) => {
    builder
      // 获取帖子列表
      .addCase(fetchPosts.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchPosts.fulfilled, (state, action) => {
        state.isLoading = false;
        state.posts = action.payload.posts;
        state.pagination = action.payload.pagination;
      })
      .addCase(fetchPosts.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload;
      })

      // 获取帖子详情
      .addCase(fetchPostDetail.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchPostDetail.fulfilled, (state, action) => {
        state.isLoading = false;
        state.currentPost = action.payload;
      })
      .addCase(fetchPostDetail.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload;
      })

      // 获取评论
      .addCase(fetchComments.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchComments.fulfilled, (state, action) => {
        state.isLoading = false;
        state.comments = action.payload.page > 1
          ? [...state.comments, ...action.payload.comments]
          : action.payload.comments;
        state.commentsPagination = action.payload.pagination;
        const nextLikedComments = action.payload.comments.reduce((acc, comment) => {
          acc[comment.id] = Boolean(comment.isLiked);
          if (Array.isArray(comment.replies)) {
            comment.replies.forEach(reply => {
              acc[reply.id] = Boolean(reply.isLiked);
            });
          }
          return acc;
        }, {});
        state.likedComments = action.payload.page > 1
          ? { ...state.likedComments, ...nextLikedComments }
          : nextLikedComments;
      })
      .addCase(fetchComments.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload;
      })

      // 点赞帖子 - 乐观更新
      .addCase(likePost.pending, (state, action) => {
        const { postId, liked } = action.meta.arg;

        // 保存旧状态以便回滚（如果需要的话，但这里我们直接使用 liked 参数，因为它是取反后的）
        // 实际上我们可以直接在状态中标记，但在 Redux Toolkit 中通常在 fulfilled 或 pending 中处理

        state.likedPosts[postId] = liked;

        // 乐观更新帖子点赞数
        if (state.currentPost && state.currentPost.id === postId) {
          state.currentPost.likes = liked
            ? state.currentPost.likes + 1
            : Math.max(0, state.currentPost.likes - 1);
        }

        const postIndex = state.posts.findIndex(post => post.id === postId);
        if (postIndex !== -1) {
          state.posts[postIndex].likes = liked
            ? state.posts[postIndex].likes + 1
            : Math.max(0, state.posts[postIndex].likes - 1);
        }
      })
      .addCase(likePost.fulfilled, (state, action) => {
        const { postId, liked } = action.payload;
        // 确保最终状态与服务器同步
        state.likedPosts[postId] = liked;

        // 更新点赞数（此处可能需要根据服务器返回的真实数值进行校准，
        // 但为了简单，我们假设乐观更新是正确的，或者服务器返回了最新数值）
      })
      .addCase(likePost.rejected, (state, action) => {
        const { postId, liked } = action.meta.arg;

        // 发生错误，回滚点赞状态
        state.likedPosts[postId] = !liked;

        // 回滚点赞数
        if (state.currentPost && state.currentPost.id === postId) {
          state.currentPost.likes = !liked
            ? state.currentPost.likes + 1
            : Math.max(0, state.currentPost.likes - 1);
        }

        const postIndex = state.posts.findIndex(post => post.id === postId);
        if (postIndex !== -1) {
          state.posts[postIndex].likes = !liked
            ? state.posts[postIndex].likes + 1
            : Math.max(0, state.posts[postIndex].likes - 1);
        }

        state.error = action.payload;
      })

      // 发布评论
      .addCase(postComment.fulfilled, (state, action) => {
        const createdComment = action.payload;
        const parentId = createdComment.parent || createdComment.parent_id || null;

        if (!parentId) {
          state.comments.unshift(createdComment);
        }

        // 更新评论数
        if (state.currentPost) {
          state.currentPost.comments += 1;
        }

        // 更新帖子列表中的评论数
        const postIndex = state.posts.findIndex(post => post.id === createdComment.postId);
        if (postIndex !== -1) {
          state.posts[postIndex].comments += 1;
        }
      })

      // 创建帖子
      .addCase(createPost.pending, (state) => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(createPost.fulfilled, (state, action) => {
        state.isLoading = false;
        state.posts.unshift(action.payload);
      })
      .addCase(createPost.rejected, (state, action) => {
        state.isLoading = false;
        state.error = action.payload;
      })

      // 关注作者
      .addCase(toggleUserFollow.fulfilled, (state, action) => {
        const { userId, followed } = action.payload;
        state.followedUsers[userId] = followed;
        if (state.currentPost && state.currentPost.authorId === userId) {
          state.currentPost.followed = followed;
        }
      })

      // 点赞评论
      .addCase(toggleCommentLike.fulfilled, (state, action) => {
        const { commentId, liked, likeCount } = action.payload;
        state.likedComments[commentId] = liked;
        const idx = state.comments.findIndex(c => c.id === commentId);
        if (idx !== -1) {
          if (typeof likeCount === 'number') {
            state.comments[idx].likes = likeCount;
          } else {
            state.comments[idx].likes = liked
              ? (state.comments[idx].likes || 0) + 1
              : Math.max(0, (state.comments[idx].likes || 0) - 1);
          }
          return;
        }

        state.comments.forEach(comment => {
          const replyIndex = comment.replies?.findIndex(reply => reply.id === commentId) ?? -1;
          if (replyIndex !== -1) {
            if (typeof likeCount === 'number') {
              comment.replies[replyIndex].likes = likeCount;
            } else {
              comment.replies[replyIndex].likes = liked
                ? (comment.replies[replyIndex].likes || 0) + 1
                : Math.max(0, (comment.replies[replyIndex].likes || 0) - 1);
            }
          }
        });
      })

      // 获取关注者
      .addCase(fetchFollowers.pending, (state) => {
        state.followersStatus = 'loading';
        state.followersError = null;
      })
      .addCase(fetchFollowers.fulfilled, (state, action) => {
        state.followersStatus = 'succeeded';
        state.followers = action.payload.followers;
        state.followersPagination = action.payload.pagination;
      })
      .addCase(fetchFollowers.rejected, (state, action) => {
        state.followersStatus = 'failed';
        state.followersError = action.payload;
      })

      // 获取关注列表
      .addCase(fetchFollowing.pending, (state) => {
        state.followingStatus = 'loading';
        state.followingError = null;
      })
      .addCase(fetchFollowing.fulfilled, (state, action) => {
        state.followingStatus = 'succeeded';
        state.following = action.payload.following;
        state.followingPagination = action.payload.pagination;
      })
      .addCase(fetchFollowing.rejected, (state, action) => {
        state.followingStatus = 'failed';
        state.followingError = action.payload;
      })

      // 获取通知
      .addCase(fetchNotifications.pending, (state) => {
        state.notificationsStatus = 'loading';
        state.notificationsError = null;
      })
      .addCase(fetchNotifications.fulfilled, (state, action) => {
        state.notificationsStatus = 'succeeded';
        state.notifications = action.payload.notifications;
        state.notificationsPagination = action.payload.pagination;
      })
      .addCase(fetchNotifications.rejected, (state, action) => {
        state.notificationsStatus = 'failed';
        state.notificationsError = action.payload;
      })

      // 标记通知已读
      .addCase(markNotificationRead.fulfilled, (state, action) => {
        const id = action.payload.id;
        const idx = state.notifications.findIndex(n => n.id === id);
        if (idx !== -1) {
          state.notifications[idx].is_read = true;
        }
      })
      .addCase(markAllNotificationsRead.fulfilled, (state) => {
        state.notifications = state.notifications.map(n => ({ ...n, is_read: true }));
      })

      // 获取活动流
      .addCase(fetchActivity.pending, (state) => {
        state.activityStatus = 'loading';
        state.activityError = null;
      })
      .addCase(fetchActivity.fulfilled, (state, action) => {
        state.activityStatus = 'succeeded';
        state.activity = action.payload.activity;
        state.activityPagination = action.payload.pagination;
      })
      .addCase(fetchActivity.rejected, (state, action) => {
        state.activityStatus = 'failed';
        state.activityError = action.payload;
      })

      // 社区分类/标签
      .addCase(fetchCommunityCategories.fulfilled, (state, action) => {
        state.categories = action.payload;
      })
      .addCase(fetchCommunityTags.fulfilled, (state, action) => {
        state.tags = action.payload;
      });
  },
});

// 导出Actions
export const { clearCurrentPost, clearError, toggleBookmark } = communitySlice.actions;

// 导出Selectors
export const selectPosts = (state) => state.community.posts;
export const selectCurrentPost = (state) => state.community.currentPost;
export const selectComments = (state) => state.community.comments;
export const selectIsLoading = (state) => state.community.isLoading;
export const selectError = (state) => state.community.error;
export const selectPagination = (state) => state.community.pagination;
export const selectCommentsPagination = (state) => state.community.commentsPagination;
export const selectLikedPosts = (state) => state.community.likedPosts;
export const selectBookmarkedPosts = (state) => state.community.bookmarkedPosts;
export const selectLikedComments = (state) => state.community.likedComments;
export const selectFollowedUsers = (state) => state.community.followedUsers;
export const selectFollowers = (state) => state.community.followers;
export const selectFollowersPagination = (state) => state.community.followersPagination;
export const selectFollowersStatus = (state) => state.community.followersStatus;
export const selectFollowersError = (state) => state.community.followersError;
export const selectFollowing = (state) => state.community.following;
export const selectFollowingPagination = (state) => state.community.followingPagination;
export const selectFollowingStatus = (state) => state.community.followingStatus;
export const selectFollowingError = (state) => state.community.followingError;
export const selectNotifications = (state) => state.community.notifications;
export const selectNotificationsPagination = (state) => state.community.notificationsPagination;
export const selectNotificationsStatus = (state) => state.community.notificationsStatus;
export const selectNotificationsError = (state) => state.community.notificationsError;
export const selectActivity = (state) => state.community.activity;
export const selectActivityPagination = (state) => state.community.activityPagination;
export const selectActivityStatus = (state) => state.community.activityStatus;
export const selectActivityError = (state) => state.community.activityError;
export const selectCommunityCategories = (state) => state.community.categories;
export const selectCommunityTags = (state) => state.community.tags;

// 导出Reducer
export default communitySlice.reducer;
