import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Text,
  Alert,
  KeyboardAvoidingView,
  Platform,
  PermissionsAndroid,
  Keyboard,
} from 'react-native';
import nativeAudioService from '../../services/audio/nativeAudioService';
import { useTheme } from '../../context/ThemeContext';
import { useAutoSaveTimer } from '../../hooks/useAutoSaveTimer';
import { useDispatch, useSelector } from 'react-redux';
import { addNote } from '../../redux/slices/notesSlice';
import { XiaohongshuCard, DouyinCard, ZhihuCard } from '../../components/common/Card';
import ImagePicker from 'react-native-image-picker';
import RNFS from 'react-native-fs';
import uuid from 'react-native-uuid';
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import realmService from '../../services/database/realmService';
import notesApi from '../../services/api/notesApi';
import { ensureNoteUploaded } from '../../services/notes/noteUploadPreparation';
import {
  parseAudioFiles,
  serializeAudioFiles,
} from '../../services/notes/cardNotePersistence';
import ViewerLayout from '../../components/viewer/ViewerLayout';
import NoteOrganizationModal from '../../components/note/NoteOrganizationModal';
import { showToast } from '../../components/common/ToastHelper';
// 删除复杂的组件，使用简单的TextInput
import Icon from 'react-native-vector-icons/MaterialIcons';
import BackButton from '../../components/viewer/BackButton';
import SaveButton from '../../components/common/SaveButton';
import networkErrorService from '../../services/networkErrorService';
// 「最近访问」记录（WS-U）：只有打开既有笔记时才写，createNew/isNew 由守卫跳过
import { markNoteOpenedFromParams, resolveLocalOwnerId } from '../../services/offline/getNotes';

/**
 * 卡片笔记屏幕
 * 类似备忘录的简单文本编辑界面
 * 支持语音转文字、会议纪要等功能
 */
