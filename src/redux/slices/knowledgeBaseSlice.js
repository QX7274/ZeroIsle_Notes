/**
 * 知识库状态管理 Slice
 */
import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import knowledgeBaseApi from '../../services/api/knowledgeBaseApi';

// 异步 Thunks

export const fetchKnowledgeBases = createAsyncThunk(
  'knowledgeBase/fetchKnowledgeBases',
  async (params, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.getKnowledgeBases(params);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const createKnowledgeBase = createAsyncThunk(
  'knowledgeBase/createKnowledgeBase',
  async (kbData, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.createKnowledgeBase(kbData);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const fetchKnowledgeBaseDetails = createAsyncThunk(
  'knowledgeBase/fetchKnowledgeBaseDetails',
  async (id, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.getKnowledgeBaseDetails(id);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const askKnowledgeBase = createAsyncThunk(
  'knowledgeBase/askKnowledgeBase',
  async ({ id, queryData }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.askKnowledgeBase(id, queryData);
    if (!response.success) {return rejectWithValue(response);}
    return { response: response.data, userQuery: queryData.query };
  }
);

export const fetchKnowledgeBaseNodes = createAsyncThunk(
  'knowledgeBase/fetchKnowledgeBaseNodes',
  async (id, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.getKnowledgeBaseNodes(id);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const fetchKnowledgeBaseAnalysis = createAsyncThunk(
  'knowledgeBase/fetchKnowledgeBaseAnalysis',
  async (id, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.getKnowledgeBaseAnalysis(id);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const updateKnowledgeBase = createAsyncThunk(
  'knowledgeBase/updateKnowledgeBase',
  async ({ id, kbData }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.updateKnowledgeBase(id, kbData);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const deleteKnowledgeBase = createAsyncThunk(
  'knowledgeBase/deleteKnowledgeBase',
  async (id, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.deleteKnowledgeBase(id);
    if (!response.success) {return rejectWithValue(response);}
    return id; // Return the id on success for removal from state
  }
);

export const fetchKnowledgeBaseMembers = createAsyncThunk(
  'knowledgeBase/fetchKnowledgeBaseMembers',
  async (id, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.getKnowledgeBaseMembers(id);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const addKnowledgeBaseMember = createAsyncThunk(
  'knowledgeBase/addKnowledgeBaseMember',
  async ({ kbId, memberData }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.addKnowledgeBaseMember(kbId, memberData);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const updateKnowledgeBaseMemberRole = createAsyncThunk(
  'knowledgeBase/updateKnowledgeBaseMemberRole',
  async ({ kbId, userId, role }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.updateKnowledgeBaseMemberRole(
      kbId,
      userId,
      role,
    );
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const removeKnowledgeBaseMember = createAsyncThunk(
  'knowledgeBase/removeKnowledgeBaseMember',
  async ({ kbId, userId }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.removeKnowledgeBaseMember(kbId, userId);
    if (!response.success) {return rejectWithValue(response);}
    return userId;
  }
);

export const createKnowledgeBaseNode = createAsyncThunk(
  'knowledgeBase/createNode',
  async ({ kbId, nodeData }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.createNode(kbId, nodeData);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

export const updateKnowledgeBaseNode = createAsyncThunk(
  'knowledgeBase/updateNode',
  async ({ kbId, nodeId, nodeData }, { rejectWithValue }) => {
    const response = await knowledgeBaseApi.updateNode(kbId, nodeId, nodeData);
    if (!response.success) {return rejectWithValue(response);}
    return response.data;
  }
);

const initialState = {
  knowledgeBases: [],
  currentKnowledgeBase: null,
  nodes: [],
  analysis: null,
  conversation: [],
  status: 'idle', // for list and detail
  nodesStatus: 'idle',
  analysisStatus: 'idle',
  qaStatus: 'idle',
  qaError: null,
  membersStatus: 'idle',
  membersError: null,
  memberActionStatus: 'idle',
  memberActionError: null,
  error: null,
};

/**
 * 把成员列表写回当前知识库，并同步 memberCount（详情页统计卡读取）。
 * 后端详情序列化器不含 members，因此成员列表只来自 /members/ 端点。
 */
const applyMembersToCurrentKnowledgeBase = (state, members, kbId) => {
  const list = Array.isArray(members) ? members : [];
  if (!state.currentKnowledgeBase) {
    return;
  }
  if (
    kbId &&
    String(state.currentKnowledgeBase.id) !== String(kbId)
  ) {
    // 请求返回前用户已切换到其他知识库：不要把 A 库成员写进 B 库。
    return;
  }
  state.currentKnowledgeBase.members = list;
  state.currentKnowledgeBase.memberCount = list.length;
  state.currentKnowledgeBase.member_count = list.length;
};

const knowledgeBaseSlice = createSlice({
  name: 'knowledgeBase',
  initialState,
  reducers: {
    clearConversation(state) {
        state.conversation = [];
        state.qaStatus = 'idle';
        state.qaError = null;
    },
  },
  extraReducers: (builder) => {
    builder
      // fetchKnowledgeBases
      .addCase(fetchKnowledgeBases.pending, (state) => {
        state.status = 'loading';
      })
      .addCase(fetchKnowledgeBases.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.knowledgeBases = action.payload;
      })
      .addCase(fetchKnowledgeBases.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      })

      // createKnowledgeBase
      .addCase(createKnowledgeBase.fulfilled, (state, action) => {
        state.knowledgeBases.push(action.payload);
      })

      // fetchKnowledgeBaseDetails
      .addCase(fetchKnowledgeBaseDetails.pending, (state) => {
        state.status = 'loading';
        state.currentKnowledgeBase = null;
        // 详情切换时成员随知识库变化，回到 idle 让设置页重新拉取。
        state.membersStatus = 'idle';
        state.membersError = null;
        state.memberActionStatus = 'idle';
        state.memberActionError = null;
      })
      .addCase(fetchKnowledgeBaseDetails.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.currentKnowledgeBase = action.payload;
      })
      .addCase(fetchKnowledgeBaseDetails.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload;
      })

      // askKnowledgeBase
      .addCase(askKnowledgeBase.pending, (state, action) => {
        const query = action.meta.arg.queryData.query;
        const lastMessage = state.conversation[state.conversation.length - 1];
        // 重试时 pending 会再次进入，避免把同一条提问重复入列。
        if (!(lastMessage?.role === 'user' && lastMessage.content === query)) {
          state.conversation.push({ role: 'user', content: query });
        }
        state.qaStatus = 'loading';
        state.qaError = null;
      })

      // createKnowledgeBaseNode
      .addCase(createKnowledgeBaseNode.fulfilled, (state, action) => {
        state.nodes.push(action.payload);
        state.nodesStatus = 'succeeded';
      })

      // updateKnowledgeBaseNode
      .addCase(updateKnowledgeBaseNode.fulfilled, (state, action) => {
        const updatedNode = action.payload;
        const index = state.nodes.findIndex(node => node.id === updatedNode.id);
        if (index !== -1) {
          state.nodes[index] = updatedNode;
        }
        state.nodesStatus = 'succeeded';
      })

      .addCase(askKnowledgeBase.fulfilled, (state, action) => {
        const assistantMessage = {
          role: 'assistant',
          content: action.payload.response?.answer || action.payload.answer || '',
          citations: action.payload.response?.citations || action.payload.citations || [],
        };
        state.conversation.push(assistantMessage);
        state.qaStatus = 'succeeded';
      })
      .addCase(askKnowledgeBase.rejected, (state, action) => {
        state.qaStatus = 'failed';
        state.qaError = action.payload;
      })

      // fetchKnowledgeBaseNodes
      .addCase(fetchKnowledgeBaseNodes.pending, (state) => {
        state.nodesStatus = 'loading';
      })
      .addCase(fetchKnowledgeBaseNodes.fulfilled, (state, action) => {
        state.nodesStatus = 'succeeded';
        state.nodes = action.payload;
      })
      .addCase(fetchKnowledgeBaseNodes.rejected, (state, action) => {
        state.nodesStatus = 'failed';
        state.error = action.payload;
      })

      // fetchKnowledgeBaseAnalysis
      .addCase(fetchKnowledgeBaseAnalysis.pending, (state) => {
        state.analysisStatus = 'loading';
      })
      .addCase(fetchKnowledgeBaseAnalysis.fulfilled, (state, action) => {
        state.analysisStatus = 'succeeded';
        state.analysis = action.payload;
      })
      .addCase(fetchKnowledgeBaseAnalysis.rejected, (state, action) => {
        state.analysisStatus = 'failed';
        state.error = action.payload;
      })

      // updateKnowledgeBase
      .addCase(updateKnowledgeBase.fulfilled, (state, action) => {
        state.status = 'succeeded';
        const updatedKb = action.payload;
        state.knowledgeBases = state.knowledgeBases.map(kb =>
          kb.id === updatedKb.id ? updatedKb : kb
        );
        if (state.currentKnowledgeBase?.id === updatedKb.id) {
          state.currentKnowledgeBase = updatedKb;
        }
      })

      // deleteKnowledgeBase
      .addCase(deleteKnowledgeBase.fulfilled, (state, action) => {
        state.status = 'succeeded';
        const deletedId = action.payload;
        state.knowledgeBases = state.knowledgeBases.filter(kb => kb.id !== deletedId);
        if (state.currentKnowledgeBase?.id === deletedId) {
          state.currentKnowledgeBase = null;
        }
      })

      // fetchKnowledgeBaseMembers
      .addCase(fetchKnowledgeBaseMembers.pending, (state) => {
        state.membersStatus = 'loading';
        state.membersError = null;
      })
      .addCase(fetchKnowledgeBaseMembers.fulfilled, (state, action) => {
        state.membersStatus = 'succeeded';
        state.membersError = null;
        applyMembersToCurrentKnowledgeBase(state, action.payload, action.meta.arg);
      })
      .addCase(fetchKnowledgeBaseMembers.rejected, (state, action) => {
        state.membersStatus = 'failed';
        state.membersError = action.payload;
      })

      // addKnowledgeBaseMember / updateKnowledgeBaseMemberRole
      .addCase(addKnowledgeBaseMember.pending, (state) => {
        state.memberActionStatus = 'loading';
        state.memberActionError = null;
      })
      .addCase(addKnowledgeBaseMember.fulfilled, (state, action) => {
        state.memberActionStatus = 'succeeded';
        applyMembersToCurrentKnowledgeBase(
          state,
          action.payload,
          action.meta.arg.kbId,
        );
      })
      .addCase(addKnowledgeBaseMember.rejected, (state, action) => {
        state.memberActionStatus = 'failed';
        state.memberActionError = action.payload;
      })
      .addCase(updateKnowledgeBaseMemberRole.pending, (state) => {
        state.memberActionStatus = 'loading';
        state.memberActionError = null;
      })
      .addCase(updateKnowledgeBaseMemberRole.fulfilled, (state, action) => {
        state.memberActionStatus = 'succeeded';
        applyMembersToCurrentKnowledgeBase(
          state,
          action.payload,
          action.meta.arg.kbId,
        );
      })
      .addCase(updateKnowledgeBaseMemberRole.rejected, (state, action) => {
        state.memberActionStatus = 'failed';
        state.memberActionError = action.payload;
      })

      // removeKnowledgeBaseMember
      .addCase(removeKnowledgeBaseMember.pending, (state) => {
        state.memberActionStatus = 'loading';
        state.memberActionError = null;
      })
      .addCase(removeKnowledgeBaseMember.fulfilled, (state, action) => {
        state.memberActionStatus = 'succeeded';
        const removedId = String(action.payload);
        const remaining = (state.currentKnowledgeBase?.members || []).filter(
          member => String(member.id) !== removedId,
        );
        applyMembersToCurrentKnowledgeBase(
          state,
          remaining,
          action.meta.arg.kbId,
        );
      })
      .addCase(removeKnowledgeBaseMember.rejected, (state, action) => {
        state.memberActionStatus = 'failed';
        state.memberActionError = action.payload;
      });
  },
});

export const { clearConversation } = knowledgeBaseSlice.actions;

export default knowledgeBaseSlice.reducer;

