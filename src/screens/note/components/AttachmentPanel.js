/**
 * 笔记附件面板（NA-DATA-02）
 *
 * 入口：NoteEditorScreen / PDFViewerNative 顶栏「附件」。
 * 能力：列表、刷新、下载并打开、删除（需在线）、空/错/加载四态。
 * 本地 Realm 的 Note.attachments 先渲染；在线时再拉服务端列表合并。
 */
import { modalAnimationType } from '../../../utils/motion';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { navigate as navigateTo } from '../../../navigation/navigationRef';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { launchImageLibrary } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import notesApi from '../../../services/api/notesApi';
import ScreenState, {
  resolveStateMessage,
} from '../../../components/common/ScreenState';
import {
  getLocalNoteAttachments,
  fetchNoteAttachments,
  deleteNoteAttachment,
  downloadNoteAttachment,
} from '../../../services/api/attachmentApi';

const formatSize = value => {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) {
    return '';
  }
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

const attachmentKey = item => String(item?._id || item?.id || item?.name || '');

const AttachmentPanel = ({ visible, noteId, onClose, theme, navigation, onAttachmentInserted }) => {
  const colors = theme?.colors || {};
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if (!noteId) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const local = await getLocalNoteAttachments(noteId);
      setItems(local);
    } catch (localError) {
      setError(localError.message || '读取附件失败');
      setLoading(false);
      return;
    }

    try {
      const result = await fetchNoteAttachments(noteId);
      setItems(result.attachments || []);
    } catch (remoteError) {
      // 有本地附件时保留列表，只在无本地数据时显示整页错误。
      setError(remoteError.message || '附件列表刷新失败');
    } finally {
      setLoading(false);
    }
  }, [noteId]);

  useEffect(() => {
    if (visible) {
      load();
    }
  }, [load, visible]);

  const openAttachment = async item => {
    const id = attachmentKey(item);
    if (!id || busyId) {
      return;
    }
    setBusyId(id);
    try {
      const downloaded = await downloadNoteAttachment(noteId, id);
      const params = {
        uri: downloaded.path,
        name: downloaded.name || item.name,
        type: item.type,
      };
      if (navigation && typeof navigation.navigate === 'function') {
        navigation.navigate('FileViewer', params);
      } else {
        navigateTo('FileViewer', params);
      }
    } catch (downloadError) {
      Alert.alert('无法打开附件', downloadError.message || '请稍后重试');
    } finally {
      setBusyId(null);
    }
  };

  const uploadAttachment = async fileData => {
    if (!fileData?.uri || uploading) {
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const result = await notesApi.uploadNoteAttachment(fileData, noteId);
      const attachment = {
        name: fileData.name,
        type: fileData.type,
        url: result?.url || result?.file_url || null,
        localUri: result?.localUri || result?.uri || fileData.uri,
      };
      if (typeof onAttachmentInserted === 'function') {
        onAttachmentInserted(attachment);
      } else {
        Alert.alert(
          '已上传',
          result?.queued
            ? '当前离线，附件已入队，联网后自动上传。'
            : '附件已上传到笔记。',
        );
      }
      await load();
    } catch (uploadError) {
      Alert.alert('上传失败', uploadError.message || '请稍后重试');
    } finally {
      setUploading(false);
    }
  };

  const pickImage = async () => {
    try {
      const response = await launchImageLibrary({
        mediaType: 'photo',
        selectionLimit: 1,
      });
      if (response?.didCancel || !response?.assets?.length) {
        return;
      }
      const asset = response.assets[0];
      await uploadAttachment({
        uri: asset.uri,
        name: asset.fileName || `image_${Date.now()}.jpg`,
        type: asset.type || 'image/jpeg',
        size: asset.fileSize,
      });
    } catch (pickerError) {
      Alert.alert('选择图片失败', pickerError.message || '请稍后重试');
    }
  };

  const pickFile = async () => {
    try {
      const picked = await DocumentPicker.pick({
        type: [DocumentPicker.types.allFiles],
      });
      const file = Array.isArray(picked) ? picked[0] : picked;
      if (!file?.uri) {
        return;
      }
      await uploadAttachment({
        uri: file.uri,
        name: file.name || '附件',
        type: file.type || 'application/octet-stream',
        size: file.size,
      });
    } catch (pickerError) {
      if (DocumentPicker.isCancel && DocumentPicker.isCancel(pickerError)) {
        return;
      }
      Alert.alert('选择文件失败', pickerError.message || '请稍后重试');
    }
  };

  const removeAttachment = item => {
    const id = attachmentKey(item);
    if (!id || busyId) {
      return;
    }
    Alert.alert(
      '删除附件',
      `确定删除「${item.name || '附件'}」吗？`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            setBusyId(id);
            try {
              await deleteNoteAttachment(noteId, id);
              setItems(prev =>
                prev.filter(entry => attachmentKey(entry) !== id),
              );
            } catch (deleteError) {
              Alert.alert(
                '删除失败',
                deleteError.message || '请稍后重试',
              );
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  const renderRow = item => {
    const id = attachmentKey(item);
    const busy = busyId === id;
    return (
      <View
        style={[
          styles.row,
          { borderBottomColor: colors.border || '#E5E7EB' },
        ]}
      >
        <TouchableOpacity
          style={styles.rowMain}
          onPress={() => openAttachment(item)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`打开附件 ${item.name || ''}`}
          testID={`attachment.row.${id}`}
        >
          <View
            style={[
              styles.iconWrap,
              { backgroundColor: (colors.primary || '#2563EB') + '18' },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Icon
                name="attach-file"
                size={22}
                color={colors.primary || '#2563EB'}
              />
            )}
          </View>
          <View style={styles.rowText}>
            <Text
              style={[styles.name, { color: colors.text || '#111827' }]}
              numberOfLines={1}
            >
              {item.name || '附件'}
            </Text>
            <Text
              style={[styles.meta, { color: colors.textSecondary || '#6B7280' }]}
              numberOfLines={1}
            >
              {[formatSize(item.size), item.type]
                .filter(Boolean)
                .join(' · ') || '未知大小'}
            </Text>
          </View>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={() => removeAttachment(item)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`删除附件 ${item.name || ''}`}
          testID={`attachment.delete.${id}`}
        >
          <Icon
            name="delete-outline"
            size={22}
            color={colors.error || '#DC2626'}
          />
        </TouchableOpacity>
      </View>
    );
  };

  const hasItems = items.length > 0;
  const showErrorState = !!error && !hasItems && !loading;

  return (
    <Modal
      visible={visible}
      animationType={modalAnimationType('slide')}
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View
          style={[styles.panel, { backgroundColor: colors.card || '#FFFFFF' }]}
          testID="attachment.panel"
        >
          <View
            style={[styles.header, { borderBottomColor: colors.border || '#E5E7EB' }]}
          >
            <Text style={[styles.title, { color: colors.text || '#111827' }]}>
              附件
            </Text>
            <View style={styles.headerActions}>
              {uploading ? (
                <ActivityIndicator
                  size="small"
                  color={colors.primary}
                  style={styles.headerButton}
                  testID="state.attachment.uploading"
                />
              ) : (
                <>
                  <TouchableOpacity
                    onPress={pickImage}
                    accessibilityRole="button"
                    accessibilityLabel="插入图片"
                    testID="action.attachment.pickImage"
                    style={styles.headerButton}
                  >
                    <Icon
                      name="image"
                      size={20}
                      color={colors.primary || '#2563EB'}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={pickFile}
                    accessibilityRole="button"
                    accessibilityLabel="添加附件文件"
                    testID="action.attachment.pickFile"
                    style={styles.headerButton}
                  >
                    <Icon
                      name="note-add"
                      size={20}
                      color={colors.primary || '#2563EB'}
                    />
                  </TouchableOpacity>
                </>
              )}
              <TouchableOpacity
                onPress={load}
                disabled={loading}
                accessibilityRole="button"
                accessibilityLabel="刷新附件列表"
                testID="attachment.refresh"
                style={styles.headerButton}
              >
                <Icon
                  name="refresh"
                  size={20}
                  color={colors.primary || '#2563EB'}
                />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭附件面板"
                testID="attachment.close"
                style={styles.headerButton}
              >
                <Icon name="close" size={22} color={colors.text || '#111827'} />
              </TouchableOpacity>
            </View>
          </View>

          {loading && !hasItems ? (
            <ScreenState
              status="loading"
              scope="note.attachments"
              loadingText="正在加载附件..."
              style={styles.state}
            />
          ) : showErrorState ? (
            <ScreenState
              status="error"
              scope="note.attachments"
              title="附件加载失败"
              message={resolveStateMessage(error, '请稍后重试')}
              onRetry={load}
              style={styles.state}
            />
          ) : (
            <>
              {error ? (
                <Text
                  style={[styles.inlineError, { color: colors.error || '#DC2626' }]}
                  testID="state.note.attachments.partialError"
                >
                  {resolveStateMessage(error, '部分附件信息可能未更新')}
                </Text>
              ) : null}
              <ScrollView
                style={styles.list}
                contentContainerStyle={styles.listContent}
              >
                {items.length === 0 ? (
                  <ScreenState
                    status="empty"
                    scope="note.attachments"
                    icon="attach-file"
                    title="暂无附件"
                    message="导入的文件或插入的图片会出现在这里"
                    style={styles.state}
                  />
                ) : (
                  items.map(item => (
                    <View key={attachmentKey(item)}>{renderRow(item)}</View>
                  ))
                )}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
  },
  panel: {
    maxHeight: '72%',
    minHeight: 260,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: 17,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    flexGrow: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    flexGrow: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  rowText: {
    flex: 1,
  },
  name: {
    fontSize: 15,
    fontWeight: '500',
  },
  meta: {
    marginTop: 3,
    fontSize: 12,
  },
  deleteButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  state: {
    flexGrow: 1,
  },
  inlineError: {
    paddingHorizontal: 16,
    paddingTop: 10,
    fontSize: 12,
  },
});

export default AttachmentPanel;
