import { modalAnimationType } from '../../utils/motion';
import React, {
  useState,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
  useContext,
} from 'react';
import {
  View,
  StyleSheet,
  Alert,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  ActivityIndicator,
  AppState,
} from 'react-native';
import { ReactReduxContext } from 'react-redux';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { MarkdownEditorIntegration, NoteShareDialog } from '../../components/common';
import OfflineBanner from '../../components/common/OfflineBanner';
import ListSkeleton from '../../components/common/ListSkeleton';
import realmService from '../../services/database/realmService';
import notesApi from '../../services/api/notesApi';
import { findBlockById } from '../../utils/markdownBlockUtils';
import BlockReferenceModal from '../../components/common/BlockReferenceModal';
import WikiLinkPickerModal from '../../components/common/WikiLinkPickerModal';
import {
  findNoteByTitle,
  loadIncomingLinks,
  loadOutgoingLinks,
  loadUnlinkedMentions,
} from '../../services/notes/linkService';
import {
  findHeadingOffset,
  wrapFirstUnlinkedMention,
} from '../../utils/wikiLinks';
import { showToast } from '../../components/common/ToastHelper';
import NoteOrganizationModal from '../../components/note/NoteOrganizationModal';
import NoteTitleEditorModal from '../../components/note/NoteTitleEditorModal';
import templateApi from '../../services/api/templateApi';
import noteCommentApi from '../../services/api/noteCommentApi';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../utils/responsiveLayout';
import { ensureNoteUploaded } from '../../services/notes/noteUploadPreparation';
import { saveDraft, loadDraft, clearDraft, isDraftDifferent } from '../../services/notes/noteDraftStore';
import { isEncryptionLocked } from '../../services/security/noteEncryptionService';

import VersionHistoryDrawer from './components/VersionHistoryDrawer';
import AttachmentPanel from './components/AttachmentPanel';
import DiffView from './components/DiffView';
import {
  compareVersions,
  restoreVersion,
  createVersion as createServerVersion,
} from '../../services/api/noteVersionApi';
import { buildUnifiedDiff } from '../../utils/simpleDiff';
import { describeError } from '../../utils/errorMessage';
import {
  startMeasurement,
  finishMeasurement,
} from '../../utils/performanceMonitor';
import { successFeedback, errorFeedback } from '../../utils/haptics';
// 「最近访问」记录（WS-U）：加载到既有笔记时单字段写 last_opened_at
import { markNoteOpenedAt } from '../../services/offline/getNotes';
import { useEditHistory } from '../../utils/hooks/useEditHistory';
import { appendAttachmentMarkdown } from './attachmentInsertion';
import { withHorizontalSafeArea } from '../../utils/safeArea';
import useCollaboration from '../../hooks/useCollaboration';
import tokenService from '../../services/auth/tokenService';
import { networkService } from '../../services/network/networkService';
import { getNoteServerId } from '../../utils/noteMetadata';
import { getCurrentSyncUserId } from '../../services/sync/syncOwner';
import CollaborationPanel from './components/CollaborationPanel';
import CollaborationPresenceBar from './components/CollaborationPresenceBar';
import { offsetToLineColumn } from '../../utils/collaborationCursor';

// 文本笔记自动保存：停止输入 1.2 秒后落库；自动保存最多每 60 秒压一个历史版本，
// 避免每次停顿都产生一条版本记录。手动保存仍会立即压版本。
const AUTOSAVE_DELAY_MS = 1200;
const AUTO_VERSION_INTERVAL_MS = 60 * 1000;
// 自动保存失败后的重试间隔：5s 起步，最长 60s；成功后归零。
const AUTO_SAVE_RETRY_BASE_MS = 5000;
const AUTO_SAVE_RETRY_MAX_MS = 60 * 1000;

// Helper function to find block content by its ID
const findBlockContentById = async (blockId) => {
  const realm = await realmService.getRealm();
  const allNotes = realm.objects('Note');

  for (const note of allNotes) {
    if (!note.content) {
      continue;
    }
    const block = findBlockById(note.content, String(note._id), blockId);
    if (block) {
      return block.content;
    }
  }
  return null;
};

