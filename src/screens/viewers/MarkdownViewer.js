import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, TextInput, AppState } from 'react-native';
import RNFS from 'react-native-fs';
import { useTheme } from '../../context/ThemeContext';
import ViewerLayout from '../../components/viewer/ViewerLayout';
import BookmarkPanel from '../../components/viewer/BookmarkPanel';
import DraggableImage from '../../components/viewer/DraggableImage';
import BackButton from '../../components/viewer/BackButton';
// 已移除 offlineStorageService 导入，现在直接使用 realmService
import realmService from '../../services/database/realmService';
import notesApi from '../../services/api/notesApi';
import LoadingIndicator, { LoadingMessages, ErrorIndicator } from '../../components/common/LoadingIndicator';
import SaveButton, { SaveUtils } from '../../components/common/SaveButton';
import AdvancedMarkdownPreview from '../../components/common/AdvancedMarkdownPreview';
import fileHistoryService from '../../services/fileHistoryService';
import { assignNoteWithPreviewMetadata } from '../../models/utils/notePreview';
// 「最近访问」记录（WS-U）：打开既有 Markdown 笔记时单字段写 last_opened_at
import { markNoteOpenedAt } from '../../services/offline/getNotes';

function MarkdownViewer({ route, navigation }) {
  const { uri, title = 'Markdown', noteId, fromFileHistory } = route.params || {};
  const { colors } = useTheme();

  const exitMarkdownViewer = () => {
    if (fromFileHistory) {
      navigation.navigate('Home');
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('Home');
    }
  };

  // 处理返回逻辑（NA-MDVIEW-08）：先等待保存；失败时留在页面或明确退出。
  const handleGoBack = async () => {
    try {
      if (contentRef.current !== lastSavedContentRef.current) {
        await saveLatestRef.current?.();
      }
    } catch (error) {
      console.warn('[MarkdownViewer] 返回保存失败:', error);
      Alert.alert(
        '保存失败',
        'Markdown 内容尚未保存。可以留在页面重试，或仍然退出。',
        [
          { text: '留在页面', style: 'cancel' },
          { text: '仍然退出', style: 'destructive', onPress: exitMarkdownViewer },
        ],
      );
      return;
    }
    exitMarkdownViewer();
  };
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState(false); // 默认编辑模式
  const [lastSavedContent, setLastSavedContent] = useState(''); // 记录上次保存的内容
  // AUD-A-008：重试必须真正重新执行加载 effect，而不是只清 error。
  const [reloadToken, setReloadToken] = useState(0);
  const [strokeColor, setStrokeColor] = useState('#000');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [bookmarkVisible, setBookmarkVisible] = useState(false);
  const [images, setImages] = useState([]); // {id, uri, x, y, z, scale}
  const [deselectTick, setDeselectTick] = useState(0);
  // NA-MDVIEW-07：查找/替换条。TextInput 不能内联高亮，命中时用受控 selection 选中文本。
  const [findVisible, setFindVisible] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findStatus, setFindStatus] = useState('');
  const findIndexRef = useRef(0);

  const scrollYRef = useRef(0);
  // NA-MDVIEW-05：书签位置 = 正文光标偏移。TextInput 没有 scrollTo，
  // 跳转时用受控 selection + focus 让输入框把光标滚入可视区。
  const inputRef = useRef(null);
  const selectionRef = useRef({ start: 0, end: 0 });
  const jumpOffsetRef = useRef(null);
  const [jumpSelection, setJumpSelection] = useState(null);

  const docId = noteId || uri || title;
  const debouncedAutoSave = useRef(null);
  // NA-MDVIEW-01：卸载/失焦回调只读 ref，不再把 content 放进 effect 依赖，
  // 避免每输入一个字就执行一次 cleanup 保存。
  const contentRef = useRef(content);
  const lastSavedContentRef = useRef(lastSavedContent);
  const saveLatestRef = useRef(null);
  const autoSaveLatestRef = useRef(null);

  useEffect(() => { contentRef.current = content; }, [content]);
  useEffect(() => { lastSavedContentRef.current = lastSavedContent; }, [lastSavedContent]);

  /** 没有 Note 的裸 Markdown：正文仍落在 StorageItem 回退副本。 */
  const writeMarkdownStorageItem = useCallback(async (value) => {
    if (!docId) {return;}
    const savedKey = `markdown_content_${docId}`;
    const realm = await realmService.getRealm();
    realm.write(() => {
      const existingItem = realm.objects('StorageItem').filtered(`key = "${savedKey}"`);
      if (existingItem.length > 0) {
        existingItem[0].value = value;
        existingItem[0].updated_at = new Date();
      } else {
        realm.create('StorageItem', {
          key: savedKey,
          value,
          createdAt: new Date(),
          updated_at: new Date(),
        });
      }
    });
  }, [docId]);

  // 保存到本地
  const saveToLocal = useCallback(async () => {
    const currentContent = contentRef.current;
    try {
      if (currentContent == null || !docId) {
        throw new Error('内容或文档ID无效');
      }

      // NA-MDVIEW-02/09：已有笔记统一写 Note.content；notesApi 负责预览元数据、
      // is_synced=false 与离线队列，避免同一正文在 Note / StorageItem 两份分叉。
      const realm = await realmService.getRealm();
      const existingNote = noteId ? realm.objectForPrimaryKey('Note', noteId) : null;
      if (existingNote) {
        await notesApi.updateNote(noteId, { content: currentContent });
      } else {
        await SaveUtils.saveMarkdownContent(docId, currentContent, realmService);
        await writeMarkdownStorageItem(currentContent);
      }

      lastSavedContentRef.current = currentContent;
      setLastSavedContent(currentContent);
      console.log('MarkdownViewer: 内容已手动保存');

      return { success: true };
    } catch (error) {
      console.error('MarkdownViewer: 手动保存失败:', error);
      throw error;
    }
  }, [docId, noteId, writeMarkdownStorageItem]);

  // 自动保存功能
  const autoSave = useCallback(async (newContent) => {
    try {
      // 如果内容没有变化，不保存
      if (newContent === lastSavedContentRef.current) {
        return;
      }

      const realm = await realmService.getRealm();
      const existingNote = noteId ? realm.objectForPrimaryKey('Note', noteId) : null;
      if (existingNote) {
        await notesApi.autoSaveNote(noteId, { content: newContent });
        // autoSaveNote 只标脏不入队；用固定 queueKey 覆盖同一条快照，
        // 让防抖自动保存的最终正文能被 /sync/notes/ 重放。
        await notesApi.markNotePendingSync(noteId, { queueKey: 'markdown_autosave' });
      } else {
        await writeMarkdownStorageItem(newContent);
      }
      lastSavedContentRef.current = newContent;
      setLastSavedContent(newContent);
      console.log('MarkdownViewer: 内容已自动保存');
    } catch (error) {
      console.warn('MarkdownViewer: 自动保存失败:', error);
    }
  }, [noteId, writeMarkdownStorageItem]);

  useEffect(() => { saveLatestRef.current = saveToLocal; }, [saveToLocal]);
  useEffect(() => { autoSaveLatestRef.current = autoSave; }, [autoSave]);

  // ✅ 监听屏幕焦点变化，失焦时保存数据
  useEffect(() => {
    const unsubscribeBlur = navigation.addListener('blur', () => {
      console.log('[MarkdownViewer] 屏幕失去焦点，保存数据...');
      // 失焦时保存数据；读 ref，避免每次输入重新订阅
      if (contentRef.current !== lastSavedContentRef.current) {
        saveLatestRef.current?.().catch(err => console.error('[MarkdownViewer] 失焦保存失败:', err));
      }
    });

    return () => {
      unsubscribeBlur();
    };
  }, [navigation]);

  // ✅ 组件卸载时保存数据（仅在真正卸载时执行一次，NA-MDVIEW-01）
  useEffect(() => {
    const debouncedAutoSaveRef = debouncedAutoSave;
    return () => {
      console.log('[MarkdownViewer] 组件卸载，保存数据...');
      if (debouncedAutoSaveRef.current) {
        clearTimeout(debouncedAutoSaveRef.current);
      }
      if (contentRef.current !== lastSavedContentRef.current) {
        saveLatestRef.current?.().catch(err => console.warn('[MarkdownViewer] 组件卸载时保存失败:', err));
      }
    };
  }, []);

  // ✅ 监听应用状态变化，应用进入后台时保存数据
  useEffect(() => {
    const handleAppStateChange = (nextAppState) => {
      if (nextAppState === 'background' && contentRef.current !== lastSavedContentRef.current) {
        console.log('[MarkdownViewer] 应用进入后台，立即保存数据...');
        try {
          autoSaveLatestRef.current?.(contentRef.current)?.catch?.(err => {
            console.error('[MarkdownViewer] 后台自动保存失败:', err);
          });
        } catch (err) {
          console.error('[MarkdownViewer] 后台保存失败:', err);
        }
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    console.log('MarkdownViewer: 组件挂载，开始加载内容');

    // 记录「最近访问」（WS-U）：route 提供 noteId 说明是从笔记入口打开的既有笔记；
    // markNoteOpenedAt 内部只在 Note 存在时单字段写入（裸文件打开/自动建档不会误记），
    // 不 await、失败只 warn，不影响内容加载。
    markNoteOpenedAt(noteId);

    // 添加到文件历史记录
    if (uri && title) {
      fileHistoryService.addFile({
        uri,
        title,
        type: 'markdown',
        fileName: title,
        noteId,
      });
    }

    (async () => {
      try {
        setIsLoading(true);

        // NA-MDVIEW-02：有 noteId 时以 Note.content 为唯一正文来源；
        // StorageItem 只作为没有笔记记录的历史回退副本。
        if (noteId) {
          try {
            const realm = await realmService.getRealm();
            const note = realm.objectForPrimaryKey('Note', noteId);
            if (note && typeof note.content === 'string' && note.content.trim()) {
              setContent(note.content);
              setLastSavedContent(note.content);
              return;
            }
          } catch (noteError) {
            console.warn('MarkdownViewer: 读取笔记正文失败:', noteError);
          }
        }

        // 1. 首先尝试加载保存的内容
        let loadedContent = null;
        try {
          console.log('MarkdownViewer: 尝试加载保存的内容...');
          const savedKey = `markdown_content_${docId}`;
          const backupKey = `markdown_${docId}`;

          // 尝试主要保存位置
          const realm = await realmService.getRealm();
          const item = realm.objects('StorageItem').filtered(`key = "${savedKey}"`);
          loadedContent = item.length > 0 ? item[0].value : null;

          // 如果主要位置没有，尝试备份位置
          if (!loadedContent) {
            const backupItem = realm.objects('StorageItem').filtered(`key = "${backupKey}"`);
            loadedContent = backupItem.length > 0 ? backupItem[0].value : null;
          }

          if (loadedContent) {
            console.log('MarkdownViewer: 找到保存的内容，长度:', loadedContent.length);
            setContent(loadedContent);
            setLastSavedContent(loadedContent); // 设置上次保存的内容
            return; // 成功加载保存的内容，直接返回
          }
        } catch (savedError) {
          console.warn('MarkdownViewer: 加载保存内容失败:', savedError);
        }

        // 2. 如果没有保存的内容，加载原始文件
        console.log('MarkdownViewer: 没有保存的内容，加载原始文件...');
        let path = uri;
        if (!path) {throw new Error('无效的Markdown路径');}

        try {
          // 检查是否有noteId，尝试从笔记元数据中获取本地缓存路径
          if (noteId) {
            try {
              const realm = await realmService.getRealm();
              const note = realm.objectForPrimaryKey('Note', noteId);
              if (note && note.metadata) {
                const metadata = typeof note.metadata === 'string'
                  ? JSON.parse(note.metadata)
                  : (note.metadata || {});

                console.log('MarkdownViewer: 笔记元数据:', metadata);

                // 优先使用持久化的本地路径
                if (metadata.localCachedPath) {
                  const exists = await RNFS.exists(metadata.localCachedPath);
                  if (exists) {
                    console.log('MarkdownViewer: 使用持久化的本地路径:', metadata.localCachedPath);
                    const txt = await RNFS.readFile(metadata.localCachedPath, 'utf8');
                    setContent(txt);
                    setLastSavedContent(txt);
                    return;
                  }
                }
              }
            } catch (metadataError) {
              console.error('读取笔记元数据失败:', metadataError);
            }
          }

          // 处理不同类型的URI
          if (path.startsWith('http://') || path.startsWith('https://')) {
            // 网络URI，直接读取
            const response = await fetch(path);
            const txt = await response.text();
            setContent(txt);
            setLastSavedContent(txt);
          } else if (path.startsWith('content://') || path.startsWith('file://')) {
            // 内容URI或文件URI，需要复制到应用缓存目录
            const fileName = `md_${Date.now()}.md`;
            const destPath = `${RNFS.CachesDirectoryPath}/${fileName}`;

            try {
              if (path.startsWith('content://')) {
                console.log('处理content URI:', path);
                await RNFS.copyFile(path, destPath);
                console.log('文件复制成功:', destPath);
                path = destPath;
              } else {
                // 对于file URI，先检查是否可访问
                await RNFS.stat(path.replace('file://', ''));
                // 如果可访问，复制到缓存目录
                await RNFS.copyFile(path, destPath);
                path = destPath;
              }

              const txt = await RNFS.readFile(path, 'utf8');
              console.log('MarkdownViewer: 原始文件读取成功，长度:', txt.length);
              setContent(txt);
              setLastSavedContent(txt);

              // 保存文件路径到笔记元数据中，以便下次打开
              if (noteId) {
                try {
                  const realm = await realmService.getRealm();
                  const note = realm.objectForPrimaryKey('Note', noteId);
                  if (note) {
                    let metadata = note.metadata
                      ? (typeof note.metadata === 'string'
                          ? JSON.parse(note.metadata)
                          : note.metadata)
                      : {};
                    metadata.localCachedPath = path;

                    // 更新笔记元数据
                    realm.write(() => {
                      const note = realm.objectForPrimaryKey('Note', noteId);
                      if (note) {
                        // 守卫：metadata 走增量合并并刷新预览标记，避免覆盖 previewText
                        assignNoteWithPreviewMetadata(note, {
                          metadata: JSON.stringify(metadata),
                        });
                        console.log('已更新笔记元数据，保存本地缓存路径');
                      }
                    });
                  }
                } catch (metadataError) {
                  console.error('更新笔记元数据失败:', metadataError);
                }
              }

              // 立即保存到本地存储
              try {
                const savedKey = `markdown_content_${docId}`;
                const realm = await realmService.getRealm();
                realm.write(() => {
                  const existingItem = realm.objects('StorageItem').filtered(`key = "${savedKey}"`);
                  if (existingItem.length > 0) {
                    existingItem[0].value = txt;
                    existingItem[0].updated_at = new Date();
                  } else {
                    realm.create('StorageItem', {
                      key: savedKey,
                      value: txt,
                      createdAt: new Date(),
                      updated_at: new Date(),
                    });
                  }
                });
                console.log('MarkdownViewer: 内容已保存到本地存储');
              } catch (saveError) {
                console.warn('MarkdownViewer: 保存到本地存储失败:', saveError);
              }

            } catch (copyError) {
              console.error('复制文件失败:', copyError);
              // 如果复制失败，尝试直接读取原始文件
              const txt = await RNFS.readFile(path, 'utf8');
              setContent(txt);
              setLastSavedContent(txt);
            }
          } else {
            // 其他情况，直接读取
            const txt = await RNFS.readFile(path, 'utf8');
            setContent(txt);
            setLastSavedContent(txt);
          }

        } catch (fileError) {
          console.error('MarkdownViewer: 读取原始文件失败:', fileError);

          // 如果是权限错误，提供更详细的错误信息
          if (fileError.message && fileError.message.includes('Permission')) {
            setError('文件访问权限不足。文件已被复制到应用缓存目录，下次打开时将不会出现此问题。');
          } else {
            setError(fileError.message || '读取文件失败');
          }
        }

      } catch (e) {
        console.error('MarkdownViewer: 读取Markdown失败', e);
        setError(e.message || '读取失败');
      } finally {
        setIsLoading(false);
      }
    })();

    return () => {
      console.log('MarkdownViewer: 组件卸载（内部清理）');
      // 清理定时器
      if (debouncedAutoSave.current) {
        clearTimeout(debouncedAutoSave.current);
      }
      // 内容保存已由外部useEffect处理
    };
  }, [uri, docId, noteId, title, reloadToken]);

  // 渲染引擎
  // 已有 MarkdownPreview（react-native-markdown-display），无需 markdown-it 依赖
  // 确保内容是有效的 Markdown 格式，如果是纯文本，则包装为 Markdown
  const html = useMemo(() => {
    if (!content) {return '';}
    // 检查内容是否已经包含 Markdown 格式
    const hasMarkdownSyntax = /[#*_`>-]/.test(content);
    return hasMarkdownSyntax ? content : `${content}`;
  }, [content]);

  // 防抖自动保存
  const handleContentChange = useCallback(
    newContent => {
      contentRef.current = newContent;
      setContent(newContent);

      // 清除之前的定时器
      if (debouncedAutoSave.current) {
        clearTimeout(debouncedAutoSave.current);
      }

      // 设置新的定时器，2秒后自动保存
      debouncedAutoSave.current = setTimeout(() => {
        autoSave(newContent);
      }, 2000);
    },
    [autoSave],
  );

  // 页码（Markdown 默认 1 页，保留控件统一样式）
  // 说明：ViewerLayout 的页码由纯文本查看器维护；Markdown 没有分页状态，
  // 这里此前残留的 setTotalPages/setCurrentPage 调用引用了不存在的 setter
  //（重构后遗留），已删除，避免运行期 ReferenceError。

  // 图片拖拽持久化
  const handleMoveImage = async (id, pos) => {
    try {
      const key = `md_images_${docId}`;
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "${key}"`);
      const raw = item.length > 0 ? item[0].value : '[]';
      const list = JSON.parse(raw);
      const idx = list.findIndex(x => x.id === id);
      if (idx >= 0) {list[idx] = { ...list[idx], ...pos };} else {list.push({ id, uri: images.find(x=>x.id === id)?.uri, ...pos });}
      realm.write(() => {
        const existingItem = realm.objects('StorageItem').filtered(`key = "${key}"`);
        if (existingItem.length > 0) {
          existingItem[0].value = JSON.stringify(list);
          existingItem[0].updated_at = new Date();
        } else {
          realm.create('StorageItem', {
            key: key,
            value: JSON.stringify(list),
            createdAt: new Date(),
            updated_at: new Date(),
          });
        }
      });
    } catch (e) { console.warn('保存图片位置失败', e); }
  };

  useEffect(() => { (async () => {
    try {
      const key = `md_images_${docId}`;
      const realm = await realmService.getRealm();
      const item = realm.objects('StorageItem').filtered(`key = "${key}"`);
      const raw = item.length > 0 ? item[0].value : '[]';
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {setImages(list);}
    } catch (e) { console.warn('MarkdownViewer: 加载图片位置失败', e); }
  })(); }, [docId]);

  // NA-MDVIEW-06：图片不再只存在于 `md_images_<docId>` 浮动层，而是把引用写进正文；
  // 选图后先复制到应用文档目录，避免系统清理临时文件后正文引用失效。
  const addImage = async (img) => {
    try {
      const sourceUri = typeof img === 'string' ? img : img?.uri;
      if (!sourceUri) {
        Alert.alert('插入图片失败', '没有可用的图片地址，请重新选择。');
        return;
      }

      let finalUri = sourceUri;
      const alreadyPersisted =
        sourceUri.startsWith('file://') &&
        sourceUri.includes(`${RNFS.DocumentDirectoryPath}/md_images`);
      if (!alreadyPersisted && !sourceUri.startsWith('content://')) {
        const dir = `${RNFS.DocumentDirectoryPath}/md_images`;
        if (!(await RNFS.exists(dir))) {
          await RNFS.mkdir(dir);
        }
        const fileName =
          (typeof img === 'object' && img?.fileName) || sourceUri.split('/').pop() || '';
        const extMatch = /\.([a-zA-Z0-9]+)$/.exec(fileName);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
        const dest = `${dir}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
        await RNFS.copyFile(sourceUri, dest);
        finalUri = `file://${dest}`;
      }

      const reference = `\n![图片](${finalUri})\n`;
      const current = contentRef.current || '';
      const { start = current.length, end = start } = selectionRef.current || {};
      const next = current.slice(0, start) + reference + current.slice(end);
      const nextOffset = start + reference.length;
      jumpOffsetRef.current = nextOffset;
      setJumpSelection({ start: nextOffset, end: nextOffset });
      handleContentChange(next);
    } catch (error) {
      console.warn('MarkdownViewer: 插入图片失败', error);
      Alert.alert('插入图片失败', error?.message || '请重试或检查图片是否可访问。');
    }
  };

  // 添加书签
  const handleAddBookmark = () => {
    setBookmarkVisible(true);
  };

  // NA-MDVIEW-05：记录正文光标/滚动位置，供 BookmarkPanel 添加书签时保存。
  const handleSelectionChange = useCallback(event => {
    const selection = event?.nativeEvent?.selection;
    if (!selection) {return;}
    selectionRef.current = selection;
    // 程序化设置的光标触发的 selectionChange 不清掉受控值；
    // 用户再次移动光标后才交还控制权，避免输入框被固定选择区卡住。
    if (
      jumpOffsetRef.current != null &&
      (selection.start !== jumpOffsetRef.current || selection.end !== jumpOffsetRef.current)
    ) {
      jumpOffsetRef.current = null;
      setJumpSelection(null);
    }
  }, []);

  const handleEditorScroll = useCallback(event => {
    const offsetY = event?.nativeEvent?.contentOffset?.y;
    if (typeof offsetY === 'number') {
      scrollYRef.current = offsetY;
    }
  }, []);

  const getBookmarkPosition = useCallback(
    () => ({
      charOffset: selectionRef.current?.start || 0,
      offsetY: scrollYRef.current || 0,
    }),
    [],
  );

  const handleBookmarkJump = useCallback(bookmark => {
    setBookmarkVisible(false);
    const rawOffset = bookmark?.position?.charOffset ?? bookmark?.charOffset;
    const parsedOffset = Number(rawOffset);
    if (rawOffset == null || !Number.isFinite(parsedOffset)) {
      Alert.alert(
        '无法定位书签',
        '该书签没有保存正文位置（可能来自旧版本），请删除后重新添加。',
      );
      return;
    }
    const maxOffset = (contentRef.current || '').length;
    const target = Math.max(0, Math.min(Math.trunc(parsedOffset), maxOffset));
    jumpOffsetRef.current = target;
    setJumpSelection({ start: target, end: target });
    // 等 BookmarkPanel 的 Modal 关闭后再聚焦，避免焦点被 Modal 抢走。
    setTimeout(() => {
      try {
        inputRef.current?.focus?.();
      } catch (focusError) {
        console.warn('MarkdownViewer: 书签跳转聚焦失败', focusError);
      }
    }, 250);
  }, []);

  // NA-MDVIEW-07：按不区分大小写收集命中位置，供上一个/下一个/替换使用。
  const collectMatches = useCallback(query => {
    const text = contentRef.current || '';
    const needle = (query || '').toLowerCase();
    if (!needle) {return [];}
    const haystack = text.toLowerCase();
    const matches = [];
    let cursor = haystack.indexOf(needle);
    while (cursor !== -1) {
      matches.push(cursor);
      cursor = haystack.indexOf(needle, cursor + needle.length);
    }
    return matches;
  }, []);

  const selectMatch = useCallback(
    (matches, index) => {
      const total = matches.length;
      if (!total) {
        findIndexRef.current = 0;
        setFindStatus('未找到');
        return;
      }
      const normalized = ((index % total) + total) % total;
      findIndexRef.current = normalized;
      const start = matches[normalized];
      const end = start + findQuery.length;
      jumpOffsetRef.current = end;
      setJumpSelection({ start, end });
      setFindStatus(`${normalized + 1}/${total}`);
      setTimeout(() => {
        try {
          inputRef.current?.focus?.();
        } catch (focusError) {
          console.warn('MarkdownViewer: 查找定位聚焦失败', focusError);
        }
      }, 0);
    },
    [findQuery],
  );

  const handleFindQueryChange = useCallback(
    text => {
      setFindQuery(text);
      findIndexRef.current = 0;
      const matches = collectMatches(text);
      setFindStatus(text ? (matches.length ? `1/${matches.length}` : '未找到') : '');
    },
    [collectMatches],
  );

  const handleFindNext = useCallback(
    direction => {
      const matches = collectMatches(findQuery);
      selectMatch(matches, findIndexRef.current + direction);
    },
    [collectMatches, findQuery, selectMatch],
  );

  const handleReplaceOne = useCallback(() => {
    const matches = collectMatches(findQuery);
    if (!matches.length) {
      setFindStatus('未找到');
      return;
    }
    const index = Math.min(findIndexRef.current, matches.length - 1);
    const start = matches[index];
    const current = contentRef.current || '';
    const next =
      current.slice(0, start) +
      replaceQuery +
      current.slice(start + findQuery.length);
    handleContentChange(next);
    const remaining = collectMatches(findQuery);
    if (remaining.length) {
      selectMatch(remaining, index);
    } else {
      setFindStatus('已替换，未找到更多');
    }
  }, [collectMatches, findQuery, handleContentChange, replaceQuery, selectMatch]);

  const handleReplaceAll = useCallback(() => {
    if (!findQuery) {return;}
    const matches = collectMatches(findQuery);
    if (!matches.length) {
      setFindStatus('未找到');
      return;
    }
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(escaped, 'gi');
    const current = contentRef.current || '';
    // 用函数替换，避免替换文本里的 `$&`/`$1` 被当成捕获组。
    handleContentChange(current.replace(pattern, () => replaceQuery));
    setFindStatus(`已替换 ${matches.length} 处`);
  }, [collectMatches, findQuery, handleContentChange, replaceQuery]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ViewerLayout
        colors={colors}
        headerLeft={<BackButton onPress={handleGoBack} color={colors.primary} background={colors.primary + '20'} style={{ marginLeft: 12 }} />}
        headerRight={
          <View style={styles.headerRightContainer}>
            {/* NA-MDVIEW-07：查找/替换入口。 */}
            <TouchableOpacity
              onPress={() => setFindVisible(value => !value)}
              accessibilityRole="button"
              accessibilityLabel={findVisible ? '收起查找替换' : '打开查找替换'}
              testID="action.markdown.toggleFind"
              style={styles.previewToggle}
            >
              <Text style={[styles.previewToggleText, { color: colors.primary }]}>
                {findVisible ? '收起' : '查找'}
              </Text>
            </TouchableOpacity>
            {/* NA-MDVIEW-03：编辑/预览切换；预览用 AdvancedMarkdownPreview。 */}
            <TouchableOpacity
              onPress={() => setPreview(value => !value)}
              accessibilityRole="button"
              accessibilityLabel={preview ? '切换到编辑模式' : '切换到预览模式'}
              testID="action.markdown.togglePreview"
              style={styles.previewToggle}
            >
              <Text style={[styles.previewToggleText, { color: colors.primary }]}>
                {preview ? '编辑' : '预览'}
              </Text>
            </TouchableOpacity>
            <SaveButton
              onSave={saveToLocal}
              text="保存"
              showSuccessToast={true}
              showErrorAlert={true}
              style={styles.saveButtonCompact}
            />
          </View>
        }
        title={title}
        showExternalToolbar={true}
        toolbarMode="markdown"
        toolbarProps={{
          mode: 'markdown',
          onToolChange: () => {},
          onColorChange: setStrokeColor,
          onStrokeWidthChange: setStrokeWidth,
          onImageUpload: addImage,
          onAIToolSelect: () => {},
          onBookmarkAdd: handleAddBookmark,
          onBookmarkList: () => setBookmarkVisible(true),
        }}
        showHistoryNavigation={true}
        historyNavigationHeight={25}
        noteId={noteId}
        navigation={navigation}>
        {isLoading && (
          <LoadingIndicator
            message={LoadingMessages.MARKDOWN.LOADING}
            subMessage={LoadingMessages.MARKDOWN.FIRST_TIME}
            overlay={true}
          />
        )}
        {!isLoading && !!error && (
          <ErrorIndicator
            message="Markdown文档加载失败"
            subMessage={error}
            onRetry={() => {
              setError(null);
              setIsLoading(true);
              setReloadToken(token => token + 1);
            }}
            extraActions={[
              {
                title: '重新选择文件',
                onPress: () => {
                  // 这里可以添加重新选择文件的逻辑
                  Alert.alert(
                    '重新选择文件',
                    '请返回主页，重新选择Markdown文件。',
                    [
                      { text: '取消', style: 'cancel' },
                      {
                        text: '返回主页',
                        onPress: () => navigation.navigate('Home'),
                      },
                    ]
                  );
                },
              },
            ]}
          />
        )}
        {!isLoading && !error && (
          <View style={styles.viewer}>
            {findVisible && (
              <View
                style={[
                  styles.findBar,
                  {
                    borderBottomColor: colors.border || '#DDDDDD',
                    backgroundColor: colors.card || colors.background,
                  },
                ]}
              >
                <View style={styles.findInputRow}>
                  <TextInput
                    testID="input.markdown.find"
                    value={findQuery}
                    onChangeText={handleFindQueryChange}
                    placeholder="查找"
                    placeholderTextColor={colors.textLight}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.findInput,
                      { color: colors.text, borderColor: colors.border || '#DDDDDD' },
                    ]}
                  />
                  <TextInput
                    testID="input.markdown.replace"
                    value={replaceQuery}
                    onChangeText={setReplaceQuery}
                    placeholder="替换为"
                    placeholderTextColor={colors.textLight}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      styles.findInput,
                      { color: colors.text, borderColor: colors.border || '#DDDDDD' },
                    ]}
                  />
                </View>
                <View style={styles.findActionRow}>
                  <TouchableOpacity
                    testID="action.markdown.findPrev"
                    accessibilityRole="button"
                    accessibilityLabel="上一个匹配"
                    onPress={() => handleFindNext(-1)}
                    style={styles.findButton}
                  >
                    <Text style={[styles.findButtonText, { color: colors.primary }]}>上一个</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="action.markdown.findNext"
                    accessibilityRole="button"
                    accessibilityLabel="下一个匹配"
                    onPress={() => handleFindNext(1)}
                    style={styles.findButton}
                  >
                    <Text style={[styles.findButtonText, { color: colors.primary }]}>下一个</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="action.markdown.replaceOne"
                    accessibilityRole="button"
                    accessibilityLabel="替换当前匹配"
                    onPress={handleReplaceOne}
                    style={styles.findButton}
                  >
                    <Text style={[styles.findButtonText, { color: colors.primary }]}>替换</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="action.markdown.replaceAll"
                    accessibilityRole="button"
                    accessibilityLabel="替换全部匹配"
                    onPress={handleReplaceAll}
                    style={styles.findButton}
                  >
                    <Text style={[styles.findButtonText, { color: colors.primary }]}>全部替换</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="action.markdown.closeFind"
                    accessibilityRole="button"
                    accessibilityLabel="关闭查找替换"
                    onPress={() => setFindVisible(false)}
                    style={styles.findButton}
                  >
                    <Text style={[styles.findButtonText, { color: colors.textLight }]}>关闭</Text>
                  </TouchableOpacity>
                </View>
                {!!findStatus && (
                  <Text testID="state.markdown.findStatus" style={[styles.findStatus, { color: colors.textLight }]}>
                    {findStatus}
                  </Text>
                )}
              </View>
            )}
            {preview && (
              <View style={styles.previewPane}>
                <AdvancedMarkdownPreview content={content} scrollEnabled />
              </View>
            )}
            {/* 编辑模式 - 铺满整个界面 */}
            <TextInput
              testID="input.markdown.content"
              ref={inputRef}
              style={[styles.fullScreenInput, {
                color: colors.text,
                backgroundColor: colors.background,
              }, preview && styles.hiddenInput]}
              multiline
              value={content}
              selection={jumpSelection || undefined}
              onSelectionChange={handleSelectionChange}
              onScroll={handleEditorScroll}
              scrollEventThrottle={16}
              onChangeText={handleContentChange}
              placeholder="在此编辑 Markdown 内容..."
              placeholderTextColor={colors.textLight}
              textAlignVertical="top"
              autoCorrect={false}
              spellCheck={false}
            />

            {/* 浮动拖拽图片（预览模式下隐藏，避免叠在渲染结果上） */}
            {!preview && (
            <View onStartShouldSetResponder={()=>{ setDeselectTick(t=>t + 1); return false; }}>
              {images.map(img => (
                <DraggableImage
                  key={img.id}
                  id={img.id}
                  uri={img.uri}
                  initial={{ x: img.x, y: img.y }}
                  initialScale={img.scale || 1}
                  zIndex={img.z ?? 10}
                  deselectSignal={deselectTick}
                  onMove={handleMoveImage}
                  onResize={async (id, data)=>{
                    const next = images.map(it=>it.id === id ? {...it, scale:data.scale} : it);
                    setImages(next);
                    const realm = await realmService.getRealm();
                    realm.write(() => {
                      const existingItem = realm.objects('StorageItem').filtered(`key = "md_images_${docId}"`);
                      if (existingItem.length > 0) {
                        existingItem[0].value = JSON.stringify(next);
                        existingItem[0].updated_at = new Date();
                      } else {
                        realm.create('StorageItem', {
                          key: `md_images_${docId}`,
                          value: JSON.stringify(next),
                          createdAt: new Date(),
                          updated_at: new Date(),
                        });
                      }
                    });
                  }}
                  onRemove={async (id)=>{
                    const next = images.filter(it=>it.id !== id);
                    setImages(next);
                    const realm = await realmService.getRealm();
                    realm.write(() => {
                      const existingItem = realm.objects('StorageItem').filtered(`key = "md_images_${docId}"`);
                      if (existingItem.length > 0) {
                        existingItem[0].value = JSON.stringify(next);
                        existingItem[0].updated_at = new Date();
                      } else {
                        realm.create('StorageItem', {
                          key: `md_images_${docId}`,
                          value: JSON.stringify(next),
                          createdAt: new Date(),
                          updated_at: new Date(),
                        });
                      }
                    });
                  }}
                />
              ))}
            </View>
            )}


          </View>
        )}


        <BookmarkPanel
          visible={bookmarkVisible}
          onClose={() => setBookmarkVisible(false)}
          docId={docId}
          noteId={noteId || null}
          getPosition={getBookmarkPosition}
          onJump={handleBookmarkJump}
        />
      </ViewerLayout>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerRightContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewToggle: {
    minHeight: 44,
    minWidth: 58,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  previewToggleText: {
    fontSize: 15,
    fontWeight: '600',
  },
  findBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  findInputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  findInput: {
    flex: 1,
    minHeight: 40,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
  },
  findActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  findButton: {
    minHeight: 44,
    minWidth: 56,
    paddingHorizontal: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  findButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  findStatus: {
    fontSize: 12,
  },
  previewPane: {
    flex: 1,
  },
  hiddenInput: {
    display: 'none',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewer: {
    flex: 1,
  },
  input: {
    minHeight: 400,
    textAlignVertical: 'top',
    fontSize: 16,
    lineHeight: 24,
  },
  fullScreenInput: {
    flex: 1,
    fontSize: 16,
    lineHeight: 24,
    textAlignVertical: 'top',
    padding: 16,
    margin: 0,
  },

  saveButtonCompact: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 4,
    minHeight: 44,
    minWidth: 64,
    justifyContent: 'center',
    alignItems: 'center',
  },
  editorScroll: {
    flex: 1,
  },
  previewScroll: {
    flex: 1,
  },
  loadingContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.3)',
    zIndex: 1000,
  },
  loadingText: {
    marginTop: 10,
    fontSize: 16,
  },
});

export default MarkdownViewer;