const CardNoteScreen = ({ route, navigation }) => {
  const { noteId, title: initialTitle = '新建笔记', content: initialContent = '' } = route.params || {};
  const { colors } = useTheme();
  const dispatch = useDispatch();
  const { user } = useSelector(state => state.auth);
  const notesEntities = useSelector(state => state.notes.entities);
  // 与文本编辑器/分页画布同一口径：settings.autoSave === false 时停用周期性自动保存，
  // 手动保存、失焦与卸载时的安全落盘仍然保留。
  const autoSaveEnabled = useSelector(state => state.settings?.autoSave !== false);


  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [wordCount, setWordCount] = useState(0);
  // 删除卡片类型相关状态
  const [isRecording, setIsRecording] = useState(false);
  const [recordTime, setRecordTime] = useState('00:00');
  const [isListening, setIsListening] = useState(false);
  const [recognizedText, setRecognizedText] = useState('');
  const [audioFiles, setAudioFiles] = useState([]);
  const [isVoicePaused, setIsVoicePaused] = useState(false);
  // NA-CARD-05：语音回调在 useEffect 空依赖里注册，拿不到最新 state；
  // 用 ref 让「暂停」真正阻止后续识别结果写入正文。
  const isVoicePausedRef = useRef(false);
  const [partialText, setPartialText] = useState(''); // 实时显示的部分识别结果
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [currentRecordingPath, setCurrentRecordingPath] = useState('');
  const [noteCreated, setNoteCreated] = useState(false); // 跟踪笔记是否已创建
  // NA-CARD-12：卡片笔记与文本编辑器共用标签/分类面板与置顶。新建时先保存，
  // 拿到落库 id 后再打开，避免把 local-only 笔记写成另一条。
  const [savedNoteId, setSavedNoteId] = useState(noteId || null);
  const [isPinned, setIsPinned] = useState(false);
  const [showOrganization, setShowOrganization] = useState(false);
  // NA-CARD-11：录音列表/播放/删除，替代「只能播放最新一条」的弹窗。
  const [showAudioList, setShowAudioList] = useState(false);
  const [organizationInitial, setOrganizationInitial] = useState({
    tags: [],
    categoryId: null,
    isPublic: false,
    isEncrypted: false,
  });

  // 卡片样式相关状态
  const [cardStyle, setCardStyle] = useState('default'); // default, xiaohongshu, douyin, zhihu
  const [showStylePicker, setShowStylePicker] = useState(false);
  const [cardData, setCardData] = useState({
    image: '',
    cover: '',
    author: '用户',
    // 无头像时保持空字符串，由卡片组件渲染首字占位，不请求外部占位图
    authorAvatar: '',
    likes: 0,
    comments: 0,
    shares: 0,
  });

  // NA-STACK-08：卡片自动保存（8 秒）同样抽到 useAutoSaveTimer。
  // 只有真实内容且不是初始态才排程，避免打开空卡片就触发保存。
  const hasRealCardContent = content.trim().length > 0 || title.trim().length > 0;
  const isNotInitialCardState =
    content.trim() !== '' || title.trim() !== (initialTitle || '');
  useAutoSaveTimer({
    enabled: autoSaveEnabled,
    hasUnsavedChanges: hasRealCardContent && isNotInitialCardState,
    noteId,
    onAutoSave: () => saveNoteRef.current?.(),
    delayMs: 8000,
  });

  // 卡片分享预览使用当前登录用户的昵称/头像，避免写死 via.placeholder 与「用户」
  useEffect(() => {
    if (!user) {return;}
    setCardData(prev => ({
      ...prev,
      author: user.nickname || user.username || prev.author,
      authorAvatar: user.avatar || '',
    }));
  }, [user]);

  const contentInputRef = useRef(null);
  const recordingTimerRef = useRef(null);
  const recordTimeRef = useRef(recordTime);
  const createNewNoteRef = useRef(null);
  const saveNoteRef = useRef(null);
  const stopRecordingRef = useRef(null);
  const stopSpeechRecognitionRef = useRef(null);
  // 卸载清理只允许在真正卸载时执行：依赖渲染值会让每次输入都触发一次保存/停录音（NA-CARD-01）。
  const latestCardRef = useRef({ noteId, title, content, isRecording, isListening });
  latestCardRef.current = { noteId, title, content, isRecording, isListening };

  recordTimeRef.current = recordTime;

  // 添加键盘状态监听
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  // 缓存语音按钮文本，减少重新渲染
  const voiceButtonText = useMemo(() => {
    if (isRecording) {
      // 只在录音状态下显示时间，避免频繁更新
      return recordTime || '录音中...';
    } else if (isListening) {
      return '识别中...';
    } else {
      return '语音';
    }
  }, [isRecording, isListening, recordTime]);

  // 缓存语音按钮图标名称
  const voiceButtonIcon = useMemo(() => {
    if (isRecording) {
      return 'stop';
    } else if (isListening) {
      return 'hearing';
    } else {
      return 'keyboard-voice';
    }
  }, [isRecording, isListening]);

  // 初始化音频服务
  useEffect(() => {
    let isMounted = true;

    // 添加音频事件监听器
    const recordingProgressListener = (data) => {
      if (isMounted && data.formattedTime !== recordTimeRef.current) {
        // 使用 requestAnimationFrame 来节流更新，减少闪烁
        requestAnimationFrame(() => {
          if (isMounted) {
            setRecordTime(data.formattedTime);
          }
        });
      }
    };

    const speechPartialResultsListener = (e) => {
      if (
        isMounted &&
        !isVoicePausedRef.current &&
        e.value &&
        e.value.length > 0
      ) {
        const partialResult = e.value[0];
        setPartialText(partialResult);
      }
    };

    const speechResultsListener = (e) => {
      if (isMounted && e.value && e.value.length > 0) {
        if (isVoicePausedRef.current) {
          // 暂停期间不把识别结果写入正文；原生引擎产完最终结果即结束，
          // 这里同步回到未监听状态，避免 UI 停在「已暂停」但引擎已停。
          setPartialText('');
          setIsListening(false);
          isVoicePausedRef.current = false;
          setIsVoicePaused(false);
          return;
        }
        const finalText = e.value[0];
        setRecognizedText(finalText);

        // 实时写入文件内容
        const textToInsert = `${finalText} `;
        setContent(prev => prev + textToInsert);

        setPartialText(''); // 清除部分结果
        setIsListening(false);
      }
    };

    const speechErrorListener = (e) => {
      if (isMounted) {
        console.error('语音识别错误:', e);
        setIsListening(false);
        setPartialText('');
        Alert.alert('语音识别失败', '请重试或检查网络连接');
      }
    };

    // 注册监听器
    nativeAudioService.addListener('recordingProgress', recordingProgressListener);
    nativeAudioService.addListener('speechPartialResults', speechPartialResultsListener);
    nativeAudioService.addListener('speechResults', speechResultsListener);
    nativeAudioService.addListener('speechError', speechErrorListener);

    return () => {
      isMounted = false;
      // 清理监听器
      nativeAudioService.removeListener('recordingProgress', recordingProgressListener);
      nativeAudioService.removeListener('speechPartialResults', speechPartialResultsListener);
      nativeAudioService.removeListener('speechResults', speechResultsListener);
      nativeAudioService.removeListener('speechError', speechErrorListener);
      // 清理资源
      nativeAudioService.destroy();
    };
  }, []); // 移除 recordTime 依赖项，避免频繁重新注册监听器

  // 组件加载时恢复笔记数据
  useEffect(() => {
    let isMounted = true;

    const loadNote = async () => {
      try {
        if (noteId) {
          console.log('CardNoteScreen: 尝试加载现有笔记:', noteId);

          // 尝试从离线存储加载笔记
          const realm = await realmService.getRealm();
          const existingNote = realm.objectForPrimaryKey('Note', noteId);

          if (isMounted && existingNote) {
            console.log('CardNoteScreen: 找到现有笔记:', existingNote.title);
            setTitle(existingNote.title || initialTitle);
            setContent(existingNote.content || initialContent);
            setWordCount(existingNote.word_count || 0);
            setNoteCreated(true); // 标记笔记已存在
            setSavedNoteId(noteId);
            setIsPinned(Boolean(existingNote.is_pinned));

            // 恢复卡片样式和数据
            if (existingNote.cardStyle) {
              setCardStyle(existingNote.cardStyle);
            }
            if (existingNote.cardData) {
              try {
                const parsedCardData = JSON.parse(existingNote.cardData);
                setCardData(parsedCardData);
              } catch (e) {
                console.error('解析卡片数据失败:', e);
              }
            }

            // 恢复其他状态
            if (existingNote.audioFiles) {
              setAudioFiles(parseAudioFiles(existingNote.audioFiles));
            }

            console.log('CardNoteScreen: 笔记数据恢复完成');
          } else if (isMounted) {
            console.log('CardNoteScreen: 未找到笔记:', noteId);
            // 如果找不到笔记，检查是否应该创建新的
            if (route.params?.createNew || route.params?.isNew) {
              console.log('CardNoteScreen: 明确要求创建新笔记');
              await createNewNoteRef.current();
            } else {
              console.log('CardNoteScreen: 未明确要求创建新笔记，保持空白状态');
              // 保持初始状态，不创建新笔记
            }
          }
        } else if (isMounted) {
          console.log('CardNoteScreen: 没有noteId，检查是否需要创建新笔记');
          // 只有在明确指定创建新笔记时才创建
          if (route.params?.createNew || route.params?.isNew) {
            console.log('CardNoteScreen: 明确要求创建新笔记');
            await createNewNoteRef.current();
          } else {
            console.log('CardNoteScreen: 未明确要求创建新笔记，保持空白状态');
            // 保持初始状态，不创建新笔记
          }
        }
      } catch (error) {
        console.error('CardNoteScreen: 加载笔记失败:', error);
        // 即使加载失败，也不自动创建新笔记
        if (isMounted) {
          if (networkErrorService.isNetworkError(error)) {
            networkErrorService.handleApiError(error, {
              context: '加载笔记',
              customMessage: '网络连接失败，无法加载笔记',
            });
          } else {
            Alert.alert('错误', '加载笔记失败，请重试');
          }
        }
      }
    };

    loadNote();

    return () => {
      isMounted = false;
    };
  }, [noteId, initialTitle, initialContent, route.params?.createNew, route.params?.isNew]);

  // 记录「最近访问」（WS-U）：单独成 effect，依赖 route.params 本身，
  // 避免污染上面的加载 effect 依赖；createNew/isNew（新建流程）由守卫跳过，
  // 内部只在 Note 存在时单字段写入、失败只 warn，不 await、不阻塞加载。
  useEffect(() => {
    markNoteOpenedFromParams(route.params);
  }, [route.params]);

  // 监听键盘状态（RISK-NAV-002）：keyboardVisible 是真实的 UI 状态，
  // 除驱动 KeyboardAvoidingView 外，也对外暴露稳定锚点供设备回归。
  useEffect(() => {
    const keyboardDidShowListener = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
    });
    const keyboardDidHideListener = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardVisible(false);
    });

    return () => {
      keyboardDidShowListener?.remove();
      keyboardDidHideListener?.remove();
    };
  }, []);

  // 创建新笔记
  const createNewNote = async () => {
    try {
      // 检查是否已经创建过笔记，避免重复创建
      if (noteCreated) {
        console.log('CardNoteScreen: 笔记已创建，跳过重复创建');
        return;
      }

      // 使用UUID v4生成一个安全的、唯一的ID
      const newNoteId = noteId || uuid.v4();
      console.log('CardNoteScreen: 创建新笔记，ID:', newNoteId, '使用传入ID:', !!noteId, '传入ID:', noteId);

      // owner 与读取侧（getNotes 的 LOCAL_NOTES_QUERY）同一口径：
      // 以前写 user?._id（登录上下文为 user.id，恒为 undefined）会落成
      // 'anonymous_user'，新建卡片在列表里不可见（AUD-A-001）。
      const ownerId = await resolveLocalOwnerId();

      const newNote = {
        _id: newNoteId, // 使用字符串，Realm 会自动转换为 ObjectId
        id: newNoteId,
        title: title || initialTitle || '新建笔记',
        content: initialContent || '',
        type: 'card',
        noteType: 'card',
        file_type: 'card',
        created_at: new Date(),
        updated_at: new Date(),
        word_count: 0,
        is_deleted: false,
        is_synced: false,
        is_offline: true,
        user_id: ownerId,
        cardStyle,
        cardData: JSON.stringify(cardData),
        audioFiles: serializeAudioFiles(audioFiles),
        // 添加文件URI用于识别
        file_uri: `card://${newNoteId}`,
        uri: `card://${newNoteId}`,
      };

      // NA-CARD-07：创建也走 notesApi 统一写路径（owner、OfflineQueue、上行、索引）。
      const created = await notesApi.createNote(newNote);
      const savedNote = created && created.data ? created.data : created;

      if (savedNote) {
        // 更新Redux store（使用落库后的记录，而不是仅内存对象）
        if (dispatch) {
          dispatch(addNote(savedNote));
        }

        console.log('CardNoteScreen: 新笔记创建成功', {
          id: newNoteId,
          title: newNote.title,
          contentLength: newNote.content?.length || 0,
        });

        // 更新本地状态
        setTitle(newNote.title);
        setContent(newNote.content);
        setWordCount(newNote.word_count);
        setNoteCreated(true); // 标记笔记已创建
        setSavedNoteId(newNoteId);

        // 重要：更新noteId，确保后续保存使用正确的ID
        // 由于noteId是从route.params来的，我们需要通过navigation.setParams来更新
        if (navigation && navigation.setParams) {
          navigation.setParams({ noteId: newNoteId });
        }
      } else {
        console.error('CardNoteScreen: notesApi.createNote 未返回笔记');
        throw new Error('保存新笔记失败：未能创建笔记');
      }

    } catch (error) {
      console.error('CardNoteScreen: 创建新笔记失败:', error);
      throw error;
    }
  };

  createNewNoteRef.current = createNewNote;

  useEffect(() => {
    // 计算字数；自动保存由 useAutoSaveTimer 负责。
    const count = content.replace(/\s/g, '').length;
    setWordCount(count);
  }, [content]);

  // 添加到文件历史（进入页面或标题变化时）
  useEffect(() => {
    let isMounted = true;

    try {
      const fileHistoryService = require('../../services/fileHistoryService').default;
      const effectiveTitle = (title || initialTitle || '卡片笔记').trim();
      if (isMounted && (noteId || effectiveTitle) && effectiveTitle && fileHistoryService && fileHistoryService.addFile) {
        console.log('CardNoteScreen: 添加到文件历史记录:', { noteId, effectiveTitle });
        fileHistoryService.addFile({
          uri: noteId || effectiveTitle,
          title: effectiveTitle,
          type: 'card',
          noteType: 'card',
          fileName: title || initialTitle || '新建笔记',
          noteId: noteId,
        });
      } else {
        console.log('CardNoteScreen: 跳过添加到文件历史记录:', {
          isMounted,
          noteId,
          effectiveTitle,
          hasFileHistoryService: !!fileHistoryService,
          hasAddFile: !!(fileHistoryService && fileHistoryService.addFile),
        });
      }
    } catch (e) {
      console.error('CardNoteScreen: 添加到文件历史记录失败:', e);
    }

    return () => {
      isMounted = false;
    };
  }, [noteId, title, initialTitle]);

  // ✅ 监听屏幕焦点变化，失焦时保存数据
  useEffect(() => {
    const unsubscribeFocus = navigation.addListener('focus', () => {
      console.log('[CardNoteScreen] 屏幕获得焦点');
    });

    const unsubscribeBlur = navigation.addListener('blur', () => {
      console.log('[CardNoteScreen] 屏幕失去焦点，保存数据...');
      // 失焦时保存数据
      if (noteId && (title.trim() || content.trim())) {
        saveNoteRef.current().catch(err => console.error('[CardNoteScreen] 失焦保存失败:', err));
      }
    });

    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation, noteId, title, content]);

  // 组件卸载时的清理函数：只在卸载时执行（空依赖），最新值从 ref 读取。
  useEffect(() => {
    return () => {
      const latest = latestCardRef.current;
      // 清理所有定时器（自动保存定时器由 useAutoSaveTimer 卸载清理）
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }

      // 停止录音和语音识别
      if (latest.isRecording) {
        stopRecordingRef.current?.();
      }
      if (latest.isListening) {
        stopSpeechRecognitionRef.current?.();
      }

      // ✅ 组件卸载时保存 - 只有在有noteId且有内容时才保存
      console.log('[CardNoteScreen] 组件卸载，保存数据...');
      if (latest.noteId && (latest.title.trim() || latest.content.trim())) {
        Promise.resolve(saveNoteRef.current?.()).catch(err =>
          console.warn('[CardNoteScreen] 组件卸载时保存笔记失败:', err),
        );
      }
    };
  }, []);


  // 新增：处理图片选择
  const handleChooseImage = (imageField = 'image') => {
    const options = {
      title: '选择图片',
      storageOptions: {
        skipBackup: true,
        path: 'images',
      },
    };

    ImagePicker.launchImageLibrary(options, async (response) => {
      if (response.didCancel) {
        console.log('用户取消了图片选择');
      } else if (response.error) {
        console.log('ImagePicker 错误: ', response.error);
        Alert.alert('错误', '选择图片失败');
      } else if (response.assets && response.assets.length > 0) {
        // NA-CARD-10：图片选择器给的是临时 URI，必须复制到应用目录，
        // 否则系统清理临时目录后卡片图片会失效。
        try {
          const dir = `${RNFS.DocumentDirectoryPath}/card_images`;
          if (!(await RNFS.exists(dir))) {
            await RNFS.mkdir(dir);
          }
          const sourceUri = response.assets[0].uri;
          const extMatch = sourceUri.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
          const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
          const dest = `${dir}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
          await RNFS.copyFile(sourceUri, dest);
          setCardData(prev => ({ ...prev, [imageField]: `file://${dest}` }));
        } catch (copyError) {
          console.error('[CardNoteScreen] 图片持久化失败:', copyError);
          Alert.alert('图片保存失败', '无法把图片复制到应用目录，请重试。');
        }
      }
    });
  };

  // 新增：切换卡片样式
  const handleStyleChange = (style) => {
    setCardStyle(style);
    setShowStylePicker(false);
  };

  const saveNote = async () => {
    try {
      // 如果没有实际内容，不保存（降低条件）
      if (content.trim().length === 0 && title.trim().length === 0) {
        return { success: true };
      }

      // 如果没有noteId，不保存，避免创建重复笔记
      const currentNoteId = noteId;
      if (!currentNoteId) {
        console.log('CardNoteScreen: 没有noteId，跳过保存，避免创建重复笔记');
        // NA-CARD-02：必须抛错，否则 SaveButton 会把「未保存」提示成成功。
        throw new Error('缺少笔记 ID，无法保存卡片笔记');
      }

      // 确保有标题
      const finalTitle = title.trim() || `卡片笔记_${new Date().getFullYear()}${(new Date().getMonth() + 1).toString().padStart(2,'0')}${new Date().getDate().toString().padStart(2,'0')}_${new Date().getHours().toString().padStart(2,'0')}${new Date().getMinutes().toString().padStart(2,'0')}`;

      const noteData = {
        _id: currentNoteId,
        id: currentNoteId,
        title: finalTitle,
        content,
        type: 'card',
        noteType: 'card', // 添加noteType字段
        file_type: 'card',
        cardStyle: cardStyle, // 新增：保存卡片样式
        cardData: JSON.stringify(cardData), // 新增：保存卡片数据
        created_at: new Date(),
        updated_at: new Date(),
        word_count: wordCount,
        is_deleted: false,
        is_synced: false,
        is_offline: true, // 标记为离线笔记
        user_id: null, // 由下面 resolveLocalOwnerId 统一解析
        // 确保有文件URI
        file_uri: `card://${currentNoteId}`,
        uri: `card://${currentNoteId}`,
      };

      noteData.audioFiles = serializeAudioFiles(audioFiles);
      noteData.updated_at = new Date();

      // NA-CARD-07：保存走 notesApi.updateNote（本地写入 + OfflineQueue + 上行 + 索引），
      // 不再直接 realm.write 绕过同步链路。
      const updated = await notesApi.updateNote(currentNoteId, noteData);
      const savedNote = updated && updated.data ? updated.data : updated;

      if (!savedNote) {
        console.error('CardNoteScreen: notesApi.updateNote 未返回笔记');
        throw new Error('保存失败：未能写入笔记');
      }

      // 使用保存后返回的笔记数据，确保ID字段一致
      const finalNote = {
        ...savedNote,
        id: savedNote.id || savedNote._id || currentNoteId,
        _id: savedNote._id || savedNote.id || currentNoteId,
        file_uri: savedNote.file_uri || `card://${savedNote.id || savedNote._id || currentNoteId}`,
        uri: savedNote.uri || `card://${savedNote.id || savedNote._id || currentNoteId}`,
        // 确保所有必要字段都是正确的类型
        type: 'card',
        noteType: 'card',
        file_type: 'card',
        title: finalTitle,
        content: content,
        word_count: wordCount,
        audioFiles: noteData.audioFiles,
        created_at: savedNote.created_at || new Date(),
        updated_at: new Date(),
        is_deleted: false,
        is_synced: false,
        is_offline: true,
        user_id: savedNote.user_id || null,
      };

      // Redux store 将通过监听 Realm 的变化来自动更新，此处不再需要手动 dispatch。

      // 如果noteId是新创建的，更新路由参数
      if (!noteId && currentNoteId) {
        if (navigation && navigation.setParams) {
          navigation.setParams({ noteId: currentNoteId });
        }
      }

      console.log('卡片笔记保存成功:', finalNote.id);
      console.log('保存的笔记数据:', {
        id: finalNote.id,
        title: finalNote.title,
        type: finalNote.type,
        noteType: finalNote.noteType,
        file_type: finalNote.file_type,
        contentLength: finalNote.content?.length || 0,
      });
      return { success: true, note: finalNote };
    } catch (error) {
      console.error('保存失败:', error.message);
      if (networkErrorService.isNetworkError(error)) {
        networkErrorService.handleApiError(error, {
          context: '保存笔记',
          customMessage: '网络连接失败，无法保存笔记',
        });
      }
      throw error;
    }
  };

  saveNoteRef.current = saveNote;

  const exitCardNote = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('Home');
    }
  };

  // NA-CARD-08：返回前先 await 保存；失败留在页面或明确选择退出。
  const handleCardBack = async () => {
    try {
      await saveNote();
    } catch (error) {
      console.warn('[CardNoteScreen] 返回保存失败:', error);
      Alert.alert(
        '保存失败',
        '卡片笔记尚未保存。可以留在页面重试，或仍然退出。',
        [
          { text: '留在页面', style: 'cancel' },
          { text: '仍然退出', style: 'destructive', onPress: exitCardNote },
        ],
      );
      return;
    }
    exitCardNote();
  };

  // 请求录音权限
  const requestRecordPermission = async () => {
    if (Platform.OS === 'android') {
      try {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          {
            title: '录音权限',
            message: '需要录音权限来使用语音功能',
            buttonNeutral: '稍后询问',
            buttonNegative: '取消',
            buttonPositive: '确定',
          }
        );
        return granted === PermissionsAndroid.RESULTS.GRANTED;
      } catch (err) {
        console.warn(err);
        return false;
      }
    }
    return true;
  };

  // 开始录音
  const startRecording = async () => {
    try {
      // NA-CARD-04：录音前必须请求权限；旧实现定义了 requestRecordPermission 却从未调用。
      const hasPermission = await requestRecordPermission();
      if (!hasPermission) {
        Alert.alert('无法录音', '请在系统设置中允许录音权限后重试');
        return;
      }

      const recordingPath = await nativeAudioService.startRecording({
        fileName: `card_note_${Date.now()}`,
      });

      setIsRecording(true);
      setRecordingDuration(0);
      setCurrentRecordingPath(recordingPath);

      // 开始计时 - 使用更高效的计时方式，减少更新频率
      let startTime = Date.now();
      const timer = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        // 使用 requestAnimationFrame 来节流更新
        requestAnimationFrame(() => {
          setRecordingDuration(elapsed);
        });
      }, 1000);

      // 保存计时器引用
      recordingTimerRef.current = timer;

      console.log('开始录音:', recordingPath);
    } catch (error) {
      console.error('开始录音失败:', error);
      Alert.alert('错误', '开始录音失败: ' + error.message);
    }
  };

  // 停止录音
  const stopRecording = async () => {
    try {
      // 清除计时器
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }

      const result = await nativeAudioService.stopRecording();
      setIsRecording(false);

      if (result && result.path) {
        // 创建音频文件对象
        const audioFile = {
          id: Date.now().toString(),
          path: result.path,
          duration: recordingDuration,
          timestamp: new Date().toLocaleString(),
          name: `录音_${new Date().toLocaleTimeString()}`,
        };
        setAudioFiles(prev => [...prev, audioFile]);

        Alert.alert(
          '录音完成',
          `录音时长: ${formatDuration(recordingDuration)}\n请选择操作`,
          [
            { text: '取消', style: 'cancel' },
            {
              text: '插入录音标记',
              onPress: () => {
                // NA-CARD-06：只插入不可点击的录音标记，不再写可点击播放的假链接；
                // 播放/删除在录音列表里完成。
                const audioReference = `\n\n[录音：${audioFile.name} · ${formatDuration(recordingDuration)}]\n\n`;
                setContent(prev => prev + audioReference);

                console.log('录音标记已插入到笔记中:', audioFile);
              },
            },
          ]
        );
      }
    } catch (error) {
      console.error('停止录音失败:', error);
      Alert.alert('错误', '停止录音失败');
      setIsRecording(false);
    }
  };

  stopRecordingRef.current = stopRecording;

  // 开始语音识别
  const startSpeechRecognition = async () => {
    try {
      setIsListening(true);
      setRecognizedText('');
      await nativeAudioService.startSpeechToText('zh-CN');
    } catch (error) {
      console.error('开始语音识别失败:', error);
      setIsListening(false);
      Alert.alert('错误', '开始语音识别失败: ' + error.message);
    }
  };

  // 停止语音识别
  const stopSpeechRecognition = async () => {
    try {
      await nativeAudioService.stopSpeechToText();
      setIsListening(false);
    } catch (error) {
      console.error('停止语音识别失败:', error);
      setIsListening(false);
    }
  };
  stopSpeechRecognitionRef.current = stopSpeechRecognition;

  // 播放录音文件
  const playAudio = async (filePath) => {
    try {
      await nativeAudioService.playAudio(filePath);
    } catch (error) {
      console.error('播放录音失败:', error);
      Alert.alert('错误', '播放录音失败: ' + error.message);
    }
  };

  // 暂停语音识别：原生层没有 pause API，这里阻止结果写入正文。
  const pauseVoiceRecognition = () => {
    isVoicePausedRef.current = true;
    setIsVoicePaused(true);
  };

  // 恢复语音识别
  const resumeVoiceRecognition = () => {
    isVoicePausedRef.current = false;
    setIsVoicePaused(false);
  };

  // 格式化录音时间
  const formatDuration = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // 删除重复的播放录音函数

  // 主语音按钮处理函数
  const handleVoiceAction = () => {
    // 立即隐藏键盘，确保语音按钮可见
    Keyboard.dismiss();

    // 添加一个小延迟，确保键盘完全隐藏
    setTimeout(() => {
      Alert.alert(
        '语音功能',
        '请选择语音功能类型',
        [
          {
            text: '录音',
            onPress: () => {
              if (isRecording) {
                stopRecording();
              } else {
                startRecording();
              }
            },
          },
          {
            text: '语音转文字',
            onPress: () => {
              if (isListening) {
                if (isVoicePaused) {
                  resumeVoiceRecognition();
                } else {
                  Alert.alert(
                    '语音识别中',
                    '请选择操作',
                    [
                      {
                        text: '暂停',
                        onPress: pauseVoiceRecognition,
                      },
                      {
                        text: '停止',
                        onPress: stopSpeechRecognition,
                        style: 'destructive',
                      },
                      { text: '取消', style: 'cancel' },
                    ]
                  );
                }
              } else {
                startSpeechRecognition();
              }
            },
          },
          { text: '取消', style: 'cancel' },
        ]
      );
    }, 100);
  };











  // 新增：渲染卡片预览
  const renderCardPreview = () => {
    const data = {
      ...cardData,
      title: title,
      content: content,
    };

    switch (cardStyle) {
      case 'xiaohongshu':
        return <XiaohongshuCard data={data} />;
      case 'douyin':
        return <DouyinCard data={data} />;
      case 'zhihu':
        return <ZhihuCard data={data} />;
      default:
        return null; // 默认样式不预览
    }
  };

  // 新增：渲染工具栏
  const handleTogglePin = async () => {
    if (!savedNoteId) {
      Alert.alert('请先保存', '笔记保存后才能置顶');
      return;
    }
    const next = !isPinned;
    try {
      await notesApi.updateNote(savedNoteId, {is_pinned: next});
      setIsPinned(next);
      showToast.success(next ? '已置顶' : '已取消置顶');
    } catch (error) {
      showToast.error(`置顶失败：${error?.message || '未知错误'}`);
    }
  };

  const handleOpenOrganization = async () => {
    if (!savedNoteId) {
      Alert.alert('请先保存', '笔记保存后才能添加标签与分类');
      return;
    }
    let initial = {
      tags: [],
      categoryId: null,
      isPublic: false,
      isEncrypted: false,
    };
    try {
      const realm = await realmService.getRealm();
      const existingNote = realm.objectForPrimaryKey('Note', savedNoteId);
      if (existingNote) {
        initial = {
          tags: existingNote.tags ? Array.from(existingNote.tags) : [],
          categoryId: existingNote.category_id || null,
          isPublic: Boolean(existingNote.is_public),
          isEncrypted: Boolean(existingNote.is_encrypted),
        };
      }
    } catch (error) {
      console.warn('CardNoteScreen: 读取标签/分类失败', error);
    }
    setOrganizationInitial(initial);
    setShowOrganization(true);
  };

  // NA-CARD-12：为卡片笔记创建提醒。后端 from-note 按服务端 Note UUID 查笔记，
  // 因此与文本编辑器一致，先确保上行；离线或失败时明确提示，不进入创建页。
  const handleOpenReminder = async () => {
    if (!savedNoteId) {
      Alert.alert('请先保存', '笔记保存后才能创建提醒');
      return;
    }
    try {
      const prepared = await ensureNoteUploaded(savedNoteId);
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
        noteTitle: title || '未命名笔记',
      });
    } catch (error) {
      Alert.alert('无法创建提醒', error?.message || '同步笔记失败，请稍后重试');
    }
  };

  const handleDeleteAudio = audio => {
    const index = audioFiles.findIndex(item => item === audio);
    if (index < 0) {
      return;
    }
    Alert.alert('删除录音', `确定删除「${audio?.name || '这段录音'}」吗？`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          const next = audioFiles.filter((_, itemIndex) => itemIndex !== index);
          setAudioFiles(next);
          try {
            if (audio?.path) {
              await RNFS.unlink(audio.path);
            }
          } catch (error) {
            console.warn('CardNoteScreen: 删除录音文件失败', error);
          }
          if (!savedNoteId) {
            return;
          }
          try {
            await notesApi.updateNote(savedNoteId, {
              audioFiles: serializeAudioFiles(next),
            });
            showToast.success('录音已删除');
          } catch (error) {
            showToast.error(`删除录音失败：${error?.message || '未知错误'}`);
          }
        },
      },
    ]);
  };

  const renderToolbar = () => {
    return (
      <View
        style={[
          styles.toolbar,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.border || 'rgba(0,0,0,0.1)',
          },
        ]}
      >
        <TouchableOpacity style={styles.toolButton} onPress={() => setShowStylePicker(true)} accessibilityRole="button" accessibilityLabel="选择卡片样式" testID="action.cardNote.tool.style">
          <Icon name="palette" size={20} color={colors.primary} />
          <Text style={[styles.toolButtonText, { color: colors.text }]}>样式</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.toolButton}
          onPress={handleTogglePin}
          accessibilityRole="button"
          accessibilityLabel={isPinned ? '取消置顶卡片笔记' : '置顶卡片笔记'}
          accessibilityState={{selected: isPinned}}
          testID="action.cardNote.tool.pin"
        >
          <Icon
            name="vertical-align-top"
            size={20}
            color={isPinned ? colors.primary : colors.textSecondary}
          />
          <Text style={[styles.toolButtonText, { color: colors.text }]}>
            {isPinned ? '已置顶' : '置顶'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.toolButton}
          onPress={handleOpenOrganization}
          accessibilityRole="button"
          accessibilityLabel="编辑卡片笔记的标签与分类"
          testID="action.cardNote.tool.organize"
        >
          <Icon name="label" size={20} color={colors.primary} />
          <Text style={[styles.toolButtonText, { color: colors.text }]}>标签</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.toolButton}
          onPress={handleOpenReminder}
          accessibilityRole="button"
          accessibilityLabel="为卡片笔记创建提醒"
          testID="action.cardNote.tool.reminder"
        >
          <Icon name="alarm" size={20} color={colors.primary} />
          <Text style={[styles.toolButtonText, { color: colors.text }]}>提醒</Text>
        </TouchableOpacity>

        {(cardStyle === 'xiaohongshu' || cardStyle === 'zhihu') && (
          <TouchableOpacity style={styles.toolButton} onPress={() => handleChooseImage('image')} accessibilityRole="button" accessibilityLabel="添加图片" testID="action.cardNote.tool.image">
            <Icon name="image" size={20} color={colors.primary} />
            <Text style={[styles.toolButtonText, { color: colors.text }]}>图片</Text>
          </TouchableOpacity>
        )}

        {cardStyle === 'douyin' && (
          <TouchableOpacity style={styles.toolButton} onPress={() => handleChooseImage('cover')} accessibilityRole="button" accessibilityLabel="选择封面" testID="action.cardNote.tool.cover">
            <Icon name="videocam" size={20} color={colors.primary} />
            <Text style={[styles.toolButtonText, { color: colors.text }]}>封面</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  // 页面状态锚点：仅由既有状态变量派生，不引入新的状态
  const editorState = isRecording ? 'recording' : (isListening ? 'listening' : 'idle');

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]} testID="screen.cardNote">
      {/* 状态锚点：零尺寸载体，不参与布局 */}
      <View testID={`state.cardNote.state.${editorState}`} />
      <View testID={`state.cardNote.stylePicker.visibility.${showStylePicker ? 'visible' : 'hidden'}`} />
      <View testID={`state.cardNote.cardStyle.${cardStyle}`} />
      <View testID={`state.cardNote.audio.visibility.${audioFiles.length > 0 ? 'visible' : 'hidden'}`} />
      <View testID={`state.cardNote.voicePaused.visibility.${isVoicePaused ? 'visible' : 'hidden'}`} />
      <View testID={`state.cardNote.noteCreated.${noteCreated ? 'created' : 'none'}`} />
      <View testID={`state.cardNote.keyboard.visibility.${keyboardVisible ? 'visible' : 'hidden'}`} />
      <KeyboardAvoidingView
        style={styles.keyboardAvoidingView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 80}
        enabled={true}
      >
        <ViewerLayout
          colors={colors}
          title={title}
          noteId={noteId}
          navigation={navigation}
          showHistoryNavigation={true}
          historyNavigationHeight={25}
          contentStyle={{ paddingTop: 0, marginTop: -8 }}
          onBack={handleCardBack}
          showToolbar={true}
          // NA-CARD-09：卡片笔记没有画布工具，禁用外部工具栏，
          // 避免 ViewerLayout 回退到空 toolbarProps 的假画布工具栏。
          showExternalToolbar={false}
          headerLeft={
            /* BackButton 位于禁改的公共组件内，锚点挂在布局等价的宿主 View 上 */
            <View testID="action.cardNote.back" pointerEvents="box-none">
              <BackButton
                onPress={handleCardBack}
                color={colors.primary}
                background={colors.primary + '20'}
              />
            </View>
          }
          headerRight={
            <View style={styles.headerRight}>
              {/* SaveButton 位于禁改的公共组件内，锚点挂在布局等价的宿主 View 上 */}
              <View testID="action.cardNote.save" pointerEvents="box-none">
                <SaveButton
                  onSave={saveNote}
                  text="保存"
                  showSuccessToast={true}
                  showErrorAlert={true}
                  style={[styles.saveButton, { backgroundColor: colors.primary }]}
                />
              </View>
              <Text style={[styles.wordCount, { color: colors.onSurface }]}>
                {wordCount}字
              </Text>
            </View>
          }
        >
          <View style={styles.content}>
            {/* 标题输入 */}
            <TextInput
              style={[styles.titleInput, {
                color: colors.onSurface,
                borderBottomColor: colors.outline,
              }]}
              value={title}
              onChangeText={setTitle}
              placeholder="输入标题..."
              placeholderTextColor={colors.onSurfaceVariant}
              fontSize={20}
              fontWeight="bold"
              multiline={false}
              returnKeyType="next"
              onSubmitEditing={() => contentInputRef.current?.focus()}
              accessibilityLabel="笔记标题"
              testID="input.cardNote.title"
            />

            {/* 工具栏 */}
            {renderToolbar()}

            {/* 卡片预览 */}
            {cardStyle !== 'default' && (
              <View style={styles.cardPreviewContainer}>
                {renderCardPreview()}
              </View>
            )}

            {/* 内容输入 */}
            <ScrollView style={styles.contentScroll} showsVerticalScrollIndicator={false}>
              <TextInput
                ref={contentInputRef}
                value={content}
                onChangeText={setContent}
                placeholder="开始输入内容..."
                placeholderTextColor={colors.onSurfaceVariant}
                style={[styles.contentInput, {
                  color: colors.onSurface,
                  backgroundColor: colors.surface,
                  borderColor: colors.outline,
                }]}
                multiline
                textAlignVertical="top"
                accessibilityLabel="笔记正文"
                testID="input.cardNote.content"
              />

              {/* 音频播放提示 */}
              {audioFiles.length > 0 && (
                <TouchableOpacity
                  style={[styles.audioHint, { backgroundColor: colors.primaryContainer }]}
                  accessibilityRole="button"
                  accessibilityLabel={`管理录音文件，共 ${audioFiles.length} 个`}
                  testID="action.cardNote.audio.manage"
                  onPress={() => setShowAudioList(true)}
                >
                  <Icon name="music-note" size={16} color={colors.onPrimaryContainer} />
                  <Text style={[styles.audioHintText, { color: colors.onPrimaryContainer }]}>
                    {audioFiles.length} 个录音文件
                  </Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>

          {/* 语音识别状态显示 */}
          {isListening && (
            <View style={[styles.voiceRecognitionStatus, { backgroundColor: colors.surface, borderColor: colors.primary }]}>
              <View style={styles.voiceStatusHeader}>
                <Text style={[styles.voiceStatusTitle, { color: colors.primary }]}>
                  {isVoicePaused ? '语音识别已暂停' : '正在识别语音...'}
                </Text>
                <TouchableOpacity
                  style={styles.voiceCloseButton}
                  onPress={stopSpeechRecognition}
                  accessibilityRole="button"
                  accessibilityLabel="关闭语音识别"
                  testID="action.cardNote.voice.close"
                >
                  <Icon name="close" size={16} color={colors.onSurfaceVariant} />
                </TouchableOpacity>
              </View>

              {/* 实时显示识别结果 */}
              {partialText && !isVoicePaused && (
                <View style={styles.partialTextContainer}>
                  <Text style={[styles.partialText, { color: colors.onSurfaceVariant }]}>
                    {partialText}
                  </Text>
                </View>
              )}

              {/* 控制按钮 */}
              <View style={styles.voiceControlButtons}>
                <TouchableOpacity
                  style={[styles.voiceControlButton, { backgroundColor: isVoicePaused ? colors.primary : colors.outline }]}
                  onPress={isVoicePaused ? resumeVoiceRecognition : pauseVoiceRecognition}
                  accessibilityRole="button"
                  accessibilityLabel={isVoicePaused ? '继续语音识别' : '暂停语音识别'}
                  testID="action.cardNote.voice.pauseToggle"
                >
                  <Icon
                    name={isVoicePaused ? 'play-arrow' : 'pause'}
                    size={16}
                    color={isVoicePaused ? colors.onPrimary : colors.onSurfaceVariant}
                  />
                  <Text style={[styles.voiceControlText, {
                    color: isVoicePaused ? colors.onPrimary : colors.onSurfaceVariant,
                  }]}>
                    {isVoicePaused ? '继续' : '暂停'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.voiceControlButton, { backgroundColor: colors.error }]}
                  onPress={stopSpeechRecognition}
                  accessibilityRole="button"
                  accessibilityLabel="停止语音识别"
                  testID="action.cardNote.voice.stop"
                >
                  <Icon name="stop" size={16} color={colors.onError} />
                  <Text style={[styles.voiceControlText, { color: colors.onError }]}>
                    停止
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </ViewerLayout>
      </KeyboardAvoidingView>

      {/* 样式选择器模态框 */}
      {showStylePicker && (
        <View style={styles.modalOverlay} testID="overlay.cardNote.stylePicker">
          <View style={[styles.stylePickerModal, { backgroundColor: colors.surface }]} testID="modal.cardNote.stylePicker">
            <Text style={[styles.modalTitle, { color: colors.text }]}>选择卡片样式</Text>

            <TouchableOpacity
              style={[
                styles.styleOption,
                cardStyle === 'default' && styles.styleOptionActive,
                cardStyle === 'default' && { borderColor: colors.primary },
              ]}
              onPress={() => handleStyleChange('default')}
              accessibilityRole="button"
              accessibilityLabel="默认样式"
              accessibilityState={{ selected: cardStyle === 'default' }}
              testID="option.cardNote.style.default"
            >
              <Icon name="note" size={24} color={colors.primary} />
              <Text style={[styles.styleOptionText, { color: colors.text }]}>默认样式</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.styleOption,
                cardStyle === 'xiaohongshu' && styles.styleOptionActive,
                cardStyle === 'xiaohongshu' && { borderColor: colors.primary },
              ]}
              onPress={() => handleStyleChange('xiaohongshu')}
              accessibilityRole="button"
              accessibilityLabel="小红书风格"
              accessibilityState={{ selected: cardStyle === 'xiaohongshu' }}
              testID="option.cardNote.style.xiaohongshu"
            >
              <Icon name="photo-library" size={24} color="#FF2442" />
              <Text style={[styles.styleOptionText, { color: colors.text }]}>小红书风格</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.styleOption,
                cardStyle === 'douyin' && styles.styleOptionActive,
                cardStyle === 'douyin' && { borderColor: colors.primary },
              ]}
              onPress={() => handleStyleChange('douyin')}
              accessibilityRole="button"
              accessibilityLabel="抖音风格"
              accessibilityState={{ selected: cardStyle === 'douyin' }}
              testID="option.cardNote.style.douyin"
            >
              <Icon name="video-library" size={24} color={colors.text} />
              <Text style={[styles.styleOptionText, { color: colors.text }]}>抖音风格</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.styleOption,
                cardStyle === 'zhihu' && styles.styleOptionActive,
                cardStyle === 'zhihu' && { borderColor: colors.primary },
              ]}
              onPress={() => handleStyleChange('zhihu')}
              accessibilityRole="button"
              accessibilityLabel="知乎风格"
              accessibilityState={{ selected: cardStyle === 'zhihu' }}
              testID="option.cardNote.style.zhihu"
            >
              <Icon name="question-answer" size={24} color="#0084FF" />
              <Text style={[styles.styleOptionText, { color: colors.text }]}>知乎风格</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.modalCloseButton, { backgroundColor: colors.primary }]}
              onPress={() => setShowStylePicker(false)}
              accessibilityRole="button"
              accessibilityLabel="关闭样式选择器"
              testID="action.cardNote.stylePicker.close"
            >
              <Text style={[styles.modalCloseButtonText, { color: colors.onPrimary }]}>关闭</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* NA-CARD-11：录音列表（播放/删除） */}
      {showAudioList ? (
        <View style={styles.modalOverlay} testID="overlay.cardNote.audioList">
          <View
            style={[styles.stylePickerModal, {backgroundColor: colors.surface}]}
            testID="modal.cardNote.audioList"
          >
            <Text style={[styles.modalTitle, {color: colors.text}]}>录音文件</Text>
            <ScrollView style={styles.audioListScroll}>
              {audioFiles.map((audio, index) => (
                <View
                  key={audio?.id || String(index)}
                  style={styles.audioListRow}
                >
                  <TouchableOpacity
                    style={styles.audioListMain}
                    onPress={() => playAudio(audio?.path)}
                    accessibilityRole="button"
                    accessibilityLabel={`播放录音 ${audio?.name || index + 1}`}
                    testID={`action.cardNote.audio.play.${audio?.id || index}`}
                  >
                    <Icon name="play-circle-outline" size={24} color={colors.primary} />
                    <View style={styles.audioListText}>
                      <Text
                        style={[styles.styleOptionText, {color: colors.text}]}
                        numberOfLines={1}
                      >
                        {audio?.name || `录音 ${index + 1}`}
                      </Text>
                      <Text style={[styles.audioListMeta, {color: colors.textSecondary}]}>
                        {formatDuration(audio?.duration || 0)}
                        {audio?.timestamp ? ` · ${audio.timestamp}` : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.audioDeleteButton}
                    onPress={() => handleDeleteAudio(audio)}
                    accessibilityRole="button"
                    accessibilityLabel={`删除录音 ${audio?.name || index + 1}`}
                    testID={`action.cardNote.audio.delete.${audio?.id || index}`}
                  >
                    <Icon name="delete-outline" size={22} color={colors.error} />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
            <TouchableOpacity
              style={[styles.modalCloseButton, {backgroundColor: colors.primary}]}
              onPress={() => setShowAudioList(false)}
              accessibilityRole="button"
              accessibilityLabel="关闭录音列表"
              testID="action.cardNote.audio.close"
            >
              <Text style={[styles.modalCloseButtonText, {color: colors.onPrimary}]}>
                关闭
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* NA-CARD-12：与文本编辑器共用标签/分类面板 */}
      {showOrganization ? (
        <NoteOrganizationModal
          visible
          noteId={savedNoteId}
          initialTags={organizationInitial.tags}
          initialCategoryId={organizationInitial.categoryId}
          initialIsPublic={organizationInitial.isPublic}
          initialIsEncrypted={organizationInitial.isEncrypted}
          onClose={() => setShowOrganization(false)}
          onSaved={() => {
            showToast.success('标签与分类已保存');
          }}
        />
      ) : null}

      {/* 右下角语音按钮 - 使用绝对定位，确保不受键盘影响 */}
      <TouchableOpacity
        style={[
          styles.voiceButton,
          {
            backgroundColor: isRecording ? colors.error : (isListening ? colors.secondary : colors.primary),
            // 确保按钮位置固定，不受键盘影响
            bottom: 30,
            right: 20,
            position: 'absolute',
            zIndex: 9999,
          },
        ]}
        onPress={handleVoiceAction}
        activeOpacity={0.8}
        testID="action.cardNote.voice.toggle"
      >
        <Icon
          name={voiceButtonIcon}
          size={16}
          color={colors.onPrimary}
        />
        <Text style={[styles.voiceButtonText, { color: colors.onPrimary }]} numberOfLines={1}>
          {voiceButtonText}
        </Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    // 确保容器支持绝对定位
    position: 'relative',
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  content: {
    flex: 1,
    padding: 20,
    paddingTop: 0, // 完全移除顶部间距，使内容紧贴文件历史导航
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  saveButton: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    marginRight: 4,
    minHeight: 44,
    minWidth: 64,
    justifyContent: 'center',
    alignItems: 'center',
  },
  wordCount: {
    fontSize: 11,
    opacity: 0.8,
    fontWeight: '500',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.05)',
  },
  titleInput: {
    fontSize: 24,
    fontWeight: 'bold',
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 2,
    marginBottom: 8,
    marginTop: 8,
    borderRadius: 8,
  },
  contentScroll: {
    flex: 1,
    marginTop: 0,
  },
  contentInput: {
    fontSize: 17,
    lineHeight: 26,
    textAlignVertical: 'top',
    paddingVertical: 16,
    paddingHorizontal: 0,
    minHeight: 400,
    fontFamily: Platform.OS === 'ios' ? 'SF Pro Text' : 'Roboto',
  },
  voiceButton: {
    // 移除position: 'absolute'，因为我们在内联样式中设置
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    minWidth: 80,
    minHeight: 44,
    justifyContent: 'center',
    // 添加稳定性样式，减少布局抖动
    backfaceVisibility: 'hidden',
  },
  voiceButtonText: {
    fontSize: 14,
    fontWeight: '600',
    // 添加稳定性样式，减少文本抖动
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  recognitionStatus: {
    position: 'absolute',
    bottom: 100,
    left: 20,
    right: 20,
    padding: 16,
    borderRadius: 12,
    elevation: 5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  recognitionText: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 8,
  },
  recognizedText: {
    fontSize: 14,
    textAlign: 'center',
    fontStyle: 'italic',
  },
  audioHint: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    marginTop: 8,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  audioHintText: {
    fontSize: 12,
    marginLeft: 4,
    fontWeight: '500',
  },
  simpleRecognitionStatus: {
    position: 'absolute',
    bottom: 80,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  simpleRecognitionText: {
    fontSize: 14,
    fontWeight: '500',
  },
  voiceRecognitionStatus: {
    position: 'absolute',
    bottom: 80,
    left: 20,
    right: 20,
    padding: 20,
    borderRadius: 16,
    borderWidth: 2,
    // 背景与边框由调用方按主题注入，避免暗色模式回落成不透明白底
  },
  voiceStatusHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  voiceStatusTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  voiceCloseButton: {
    padding: 4,
  },
  partialTextContainer: {
    backgroundColor: 'rgba(33, 150, 243, 0.08)',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
    minHeight: 44,
    borderWidth: 1,
    borderColor: 'rgba(33, 150, 243, 0.2)',
  },
  partialText: {
    fontSize: 14,
    fontStyle: 'italic',
  },
  voiceControlButtons: {
    flexDirection: 'row',
    gap: 16,
    marginTop: 4,
  },
  voiceControlButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    gap: 6,
    // 移除阴影，使用纯色背景
    borderWidth: 1.5,
  },
  voiceControlText: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 0.3,
  },

  // 新增样式
  toolbar: {
    flexDirection: 'row',
    padding: 12,
    borderTopWidth: 1,
  },
  toolButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 10,
  },
  toolButtonText: {
    marginLeft: 6,
    fontSize: 14,
    fontWeight: '500',
  },
  cardPreviewContainer: {
    padding: 12,
    alignItems: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  stylePickerModal: {
    width: '85%',
    padding: 20,
    borderRadius: 16,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 20,
    textAlign: 'center',
  },
  styleOption: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 15,
    borderRadius: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  styleOptionActive: {
    borderWidth: 2,
  },
  styleOptionText: {
    fontSize: 16,
    marginLeft: 15,
  },
  modalCloseButton: {
    marginTop: 15,
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
  },
  modalCloseButtonText: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  audioListScroll: {
    maxHeight: 320,
  },
  audioListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  audioListMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  audioListText: {
    flex: 1,
    marginLeft: 10,
  },
  audioListMeta: {
    marginTop: 2,
    fontSize: 12,
  },
  audioDeleteButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default CardNoteScreen;