const NoteEditorScreen = ({ route, navigation }) => {
  const { noteId } = route.params;
  const anchorHeading = route?.params?.anchorHeading || '';
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = getStyles(theme);
  const reduxStore = useContext(ReactReduxContext)?.store;

  const [note, setNote] = useState(null);
  const [title, setTitle] = useState('');
  // NA-EDIT-03：笔记不存在/Realm 读取失败时不能永久停在「正在加载笔记…」。
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  // 正文由撤销/重做状态机托管；change=用户编辑（可撤销），
  // replace=保存后规范化回写（不产生撤销点），reset=加载/恢复版本（清空历史）。
  const {
    value: content,
    change: setContent,
    replace: replaceContent,
    reset: resetContent,
    undo: undoContent,
    redo: redoContent,
    canUndo,
    canRedo,
  } = useEditHistory('');
  const [backlinks, setBacklinks] = useState([]);
  const [outgoingLinks, setOutgoingLinks] = useState([]);
  const [unlinkedMentions, setUnlinkedMentions] = useState([]);
  const [editorReveal, setEditorReveal] = useState(null);
  const [showWikiLinkPicker, setShowWikiLinkPicker] = useState(false);
  const [showBlockReferenceModal, setShowBlockReferenceModal] = useState(false);
  // Version feature states
  const [showHistory, setShowHistory] = useState(false);
  const [showShare, setShowShare] = useState(false);
  // NA-EXT-03/04：协作只使用服务端 Note UUID；本地 ObjectId 不建连。
  const [showCollaboration, setShowCollaboration] = useState(false);
  const [collabServerId, setCollabServerId] = useState(null);
  const [collabToken, setCollabToken] = useState(null);
  const [collabUserId, setCollabUserId] = useState(null);
  // 标签与分类组织面板（NA-ORG-02/07）：此前编辑器没有任何入口写入 tags/category_id。
  const [showOrganization, setShowOrganization] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [diffVisible, setDiffVisible] = useState(false);
  const [diffData, setDiffData] = useState({ title_diff: [], content_diff: [] });
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true);
  // NA-DATA-10：把当前笔记正文保存为服务端模板。
  const [templateSaving, setTemplateSaving] = useState(false);
  const [templateTitleVisible, setTemplateTitleVisible] = useState(false);
  // NA-EXT-08：评论数徽标（非关键信息，接口失败时保持不显示）。
  const [commentCount, setCommentCount] = useState(0);

  const saveSuccessTimerRef = useRef(null);
  const saveInFlightRef = useRef(null);
  const lastVersionAtRef = useRef(0);
  const dirtyRef = useRef(false);
  const latestRef = useRef({ title: '', content: '' });
  // 自动保存失败后的重试计数与「上一次是否为自动保存」标记；
  // 手动保存失败仍交给用户手动重试，不在后台反复写。
  const autoSaveRetryAttemptRef = useRef(0);
  const lastSaveWasAutoRef = useRef(false);
  // NA-EDIT-24：崩溃恢复用草稿。脏编辑每 2 秒节流写一次 StorageItem，
  // 重新进入同一笔记且草稿与已保存内容不同则提示恢复。
  const draftTimerRef = useRef(null);

  const {
    isConnected: collabConnected,
    isConnecting: collabConnecting,
    collaborators: collabCollaborators,
    cursors: collabCursors,
    selections: collabSelections,
    collaboratorCount: collabCollaboratorCount,
    error: collabError,
    connect: connectCollaboration,
    sendCursor: sendCollabCursor,
    sendSelection: sendCollabSelection,
  } = useCollaboration(collabServerId, collabToken);

  // 供事件监听器/异步保存读取最新值，避免闭包拿到旧标题或旧正文。
  latestRef.current = { title, content };
  dirtyRef.current = isDirty;

  // 「自动保存」偏好由设置页写入 settingsSlice。没有 Provider 的场景（单测/预览）
  // 保持默认开启；有 Store 时订阅，设置变化无需重进页面即可生效。
  useEffect(() => {
    if (!reduxStore || typeof reduxStore.getState !== 'function') {
      return undefined;
    }
    const syncAutoSave = () => {
      try {
        setAutoSaveEnabled(reduxStore.getState()?.settings?.autoSave !== false);
      } catch (error) {
        console.warn('读取自动保存设置失败，保持默认开启:', error);
      }
    };
    syncAutoSave();
    const unsubscribe = reduxStore.subscribe?.(syncAutoSave);
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [reduxStore]);

  useEffect(() => () => {
    if (saveSuccessTimerRef.current) {
      clearTimeout(saveSuccessTimerRef.current);
      saveSuccessTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadNote = async () => {
      setLoadError('');
      setNote(null);
      setTitle('');
      resetContent('');
      setBacklinks([]);
      setOutgoingLinks([]);
      setUnlinkedMentions([]);
      setEditorReveal(null);
      setIsDirty(false);
      setSaveSuccess(false);
      setSaveError('');
      setShowHistory(false);
      setShowOrganization(false);
      setDiffVisible(false);

      if (!noteId) {
        setLoadError('缺少笔记 ID，无法打开笔记');
        return;
      }

      try {
        const realm = await realmService.getRealm();
        const noteObject = realm.objectForPrimaryKey('Note', noteId);
        if (cancelled) {
          return;
        }
        if (!noteObject) {
          setLoadError('笔记不存在或已被删除');
          return;
        }
        // 记录「最近访问」（WS-U）：只有真正加载到既有笔记时才写（未命中不写）
        markNoteOpenedAt(noteId);
        setNote(noteObject);
        setTitle(noteObject.title || '');
        resetContent(noteObject.content || '');
        if (anchorHeading) {
          const headingOffset = findHeadingOffset(noteObject.content || '', anchorHeading);
          setEditorReveal(
            headingOffset >= 0
              ? {
                  start: headingOffset,
                  end: headingOffset,
                  key: `${noteId}:${anchorHeading}`,
                }
              : null,
          );
        } else {
          setEditorReveal(null);
        }
        setIsDirty(false);
        setSaveSuccess(false);
        setShowHistory(false);
        setDiffVisible(false);

        // NA-EDIT-24：有与已保存内容不同的草稿时提示恢复（崩溃/强杀场景）。
        try {
          const draft = await loadDraft(noteId);
          if (cancelled || !draft) {
            return;
          }
          if (!isDraftDifferent(draft, {
            title: noteObject.title || '',
            content: noteObject.content || '',
          })) {
            await clearDraft(noteId);
            return;
          }
          Alert.alert(
            '恢复未保存的草稿？',
            `检测到 ${new Date(draft.savedAt).toLocaleString()} 的未保存内容，是否恢复？`,
            [
              {
                text: '丢弃草稿',
                style: 'destructive',
                onPress: () => {
                  clearDraft(noteId);
                },
              },
              {
                text: '恢复草稿',
                onPress: () => {
                  if (cancelled) {
                    return;
                  }
                  setTitle(draft.title);
                  resetContent(draft.content);
                  setIsDirty(true);
                },
              },
            ],
          );
        } catch (draftError) {
          console.warn('读取本地草稿失败:', draftError);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        console.error('加载笔记失败:', error);
        setLoadError(error?.message || '笔记加载失败，请重试');
      }
    };
    loadNote();
    return () => {
      cancelled = true;
    };
  }, [noteId, navigation, resetContent, loadAttempt, anchorHeading]);

  // 加载失败重试：重新执行上面的加载 effect。
  const handleRetryLoad = useCallback(() => {
    setLoadError('');
    setLoadAttempt(attempt => attempt + 1);
  }, []);

  const findBacklinks = useCallback(async () => {
    if (!note) {
      return;
    }
    try {
      const realm = await realmService.getRealm();
      const items = loadIncomingLinks(realm, note.title, {
        excludeId: note._id || noteId,
      });
      setBacklinks(items);
    } catch (error) {
      setBacklinks([]);
    }
  }, [note, noteId]);

  useEffect(() => {
    if (!note?.title) {
      setBacklinks([]);
      return;
    }
    findBacklinks();
  }, [findBacklinks, note?.title]);

  // 未链接提及：正文里出现标题纯文本但尚未加 [[双链]] 的笔记。
  const findUnlinkedMentionsForNote = useCallback(async () => {
    if (!note?.title) {
      setUnlinkedMentions([]);
      return;
    }
    try {
      const realm = await realmService.getRealm();
      const items = loadUnlinkedMentions(realm, note.title, {
        excludeId: note._id || noteId,
      });
      setUnlinkedMentions(items);
    } catch (error) {
      setUnlinkedMentions([]);
    }
  }, [note, noteId]);

  useEffect(() => {
    if (!note?.title) {
      setUnlinkedMentions([]);
      return;
    }
    findUnlinkedMentionsForNote();
  }, [findUnlinkedMentionsForNote, note?.title]);

  // 出链解析：正文变化时防抖查询目标笔记是否存在；延迟避免每次按键都查 Realm。
  useEffect(() => {
    if (!note) {
      setOutgoingLinks([]);
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const realm = await realmService.getRealm();
        const { links } = loadOutgoingLinks(realm, content);
        if (!cancelled) {
          setOutgoingLinks(links);
        }
      } catch (error) {
        if (!cancelled) {
          setOutgoingLinks([]);
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [content, note]);

  const handleSave = useCallback(async (newContent, options = {}) => {
    if (!note) {
      return false;
    }
    if (isEncryptionLocked(note)) {
      setSaveError('此加密笔记尚未解锁，请先到「设置 → 安全与隐私 → 笔记加密」输入恢复码恢复密钥');
      if (!options.auto) {
        errorFeedback();
      }
      return false;
    }

    // 自动保存与手动保存可能重叠：先等当前保存结束，再用最新内容落一次，
    // 避免两个写请求互相覆盖或把旧正文写回。
    if (saveInFlightRef.current) {
      try {
        await saveInFlightRef.current;
      } catch (error) {
        console.warn('等待上一次保存结束时出错:', error);
      }
    }

    const contentToSave =
      typeof newContent === 'string' ? newContent : latestRef.current.content;
    const nextTitle = String(options.title ?? latestRef.current.title).trim() || '未命名笔记';
    // NA-EDIT-04：块 ID 不再写入正文，只由正文派生索引（见 markdownBlockUtils）。
    const processedContent = contentToSave;
    // NA-UX-17：从结束等待上一次保存开始计时，测量实际落库+上行尝试耗时。
    const saveMeasurement = startMeasurement('editor.save', {
      auto: Boolean(options.auto),
    });

    setIsSaving(true);
    setSaveSuccess(false);
    setSaveError('');
    lastSaveWasAutoRef.current = Boolean(options.auto);

    const task = (async () => {
      try {
        const changed =
          processedContent !== (note.content || '') || nextTitle !== (note.title || '');
        // AUD-A-005：保存前压本地版本；自动保存按 60 秒节流，避免每次停顿都生成版本。
        const backupDue =
          !options.auto ||
          Date.now() - lastVersionAtRef.current >= AUTO_VERSION_INTERVAL_MS;
        if (changed && backupDue) {
          // 版本快照必须记录「保存前」内容：updateNote 之后服务端已是新正文，
          // 因此这里传入当前的 title/content，让后端只用于建版本、不改笔记本身。
          const versionTitle = note.title || '';
          const versionContent = note.content || '';
          try {
            await notesApi.createNoteVersion(noteId || note._id, {
              description: options.auto ? '自动保存前备份' : '保存前自动备份',
            });
            lastVersionAtRef.current = Date.now();
          } catch (versionError) {
            console.warn('创建本地历史版本失败:', versionError);
          }
          // 服务端版本是附加能力：发起后不阻塞正文保存（在线但后端不可达时
          // 最多会等 15 秒超时），失败只告警。内容已显式传入，先后顺序不影响快照。
          createServerVersion(noteId || note._id, {
            title: versionTitle,
            content: versionContent,
            description: options.auto ? '自动保存前备份' : '保存前自动备份',
            autoSave: Boolean(options.auto),
          }).catch(serverVersionError => {
            console.warn('创建服务端历史版本失败:', serverVersionError);
          });
        }

        // 走 notesApi 的统一写路径（AUD-A-003）：本地写 Note → 入 OfflineQueue → 尝试上行。
        // 离线/失败时队列保留，is_synced 保持 false，pull 会跳过该笔记，避免旧值覆盖新内容。
        await notesApi.updateNote(noteId || note._id, {
          title: nextTitle,
          content: processedContent,
          is_synced: false,
        });

        setTitle(nextTitle);
        // 保存后的规范化回写不是用户编辑，不能产生撤销点。
        replaceContent(processedContent);
        setIsDirty(false);
        setSaveSuccess(true);
        setSaveError('');
        // NA-UX-14：手动保存成功给一次触觉确认；自动保存每 1.2 秒都可能触发，不振动。
        if (!options.auto) {
          successFeedback();
        }
        autoSaveRetryAttemptRef.current = 0;
        // NA-EDIT-24：内容已落库，本地草稿不再需要，避免下次进入误提示。
        clearDraft(noteId || note._id);

        if (saveSuccessTimerRef.current) {
          clearTimeout(saveSuccessTimerRef.current);
        }
        saveSuccessTimerRef.current = setTimeout(() => {
          saveSuccessTimerRef.current = null;
          setSaveSuccess(false);
        }, 2000);
        return true;
      } catch (error) {
        const message = describeError(error, { action: '保存笔记' }).message;
        console.error('保存笔记失败:', error);
        // 失败保留脏标记，页面内展示错误并提供重试；自动保存不会立即重试，
        // 避免网络/存储持续失败时每 1.2 秒打一次写请求。
        setSaveError(message);
        if (!options.auto) {
          errorFeedback();
        }
        return false;
      } finally {
        setIsSaving(false);
        finishMeasurement(saveMeasurement);
      }
    })();

    saveInFlightRef.current = task;
    try {
      return await task;
    } finally {
      if (saveInFlightRef.current === task) {
        saveInFlightRef.current = null;
      }
    }
  }, [note, noteId, replaceContent]);

  // NA-EDIT-08：为当前笔记创建提醒。后端接口按服务端 Note UUID 查笔记，
  // 因此先确保本地上行，再把 server id 带给 AddReminder，避免 404。
  const handleOpenReminder = useCallback(async () => {
    if (!note) {
      return;
    }
    try {
      const prepared = await ensureNoteUploaded(note._id || noteId);
      if (!prepared.ok) {
        const reasonMessages = {
          realm_unavailable: '本地笔记库暂时不可用，请稍后重试',
          not_found: '笔记不存在或已被删除',
          offline: '当前离线，请联网并同步笔记后再创建提醒',
          push_failed: '笔记尚未同步到服务端，请稍后重试',
        };
        Alert.alert(
          '无法创建提醒',
          reasonMessages[prepared.reason] || '请先联网并同步笔记后再创建提醒',
        );
        return;
      }
      navigation.navigate('AddReminder', {
        noteId: prepared.serverId,
        noteTitle: title || note.title || '未命名笔记',
      });
    } catch (error) {
      Alert.alert('无法创建提醒', error?.message || '同步笔记失败，请稍后重试');
    }
  }, [note, noteId, title, navigation]);

  // NA-EXT-01：进入笔记评论区。评论接口按服务端 Note UUID 查笔记，
  // 与提醒入口一致，先把本地上行再带 serverId 进入，避免 404/403。
  const handleOpenComments = useCallback(async () => {
    if (!note) {
      return;
    }
    try {
      const prepared = await ensureNoteUploaded(note._id || noteId);
      if (!prepared.ok) {
        const reasonMessages = {
          realm_unavailable: '本地笔记库暂时不可用，请稍后重试',
          not_found: '笔记不存在或已被删除',
          offline: '当前离线，请联网并同步笔记后再查看评论',
          push_failed: '笔记尚未同步到服务端，请稍后重试',
        };
        Alert.alert(
          '无法打开评论',
          reasonMessages[prepared.reason] || '请先联网并同步笔记后再查看评论',
        );
        return;
      }
      navigation.navigate('NoteComments', {
        noteId: prepared.serverId,
        title: title || note.title || '未命名笔记',
      });
    } catch (error) {
      Alert.alert('无法打开评论', error?.message || '同步笔记失败，请稍后重试');
    }
  }, [note, noteId, title, navigation]);

  // NA-EXT-08：评论数徽标。评论数是非关键信息，联网时拉取、失败保持不显示；
  // 从评论区返回（focus）时重新拉取，避免新增评论后计数不变。
  useEffect(() => {
    let cancelled = false;
    const loadCommentCount = async () => {
      if (
        !noteId ||
        !networkService ||
        typeof networkService.isOnline !== 'function' ||
        !networkService.isOnline()
      ) {
        return;
      }
      try {
        const counts = await noteCommentApi.getCommentCounts([noteId]);
        if (cancelled) {
          return;
        }
        const values = Object.values(counts);
        const first = values.length > 0 ? Number(values[0]) : 0;
        setCommentCount(Number.isFinite(first) && first > 0 ? first : 0);
      } catch (error) {
        // 评论数不阻塞编辑；接口失败时保留当前展示。
      }
    };
    loadCommentCount();
    const unsubscribe =
      navigation && typeof navigation.addListener === 'function'
        ? navigation.addListener('focus', loadCommentCount)
        : null;
    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [navigation, noteId]);

  // NA-EXT-03：协作面板。已同步的笔记在打开时自动恢复在线状态；
  // 未同步的笔记由面板的「同步并开启协作」先上行，再建立 WebSocket。
  const handleOpenCollaboration = useCallback(() => {
    setShowCollaboration(true);
  }, []);

  const handleStartCollaboration = useCallback(async () => {
    if (!note) {
      return { ok: false, reason: 'not_found' };
    }
    const prepared = await ensureNoteUploaded(note._id || noteId);
    if (!prepared.ok) {
      return { ok: false, reason: prepared.reason };
    }
    const tokenData = await tokenService.getAccessToken();
    const accessToken =
      typeof tokenData === 'string' ? tokenData : tokenData?.token;
    if (!accessToken) {
      return { ok: false, reason: 'no_token' };
    }
    setCollabServerId(String(prepared.serverId));
    setCollabToken(accessToken);
    return { ok: true };
  }, [note, noteId]);

  const handleRetryCollaboration = useCallback(() => {
    connectCollaboration();
  }, [connectCollaboration]);

  // NA-EXT-10：选区变化最多每 200ms 上报一次，尾部再补一次，
  // 避免长按拖选/连续输入把 WebSocket 打成高频流。
  const collabCursorSendAtRef = useRef(0);
  const collabCursorTimerRef = useRef(null);
  const pendingCollabSelectionRef = useRef(null);

  const flushCollabSelection = useCallback(() => {
    const selection = pendingCollabSelectionRef.current;
    pendingCollabSelectionRef.current = null;
    if (!selection || !collabConnected) {
      return;
    }
    const { start, end, content: selectionContent } = selection;
    sendCollabSelection(start, end);
    const { line, column } = offsetToLineColumn(
      typeof selectionContent === 'string'
        ? selectionContent
        : latestRef.current.content,
      end,
    );
    sendCollabCursor(end, line, column);
  }, [collabConnected, sendCollabCursor, sendCollabSelection]);

  const handleEditorSelectionChange = useCallback(
    (selection, editorText) => {
      if (!collabConnected || !selection) {
        return;
      }
      const sourceText =
        typeof editorText === 'string'
          ? editorText
          : latestRef.current.content;
      const start = Number(selection.start);
      const end = Number(selection.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        return;
      }
      pendingCollabSelectionRef.current = {
        start: Math.max(0, Math.trunc(start)),
        end: Math.max(0, Math.trunc(end)),
        content: sourceText,
      };
      const now = Date.now();
      const elapsed = now - collabCursorSendAtRef.current;
      if (elapsed >= 200) {
        collabCursorSendAtRef.current = now;
        flushCollabSelection();
        return;
      }
      if (!collabCursorTimerRef.current) {
        collabCursorTimerRef.current = setTimeout(() => {
          collabCursorTimerRef.current = null;
          collabCursorSendAtRef.current = Date.now();
          flushCollabSelection();
        }, 200 - elapsed);
      }
    },
    [collabConnected, flushCollabSelection],
  );

  useEffect(
    () => () => {
      if (collabCursorTimerRef.current) {
        clearTimeout(collabCursorTimerRef.current);
        collabCursorTimerRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    getCurrentSyncUserId()
      .then(id => {
        if (!cancelled && id) {
          setCollabUserId(String(id));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 只对已有 server_id 且当前在线的笔记自动恢复协作连接；
  // 未同步的笔记不在页面加载时偷偷上行，必须由用户在面板内确认。
  useEffect(() => {
    let cancelled = false;
    const restorePresence = async () => {
      if (!note) {
        return;
      }
      const serverId = getNoteServerId(note);
      if (!serverId || !networkService.isOnline()) {
        return;
      }
      try {
        const tokenData = await tokenService.getAccessToken();
        const accessToken =
          typeof tokenData === 'string' ? tokenData : tokenData?.token;
        if (!cancelled && accessToken) {
          setCollabServerId(String(serverId));
          setCollabToken(accessToken);
        }
      } catch (error) {
        // 协作是增强能力；凭证读取失败不阻断本地编辑。
      }
    };
    restorePresence();
    return () => {
      cancelled = true;
    };
  }, [note]);

  // 撤销/重做：只回写正文；编辑器通过 value 同步外部变化（见 MarkdownEditorIntegration）。
  const handleUndo = useCallback(() => {
    const next = undoContent();
    if (next == null) {
      return;
    }
    setIsDirty(true);
    setSaveError('');
  }, [undoContent]);

  const handleRedo = useCallback(() => {
    const next = redoContent();
    if (next == null) {
      return;
    }
    setIsDirty(true);
    setSaveError('');
  }, [redoContent]);

  // NA-EDIT-18：附件面板上传成功后，把图片/附件以 Markdown 追加到正文。
  // 编辑器内部选区无法跨组件拿到，统一追加到文末；自动保存会在防抖后落库。
  const handleAttachmentInserted = useCallback(attachment => {
    const current = latestRef.current.content || '';
    const next = appendAttachmentMarkdown(current, attachment);
    if (!next || next === current) {
      return;
    }
    setContent(next);
    setIsDirty(true);
    setSaveError('');
    setShowAttachments(false);
  }, [setContent]);

  // 停止输入 1.2 秒后自动保存；自动保存失败后按 5s/10s/20s…（最长 60s）重试，
  // 直到成功或用户改成手动保存。手动保存失败不启用后台重试，避免反复写坏存储。
  useEffect(() => {
    if (!autoSaveEnabled || !note || !isDirty || isSaving) {
      return undefined;
    }

    let delay = AUTOSAVE_DELAY_MS;
    if (saveError) {
      if (!lastSaveWasAutoRef.current) {
        return undefined;
      }
      delay = Math.min(
        AUTO_SAVE_RETRY_MAX_MS,
        AUTO_SAVE_RETRY_BASE_MS * 2 ** autoSaveRetryAttemptRef.current,
      );
    }

    const timer = setTimeout(() => {
      if (saveError) {
        autoSaveRetryAttemptRef.current += 1;
      }
      handleSave(latestRef.current.content, { auto: true });
    }, delay);
    return () => clearTimeout(timer);
  }, [autoSaveEnabled, note, isDirty, isSaving, saveError, handleSave, title, content]);

  // 切后台/锁屏时立即落一次本地队列，降低被系统回收时丢失编辑的概率。
  useEffect(() => {
    if (!AppState || typeof AppState.addEventListener !== 'function') {
      return undefined;
    }
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState !== 'active' && dirtyRef.current && note) {
        handleSave(latestRef.current.content, { auto: true });
      }
    });
    return () => {
      if (subscription && typeof subscription.remove === 'function') {
        subscription.remove();
      }
    };
  }, [note, handleSave]);

  // NA-EDIT-24：脏编辑每 2 秒节流写一份本地草稿。崩溃/强杀时最多丢失 2 秒编辑；
  // 保存成功后由 handleSave 清除，正常返回不留下过期草稿。
  useEffect(() => {
    if (!note || !isDirty) {
      return undefined;
    }
    const id = note._id || noteId;
    if (!id) {
      return undefined;
    }
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      saveDraft(id, { title, content }).catch(error => {
        console.warn('写入本地草稿失败:', error);
      });
    }, 2000);
    return () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
    };
  }, [note, noteId, isDirty, title, content]);

  // 卸载时清掉未触发的草稿计时器。
  useEffect(() => () => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
  }, []);

  const handleWikiLinkPress = async (linkedTitle, options = {}) => {
    const targetTitle = String(linkedTitle === null || linkedTitle === undefined ? '' : linkedTitle).trim();
    const targetHeading = String(options?.heading || '').trim();
    if (!targetTitle) {
      return;
    }
    try {
      const realm = await realmService.getRealm();
      const targetNote = findNoteByTitle(realm, targetTitle);
      if (targetNote) {
        const targetId =
          targetNote._id !== undefined && targetNote._id !== null
            ? targetNote._id
            : targetNote.id;
        if (targetId !== undefined && targetId !== null) {
          navigation.push('NoteEditor', {
            noteId: String(targetId),
            ...(targetHeading ? { anchorHeading: targetHeading } : {}),
          });
          return;
        }
      }
    } catch (error) {
      // 查询失败时走创建确认流程，不吞掉用户操作。
    }

    Alert.alert(
      '创建笔记？',
      `笔记「${targetTitle}」不存在，是否立即创建？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '创建',
          onPress: async () => {
            // 走统一创建路径：写 owner、入 OfflineQueue、尝试上行，
            // 避免 wiki 链接创建出既不隔离也不同步的“孤岛”笔记。
            const created = await notesApi.createNote({
              title: targetTitle,
              content: '',
              type: 'markdown',
              noteType: 'markdown',
            });
            const createdId = created?.data?._id || created?.data?.id || created?._id || created?.id;
            if (createdId) {
              navigation.push('NoteEditor', { noteId: String(createdId) });
            }
          },
        },
      ]
    );
  };

  // 从双链选择器选择目标后，把触发的 `[[` 替换成完整双链。
  const handleSelectWikiLink = useCallback(
    linkedTitle => {
      const clean = String(linkedTitle || '').trim();
      if (!clean) {
        setShowWikiLinkPicker(false);
        return;
      }
      const base = content.endsWith('[[') ? content.slice(0, -2) : content;
      setContent(`${base}[[${clean}]]`);
      setIsDirty(true);
      setSaveError('');
      setShowWikiLinkPicker(false);
    },
    [content, setContent],
  );

  // 把某篇笔记里的第一处纯文本提及转为 [[双链]]（写入来源笔记并刷新面板）。
  const handleLinkMention = useCallback(
    async item => {
      const targetTitle = String(note?.title || '').trim();
      if (!targetTitle || !item?.noteId || !item?.note) {
        return;
      }
      try {
        const wrapped = wrapFirstUnlinkedMention(item.note.content || '', targetTitle);
        if (!wrapped.changed) {
          showToast.info('没有可转换的提及（可能已变成双链或位于代码块中）');
          return;
        }
        await notesApi.updateNote(String(item.noteId), { content: wrapped.content });
        showToast.success('已转为双链');
        await Promise.all([findUnlinkedMentionsForNote(), findBacklinks()]);
      } catch (error) {
        Alert.alert('转为链接失败', error?.message || '请稍后重试');
      }
    },
    [findBacklinks, findUnlinkedMentionsForNote, note],
  );

  const handleBlockReferencePress = async (blockId) => {
    const blockContent = await findBlockContentById(blockId);
    if (blockContent) {
      // 引用块正文即可；块 ID 是派生索引，不再写进用户正文（NA-EDIT-04）。
      const newContent = content.replace(`((^${blockId}))`, `> ${blockContent}`);
      setContent(newContent);
      setIsDirty(true);
      setSaveError('');
    } else {
      Alert.alert('引用不存在', `找不到块 ID：^${blockId} 对应的内容`);
    }
  };

  const handleSelectBlock = (blockId) => {
    const newContent = content.slice(0, -2) + `((^${blockId}))`; // Replace the '((' trigger
    setContent(newContent);
    setIsDirty(true);
    setSaveError('');
    setShowBlockReferenceModal(false);
  };

  // 返回拦截重入保护：dispatch 会再次触发 beforeRemove，必须放行第二次。
  const allowLeaveRef = useRef(false);

  const guardBeforeAction = useCallback((proceed) => {
    if (!isDirty) {return proceed();}
    Alert.alert(
      '未保存的更改',
      '当前笔记有未保存的更改，是否先保存？',
      [
        { text: '取消', style: 'cancel' },
        { text: '放弃并继续', style: 'destructive', onPress: () => proceed() },
        {
          text: '保存后继续',
          onPress: async () => {
            const saved = await handleSave(content);
            if (saved) {
              proceed();
            }
          },
        },
      ]
    );
  }, [isDirty, content, handleSave]);

  // AUD-A-002：编辑器有未保存更改时拦截返回（物理返回/手势/导航按钮）。
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') {
      return undefined;
    }
    const unsubscribe = navigation.addListener('beforeRemove', event => {
      if (allowLeaveRef.current || !isDirty) {
        return;
      }
      event.preventDefault();
      guardBeforeAction(() => {
        allowLeaveRef.current = true;
        navigation.dispatch(event.data.action);
      });
    });
    return unsubscribe;
  }, [navigation, isDirty, guardBeforeAction]);

  const handleCompare = (fromId, toId) => {
    const doCompare = async () => {
      try {
        const res = await compareVersions(fromId, toId);
        setDiffData({ title_diff: res.title_diff || [], content_diff: res.content_diff || [] });
        setDiffVisible(true);
      } catch (e) {
        // AUD-A-005：本地版本没有服务端版本 id，回退到本地快照对比。
        try {
          const localNoteId = noteId || note?._id;
          const [fromVersion, toVersion] = await Promise.all([
            notesApi.getNoteVersion(localNoteId, fromId),
            notesApi.getNoteVersion(localNoteId, toId),
          ]);
          setDiffData({
            title_diff: buildUnifiedDiff(fromVersion.title, toVersion.title, {
              fromLabel: `v${fromVersion.version_number}`,
              toLabel: `v${toVersion.version_number}`,
            }),
            content_diff: buildUnifiedDiff(fromVersion.content, toVersion.content, {
              fromLabel: `v${fromVersion.version_number}`,
              toLabel: `v${toVersion.version_number}`,
            }),
          });
          setDiffVisible(true);
        } catch (localError) {
          Alert.alert('对比失败', e.message || '无法获取版本差异');
        }
      }
    };
    guardBeforeAction(doCompare);
  };

  const handleRestore = (versionId, versionMeta) => {
    const doRestore = async () => {
      try {        const localNoteId = noteId || note?._id;
        let restored;
        if (versionMeta?.source === 'local') {
          restored = await notesApi.restoreNoteVersion(localNoteId, versionId);
        } else {
          try {
            const res = await restoreVersion(versionId);
            restored = res?.restored_to_version || res;
          } catch (remoteError) {
            // 服务端版本不存在（笔记未上行）时回退本地备份。
            restored = await notesApi.restoreNoteVersion(localNoteId, versionId);
          }
        }

        // 更新编辑器内容；远程恢复需要同步写回 Realm，本地恢复已由 notesApi 落盘。
        if (restored?.content != null || restored?.title != null) {
          if (restored?.title != null) {
            setTitle(restored.title);
          }
          if (restored?.content != null) {
            resetContent(restored.content);
          }
          setIsDirty(false);
          setSaveError('');
          if (versionMeta?.source !== 'local' && note) {
            const realm = await realmService.getRealm();
            realm.write(() => {
              if (restored?.title != null) {
                note.title = restored.title;
              }
              if (restored?.content != null) {
                note.content = restored.content;
              }
              // 服务端已经完成恢复，本地无需再上行；标成已同步，避免下行同步
              // 把这笔记当成待推送的本地修改而跳过。
              note.is_synced = true;
              note.syncStatus = 'synced';
              note.updated_at = new Date();
            });
          }
        }
        // UX-06：成功反馈统一用 Toast，Alert 只保留错误与需要用户决策的场景。
        // 这里按需加载 ToastHelper，避免编辑器模块图在测试环境提前拉起 Redux store。
        const { showToast } = require('../../components/common/ToastHelper');
        showToast.success(`已恢复到版本 v${restored?.version_number ?? ''}`);
        setShowHistory(false);
      } catch (e) {
        Alert.alert('恢复失败', e.message || '无法恢复到该版本');
      }
    };
    // NA-VER-03：恢复会覆盖当前正文，先二次确认；脏内容仍由 guardBeforeAction 先提示保存。
    Alert.alert(
      '恢复历史版本',
      '当前内容将被该版本覆盖，是否继续？',
      [
        { text: '取消', style: 'cancel' },
        { text: '恢复', style: 'destructive', onPress: () => guardBeforeAction(doRestore) },
      ],
    );
  };

  const handleOpenHistory = () => {
    setDiffVisible(false);
    setShowHistory(true);
  };

  const handleCloseHistory = () => {
    setShowHistory(false);
    setDiffVisible(false);
  };

  const handleCloseDiff = () => {
    setDiffVisible(false);
  };

  // NA-DATA-10：保存为服务端模板。模板只存服务端，离线/失败必须提示，
  // 不能像旧实现那样只在内存里「假装保存」。
  const handleSaveAsTemplate = useCallback(
    async nextTitle => {
      const trimmed = String(nextTitle || '').trim();
      setTemplateTitleVisible(false);
      if (!trimmed || templateSaving) {
        return;
      }
      setTemplateSaving(true);
      try {
        await templateApi.createTemplate({
          title: trimmed,
          content: content || '',
          description: `来自笔记「${title || '未命名'}」`,
          template_type: 'custom',
        });
        Alert.alert(
          '已保存为模板',
          `「${trimmed}」已加入新建笔记的模板列表。`,
        );
      } catch (error) {
        Alert.alert('保存为模板失败', error?.message || '请稍后重试');
      } finally {
        setTemplateSaving(false);
      }
    },
    [content, title, templateSaving],
  );

  // Setup navigation choices in header
  useLayoutEffect(() => {
    navigation.setOptions({
      title: title || '编辑笔记',
      headerRight: () => (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 10 }}>
          {isSaving && (
            <ActivityIndicator size="small" color={theme.colors.primary} style={{ marginRight: 8 }} />
          )}
          {saveSuccess && (
            <Icon name="check-circle" size={20} color={theme.colors.success || '#4CAF50'} style={{ marginRight: 8 }} />
          )}
          {saveError && !isSaving && (
            <Icon name="error-outline" size={20} color={theme.colors.error || '#DC2626'} style={{ marginRight: 8 }} />
          )}
          <TouchableOpacity onPress={() => setShowOrganization(true)} accessibilityRole="button" accessibilityLabel="标签与分类" testID="action.noteEditor.tool.organization" style={{ marginRight: 15 }}>
            <Icon name="label" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleOpenReminder} accessibilityRole="button" accessibilityLabel="为笔记创建提醒" testID="action.noteEditor.tool.reminder" style={{ marginRight: 15 }}>
            <Icon name="alarm" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleOpenComments} accessibilityRole="button" accessibilityLabel="查看评论" testID="action.noteEditor.tool.comments" style={{ marginRight: 15 }}>
            <CommentToolIcon
              count={commentCount}
              color={theme.colors.primary}
            />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleOpenCollaboration} accessibilityRole="button" accessibilityLabel="笔记协作" testID="action.noteEditor.tool.collaboration" style={{ marginRight: 15 }}>
            <Icon name="people" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowAttachments(true)} accessibilityRole="button" accessibilityLabel="查看附件" testID="action.noteEditor.tool.attachments" style={{ marginRight: 15 }}>
            <Icon name="attach-file" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowShare(true)} accessibilityRole="button" accessibilityLabel="分享笔记" testID="action.noteEditor.tool.share" style={{ marginRight: 15 }}>
            <Icon name="share" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleOpenHistory} accessibilityRole="button" accessibilityLabel="查看版本历史" testID="action.noteEditor.tool.history">
            <Icon name="history" size={24} color={theme.colors.primary} style={{ marginRight: 15 }} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setTemplateTitleVisible(true)}
            disabled={templateSaving}
            accessibilityRole="button"
            accessibilityLabel="保存为模板"
            accessibilityState={{ disabled: templateSaving, busy: templateSaving }}
            testID="action.noteEditor.tool.saveAsTemplate"
            style={{ marginRight: 15 }}
          >
            {templateSaving ? (
              <ActivityIndicator size="small" color={theme.colors.primary} />
            ) : (
              <Icon name="library-add" size={24} color={theme.colors.primary} />
            )}
          </TouchableOpacity>
          <TouchableOpacity onPress={() => handleSave(content)} disabled={isSaving} accessibilityRole="button" accessibilityLabel="保存笔记" accessibilityState={{ disabled: isSaving, busy: isSaving }} testID="action.noteEditor.save">
            <Icon
              name="save"
              size={24}
              color={isDirty ? theme.colors.primary : theme.colors.textSecondary}
            />
          </TouchableOpacity>
        </View>
      ),
    });
  }, [navigation, theme, title, isDirty, isSaving, saveSuccess, saveError, content, commentCount, handleSave, handleOpenReminder, handleOpenComments, handleOpenCollaboration, handleSaveAsTemplate, templateSaving]);

  // 编辑器状态锚点：仅由既有状态派生，不引入新的状态变量
  const editorState = saveError
    ? 'error'
    : isSaving
      ? 'saving'
      : saveSuccess
        ? 'saved'
        : 'idle';

  if (!note) {
    if (loadError) {
      return (
        <View
          style={[styles.container, { justifyContent: 'center', alignItems: 'center', padding: 32 }]}
          testID="screen.noteEditor"
        >
          <View testID="state.noteEditor.state.error" />
          <Icon
            name="alert-circle-outline"
            size={56}
            color={theme.colors.error || '#DC2626'}
          />
          <Text
            style={{ marginTop: 12, color: theme.colors.text, fontSize: 17, fontWeight: '600' }}
          >
            笔记加载失败
          </Text>
          <Text
            style={{ marginTop: 6, color: theme.colors.textSecondary, textAlign: 'center' }}
            testID="state.noteEditor.loadError.message"
          >
            {loadError}
          </Text>
          <View style={{ flexDirection: 'row', marginTop: 20 }}>
            <TouchableOpacity
              onPress={handleRetryLoad}
              accessibilityRole="button"
              accessibilityLabel="重试加载笔记"
              testID="action.noteEditor.retryLoad"
              style={{
                paddingVertical: 10,
                paddingHorizontal: 22,
                borderRadius: 10,
                backgroundColor: theme.colors.primary,
                marginRight: 12,
              }}
            >
              <Text style={{ color: theme.colors.onPrimary || '#FFFFFF', fontWeight: '600' }}>
                重试
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              accessibilityRole="button"
              accessibilityLabel="返回"
              testID="action.noteEditor.backFromError"
              style={{
                paddingVertical: 10,
                paddingHorizontal: 22,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.text }}>返回</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return (
      <View style={styles.container} testID="screen.noteEditor">
        <View testID="state.noteEditor.state.loading" />
        {/* NA-UX-11：编辑器首屏也从居中转圈改为结构骨架 */}
        <ListSkeleton
          rows={5}
          colors={theme.colors}
          accessibilityLabel="正在加载笔记"
          testID="skeleton.noteEditor"
        />
      </View>
    );
  }

  return (
    <View
      style={[styles.container, { paddingBottom: insets.bottom }]}
      testID="screen.noteEditor"
    >
      <View testID={`state.noteEditor.state.${editorState}`} />
      <View testID={`state.noteEditor.dirty.visibility.${isDirty ? 'visible' : 'hidden'}`} />
      <View testID={`state.noteEditor.history.visibility.${showHistory ? 'visible' : 'hidden'}`} />
      <View testID={`state.noteEditor.attachments.visibility.${showAttachments ? 'visible' : 'hidden'}`} />
      <View testID={`state.noteEditor.diff.visibility.${diffVisible ? 'visible' : 'hidden'}`} />
      <View testID={`state.noteEditor.autoSave.enabled.${autoSaveEnabled ? 'true' : 'false'}`} />
      <View testID={`state.noteEditor.saveError.visibility.${saveError ? 'visible' : 'hidden'}`} />
      <View testID={`state.noteEditor.undo.enabled.${canUndo}`} />
      <View testID={`state.noteEditor.redo.enabled.${canRedo}`} />

      <OfflineBanner />

      <View
        style={[
          styles.headerBar,
          {
            paddingTop: insets.top + 6,
            borderBottomColor: theme.colors.border,
            backgroundColor: theme.colors.card,
          },
        ]}
        testID="header.noteEditor"
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="返回"
          testID="action.noteEditor.back"
          style={styles.headerIconButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Icon name="arrow-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.headerSpacer} />
        {collabConnected || collabCollaboratorCount > 0 ? (
          <TouchableOpacity
            onPress={handleOpenCollaboration}
            accessibilityRole="button"
            accessibilityLabel={`笔记协作已连接，${collabCollaboratorCount + 1} 人在线`}
            testID="state.noteEditor.collaboration.connected"
            style={styles.collabChip}
          >
            <Icon
              name="people"
              size={14}
              color={theme.colors.success || '#10B981'}
            />
            <Text style={styles.collabChipText}>
              {collabCollaboratorCount + 1}
            </Text>
          </TouchableOpacity>
        ) : null}
        {isSaving ? (
          <ActivityIndicator
            size="small"
            color={theme.colors.primary}
            style={styles.headerStatus}
            testID="state.noteEditor.header.saving"
          />
        ) : null}
        {saveSuccess && !isSaving ? (
          <Icon
            name="check-circle"
            size={20}
            color={theme.colors.success || '#4CAF50'}
            style={styles.headerStatus}
          />
        ) : null}
        {saveError && !isSaving ? (
          <Icon
            name="error-outline"
            size={20}
            color={theme.colors.error || '#DC2626'}
            style={styles.headerStatus}
          />
        ) : null}
        <TouchableOpacity
          onPress={handleOpenReminder}
          accessibilityRole="button"
          accessibilityLabel="为笔记创建提醒"
          testID="action.noteEditor.tool.reminder"
          style={styles.headerIconButton}
        >
          <Icon name="alarm" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleOpenComments}
          accessibilityRole="button"
          accessibilityLabel="查看评论"
          testID="action.noteEditor.tool.comments"
          style={styles.headerIconButton}
        >
          <CommentToolIcon
            count={commentCount}
            color={theme.colors.primary}
          />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleOpenCollaboration}
          accessibilityRole="button"
          accessibilityLabel="笔记协作"
          testID="action.noteEditor.tool.collaboration"
          style={styles.headerIconButton}
        >
          <Icon name="people" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setShowAttachments(true)}
          accessibilityRole="button"
          accessibilityLabel="查看附件"
          testID="action.noteEditor.tool.attachments"
          style={styles.headerIconButton}
        >
          <Icon name="attach-file" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setShowShare(true)}
          accessibilityRole="button"
          accessibilityLabel="分享笔记"
          testID="action.noteEditor.tool.share"
          style={styles.headerIconButton}
        >
          <Icon name="share" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleOpenHistory}
          accessibilityRole="button"
          accessibilityLabel="查看版本历史"
          testID="action.noteEditor.tool.history"
          style={styles.headerIconButton}
        >
          <Icon name="history" size={24} color={theme.colors.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => handleSave(content)}
          disabled={isSaving}
          accessibilityRole="button"
          accessibilityLabel="保存笔记"
          accessibilityState={{ disabled: isSaving, busy: isSaving }}
          testID="action.noteEditor.save"
          style={styles.headerIconButton}
        >
          <Icon
            name="save"
            size={24}
            color={isDirty ? theme.colors.primary : theme.colors.textSecondary}
          />
        </TouchableOpacity>
      </View>

      <View style={[styles.titleBar, { borderBottomColor: theme.colors.border }]}>
        <TextInput
          value={title}
          onChangeText={nextTitle => {
            setTitle(nextTitle);
            setIsDirty(true);
            setSaveError('');
          }}
          placeholder="未命名笔记"
          placeholderTextColor={theme.colors.textSecondary}
          style={[styles.titleInput, { color: theme.colors.text }]}
          maxLength={200}
          selectTextOnFocus
          returnKeyType="done"
          accessibilityLabel="笔记标题"
          testID="input.noteEditor.title"
        />
        <Text style={[styles.titleCount, { color: theme.colors.textSecondary }]}>
          {title.length}/200
        </Text>
      </View>

      <View style={styles.editorToolbar} testID="toolbar.noteEditor.undoRedo">
        <TouchableOpacity
          style={styles.editorToolbarButton}
          onPress={handleUndo}
          disabled={!canUndo}
          accessibilityRole="button"
          accessibilityLabel="撤销"
          accessibilityState={{ disabled: !canUndo }}
          testID="action.noteEditor.undo"
        >
          <Icon
            name="undo"
            size={18}
            color={canUndo ? theme.colors.primary : theme.colors.textSecondary}
          />
          <Text
            style={[
              styles.editorToolbarText,
              {
                color: canUndo
                  ? theme.colors.primary
                  : theme.colors.textSecondary,
              },
            ]}
          >
            撤销
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.editorToolbarButton}
          onPress={handleRedo}
          disabled={!canRedo}
          accessibilityRole="button"
          accessibilityLabel="重做"
          accessibilityState={{ disabled: !canRedo }}
          testID="action.noteEditor.redo"
        >
          <Icon
            name="redo"
            size={18}
            color={canRedo ? theme.colors.primary : theme.colors.textSecondary}
          />
          <Text
            style={[
              styles.editorToolbarText,
              {
                color: canRedo
                  ? theme.colors.primary
                  : theme.colors.textSecondary,
              },
            ]}
          >
            重做
          </Text>
        </TouchableOpacity>
      </View>

      {isEncryptionLocked(note) ? (
        <View
          style={[
            styles.saveErrorBanner,
            { borderColor: theme.colors.warning || '#B45309' },
          ]}
          testID="state.noteEditor.encryptionLocked"
        >
          <Icon
            name="lock"
            size={18}
            color={theme.colors.warning || '#B45309'}
          />
          <Text
            style={[
              styles.saveErrorText,
              { color: theme.colors.warning || '#B45309' },
            ]}
            testID="state.noteEditor.encryptionLocked.message"
          >
            此加密笔记尚未解锁，请先到「设置 → 安全与隐私 → 笔记加密」输入恢复码恢复密钥。
          </Text>
        </View>
      ) : null}

      {saveError ? (
        <View
          style={[styles.saveErrorBanner, { borderColor: theme.colors.error || '#DC2626' }]}
          testID="state.noteEditor.saveError"
        >
          <Icon name="alert-circle" size={18} color={theme.colors.error || '#DC2626'} />
          <Text style={[styles.saveErrorText, { color: theme.colors.error || '#DC2626' }]} testID="state.noteEditor.saveError.message">
            {saveError}
          </Text>
          <TouchableOpacity
            onPress={() => handleSave(latestRef.current.content)}
            accessibilityRole="button"
            accessibilityLabel="重试保存笔记"
            testID="action.noteEditor.saveRetry"
          >
            <Text style={[styles.saveRetryText, { color: theme.colors.primary }]}>重试</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <CollaborationPresenceBar
        visible={collabConnected}
        collaborators={collabCollaborators}
        cursors={collabCursors}
        selections={collabSelections}
        content={content}
        selfName={reduxStore?.getState?.()?.auth?.user?.username}
      />

      {/* 内容编辑器集成体未对外暴露 testID 通道，这里用布局等价的宿主 View 提供稳定的内容区锚点 */}
      <View style={styles.editorContentHost} testID="input.noteEditor.content">
        <MarkdownEditorIntegration
          value={content}
          onChange={nextContent => {
            setContent(nextContent);
            // AUD-A-002：以前只有 setIsDirty(false)，脏标记永远不会为 true，
            // 返回拦截形同虚设；这里在用户真正改动时置脏。
            setIsDirty(true);
            setSaveError('');
          }}
          onSelectionChange={handleEditorSelectionChange}
          onSave={() => handleSave(latestRef.current.content)}
          onWikiLinkPress={handleWikiLinkPress}
          onOpenWikiLinkSearch={() => setShowWikiLinkPicker(true)}
          onBlockReferencePress={handleBlockReferencePress}
          onOpenBlockReferenceSearch={() => setShowBlockReferenceModal(true)}
          revealSelection={editorReveal}
          // NA-EXT-10：正文内远端光标/选区层（透明等宽 Text 覆盖 + 滚动同步）
          remoteCursors={collabCursors}
          remoteSelections={collabSelections}
          remoteCollaborators={collabCollaborators}
          selfName={reduxStore?.getState?.()?.auth?.user?.username}
          // NA-EDIT-10/12：统一使用 EnhancedMarkdownEditor（单个 multiline
          // TextInput + MarkdownToolbar），不再走逐行分块编辑器。
          enableFullscreen
          showPreview
          viewMode="editor"
          placeholder="开始输入正文..."
        />
      </View>

      <NoteShareDialog
        visible={showShare}
        onClose={() => setShowShare(false)}
        noteId={note?._id || noteId}
        noteTitle={title || note?.title || ''}
        navigation={navigation}
      />

      <CollaborationPanel
        visible={showCollaboration}
        onClose={() => setShowCollaboration(false)}
        noteTitle={title || note?.title || ''}
        serverNoteId={collabServerId}
        isOwner={!note?.user_id || !collabUserId || note.user_id === collabUserId}
        isConnected={collabConnected}
        isConnecting={collabConnecting}
        connectionError={collabError}
        collaboratorCount={collabCollaboratorCount}
        onStart={handleStartCollaboration}
        onRetry={handleRetryCollaboration}
      />

      {showOrganization ? (
        <NoteOrganizationModal
          visible
          noteId={note?._id || noteId}
          initialTags={note && note.tags ? Array.from(note.tags) : []}
          initialCategoryId={note?.category_id || null}
          initialIsPublic={Boolean(note?.is_public)}
          initialIsEncrypted={Boolean(note?.is_encrypted)}
          onClose={() => setShowOrganization(false)}
          onSaved={() => {
            // 本地写入已由 notesApi.updateNote 完成；这里只做可见反馈。
            // 动态 require：避免编辑器模块图在测试环境提前拉起 ToastHelper 的计时器。
            const { showToast } = require('../../components/common/ToastHelper');
            showToast.success('标签与分类已保存');
          }}
        />
      ) : null}

      <VersionHistoryDrawer
        noteId={noteId}
        visible={showHistory}
        onRequestClose={handleCloseHistory}
        onRestore={handleRestore}
        onCompare={handleCompare}
        theme={theme}
      />

      <AttachmentPanel
        noteId={noteId}
        visible={showAttachments}
        onClose={() => setShowAttachments(false)}
        onAttachmentInserted={handleAttachmentInserted}
        theme={theme}
        navigation={navigation}
      />

      <Modal
        visible={diffVisible}
        animationType={modalAnimationType('slide')}
        transparent={false}
        onRequestClose={handleCloseDiff}
      >
        <View style={styles.diffModalContainer} testID="modal.noteEditor.diff">
          <View style={styles.diffModalHeader}>
            <Text style={styles.diffModalTitle}>版本差异</Text>
            <TouchableOpacity onPress={handleCloseDiff} style={styles.diffModalCloseButton} accessibilityRole="button" accessibilityLabel="关闭版本对比" testID="action.noteEditor.diff.close">
              <Icon name="close" size={22} color={theme.colors.text} />
            </TouchableOpacity>
          </View>
          <DiffView
            titleDiff={diffData.title_diff}
            contentDiff={diffData.content_diff}
            theme={theme}
          />
        </View>
      </Modal>

      <BlockReferenceModal
        visible={showBlockReferenceModal}
        onClose={() => setShowBlockReferenceModal(false)}
        onSelectBlock={handleSelectBlock}
      />
      <WikiLinkPickerModal
        visible={showWikiLinkPicker}
        onClose={() => setShowWikiLinkPicker(false)}
        onSelect={handleSelectWikiLink}
        excludeNoteId={note?._id || noteId}
      />
      <NoteTitleEditorModal
        visible={templateTitleVisible}
        initialTitle={`${title || '未命名'} 模板`}
        onClose={() => setTemplateTitleVisible(false)}
        onSubmit={handleSaveAsTemplate}
        testID="noteEditor.templateTitleEditor"
        title="保存为模板"
        placeholder="输入模板标题"
        inputLabel="模板标题"
      />
      <View style={styles.backlinksContainer} testID="section.noteEditor.links">
        <View style={styles.linksHeaderRow}>
          <Text style={styles.backlinksTitle}>双向链接</Text>
          <TouchableOpacity
            style={styles.linksGraphButton}
            onPress={() => navigation.navigate('NoteLinkGraph')}
            accessibilityRole="button"
            accessibilityLabel="查看双向链接图谱"
            testID="action.noteEditor.openLinkGraph"
          >
            <Icon name="hub" size={16} color={theme.colors.primary} />
            <Text style={[styles.linksGraphButtonText, { color: theme.colors.primary }]}>
              链接图谱
            </Text>
          </TouchableOpacity>
        </View>
        <ScrollView nestedScrollEnabled style={styles.linksScroll}>
        {outgoingLinks.length > 0 ? (
          <View testID="section.noteEditor.outgoingLinks">
            <Text style={styles.linksSectionTitle}>出链 · {outgoingLinks.length}</Text>
            {outgoingLinks.map((link, index) => {
              const targetId = link.note && link.note._id;
              const resolved = Boolean(targetId);
              return (
                <TouchableOpacity
                  key={`out-${link.normalizedTarget}-${index}`}
                  onPress={() => {
                    if (resolved) {
                      navigation.push('NoteEditor', {
                        noteId: String(targetId),
                        ...(link.heading ? { anchorHeading: link.heading } : {}),
                      });
                    } else {
                      handleWikiLinkPress(link.target);
                    }
                  }}
                  style={styles.backlinkCard}
                  accessibilityRole="button"
                  accessibilityLabel={
                    resolved
                      ? `打开关联笔记 ${link.note.title}`
                      : `创建并链接笔记 ${link.target}`
                  }
                  testID={`item.noteEditor.outgoingLink.${index}`}
                >
                  <View style={styles.linkRow}>
                    <Icon
                      name={resolved ? 'link' : 'add-link'}
                      size={16}
                      color={resolved ? theme.colors.primary : theme.colors.textSecondary}
                    />
                    <Text style={styles.backlinkTitle} numberOfLines={1}>
                      {link.display}
                    </Text>
                  </View>
                  <Text style={styles.backlinkContext} numberOfLines={1}>
                    {resolved ? `→ ${link.note.title}` : '未创建 · 点击创建笔记'}
                    {link.heading ? ` · #${link.heading}` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {backlinks.length > 0 ? (
          <View testID="section.noteEditor.backlinks">
            <Text style={styles.linksSectionTitle}>反链 · {backlinks.length}</Text>
            {backlinks.map(item => (
              <TouchableOpacity
                key={`in-${item.noteId}`}
                onPress={() => navigation.push('NoteEditor', { noteId: item.noteId })}
                style={styles.backlinkCard}
                accessibilityRole="button"
                accessibilityLabel={`打开关联笔记 ${item.note?.title || ''}`}
                testID={`item.noteEditor.backlink.${item.noteId}`}
              >
                <Text style={styles.backlinkTitle}>
                  {item.note?.title || '未命名'}
                </Text>
                <Text style={styles.backlinkContext} numberOfLines={2}>
                  {item.context}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {unlinkedMentions.length > 0 ? (
          <View testID="section.noteEditor.unlinkedMentions">
            <Text style={styles.linksSectionTitle}>
              提及（未链接） · {unlinkedMentions.length}
            </Text>
            {unlinkedMentions.slice(0, 20).map(item => (
              <View
                key={`mention-${item.noteId}`}
                style={styles.backlinkCard}
              >
                <TouchableOpacity
                  onPress={() => navigation.push('NoteEditor', { noteId: item.noteId })}
                  accessibilityRole="button"
                  accessibilityLabel={`打开提及笔记 ${item.note?.title || ''}`}
                  testID={`item.noteEditor.unlinkedMention.${item.noteId}`}
                >
                  <Text style={styles.backlinkTitle}>
                    {item.note?.title || '未命名'}
                  </Text>
                  <Text style={styles.backlinkContext} numberOfLines={2}>
                    {item.context}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.linkMentionAction}
                  onPress={() => handleLinkMention(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`把 ${item.note?.title || '笔记'} 中的提及转为双链`}
                  testID={`action.noteEditor.linkMention.${item.noteId}`}
                >
                  <Icon name="add-link" size={14} color={theme.colors.primary} />
                  <Text style={[styles.linkMentionActionText, { color: theme.colors.primary }]}>
                    转为链接
                  </Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        ) : null}

        {outgoingLinks.length === 0 && backlinks.length === 0 && unlinkedMentions.length === 0 ? (
          <View style={styles.emptyBacklinksContainer}>
            <Icon name="link-off" size={24} color={theme.colors.textSecondary} />
            <Text style={styles.noBacklinks}>
              暂无双向链接（正文输入 [[ 可链接到其他笔记）
            </Text>
          </View>
        ) : null}
        </ScrollView>
      </View>
    </View>
  );
};

const getStyles = (theme) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingBottom: 6,
    borderBottomWidth: 1,
  },
  headerSpacer: {
    flex: 1,
  },
  headerIconButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  headerStatus: {
    marginRight: 4,
  },
  titleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  titleInput: {
    flex: 1,
    fontSize: 21,
    fontWeight: '700',
    paddingVertical: 4,
    paddingHorizontal: 0,
  },
  titleCount: {
    marginLeft: 8,
    fontSize: 11,
  },
  editorToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.card,
  },
  editorToolbarButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginLeft: 4,
    borderRadius: 6,
  },
  editorToolbarText: {
    marginLeft: 4,
    fontSize: 12,
    fontWeight: '500',
  },
  saveErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    // 半透明错误色：暗色/浅色主题下都能读，不再固定浅粉底。
    backgroundColor: 'rgba(220,38,38,0.10)',
  },
  saveErrorText: {
    flex: 1,
    marginHorizontal: 8,
    fontSize: 12,
  },
  saveRetryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  // 内容区宿主：仅作为 testID 锚点载体，透传 flex 布局，不改变原有布局分配
  editorContentHost: {
    flex: 1,
  },
  collabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(16,185,129,0.12)',
    marginRight: 6,
  },
  collabChipText: {
    marginLeft: 3,
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.success || '#10B981',
  },
  backlinksContainer: {
    paddingHorizontal: 15,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    maxHeight: 260,
  },
  linksHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  linksGraphButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  linksGraphButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  linksScroll: {
    flexGrow: 0,
  },
  linkMentionAction: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingVertical: 4,
    paddingHorizontal: 6,
    gap: 4,
  },
  linkMentionActionText: {
    fontSize: 12,
    fontWeight: '600',
  },
  diffModalContainer: {
    flex: 1,
    backgroundColor: theme.colors.background,
    padding: 16,
  },
  diffModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  diffModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: theme.colors.text,
  },
  diffModalCloseButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.card,
  },
  backlinksTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: theme.colors.text,
    marginBottom: 4,
  },
  linksSectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: theme.colors.textSecondary,
    marginBottom: 6,
    marginTop: 2,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backlinkCard: {
    backgroundColor: theme.colors.card,
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  backlinkTitle: {
    fontWeight: 'bold',
    color: theme.colors.text,
    fontSize: 14,
  },
  backlinkContext: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    marginTop: 4,
  },
  emptyBacklinksContainer: {
    alignItems: 'center',
    paddingVertical: 20,
  },
  noBacklinks: {
    color: theme.colors.textSecondary,
    fontStyle: 'italic',
    marginTop: 8,
  },
});

// NA-EXT-08：评论入口图标 + 评论数徽标。独立为顶层组件，避免把
// 每次渲染新建的闭包放进 navigation.setOptions 的依赖。
const CommentToolIcon = ({ count, color }) => {
  const { colors } = useTheme();
  const badgeBackground = colors?.primary || color;
  return (
    <View style={commentToolStyles.wrap}>
      <Icon name="comment" size={24} color={color} />
      {count > 0 ? (
        <View
          style={[commentToolStyles.badge, { backgroundColor: badgeBackground }]}
          testID="state.noteEditor.commentCount"
        >
          <Text
            style={[
              commentToolStyles.badgeText,
              { color: colors?.onPrimary || '#FFFFFF' },
            ]}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          >
            {count > 99 ? '99+' : String(count)}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const commentToolStyles = StyleSheet.create({
  wrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -6,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    fontWeight: '600',
  },
});

export default withHorizontalSafeArea(NoteEditorScreen);
