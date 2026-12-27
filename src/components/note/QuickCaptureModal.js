import { modalAnimationType } from '../../utils/motion';
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Modal,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Text,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import Clipboard from '@react-native-clipboard/clipboard';
import { useTheme } from '../../context/ThemeContext';
import { formatDateKey, formatWeekday } from '../../services/notes/dailyNoteService';

/**
 * 闪念速记弹窗：把随手记录追加到今日笔记的「## 今日速记」小节。
 * 提交失败保留输入并显示可重试错误，避免内容丢失。
 */
const QuickCaptureModal = ({ visible, onClose, onSubmit, now = new Date(), initialText = '' }) => {
  const { theme } = useTheme();
  const styles = getStyles(theme);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      const seeded = initialText === null || initialText === undefined ? '' : String(initialText);
      setText(seeded.slice(0, 4000));
      setError('');
      setBusy(false);
    }
  }, [visible, initialText]);

  const handleSubmit = useCallback(async () => {
    const clean = text.trim();
    if (!clean || busy) {
      if (!clean) {
        setError('请输入要记录的内容');
      }
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit?.(clean);
      setText('');
      onClose?.();
    } catch (submitError) {
      setError(submitError?.message || '记录失败，请重试');
    } finally {
      setBusy(false);
    }
  }, [busy, onClose, onSubmit, text]);

  const dateLabel = `${formatDateKey(now)} ${formatWeekday(now)}`;
  const charCount = text.length;

  const handlePasteFromClipboard = useCallback(async () => {
    if (busy) {
      return;
    }
    try {
      const value = await Promise.resolve(
        typeof Clipboard.getString === 'function' ? Clipboard.getString() : '',
      );
      const clipboardText = value === null || value === undefined ? '' : String(value);
      if (!clipboardText.trim()) {
        setError('剪贴板为空');
        return;
      }
      setText(prev => {
        const next = prev ? `${prev}\n${clipboardText}` : clipboardText;
        return next.slice(0, 4000);
      });
      setError('');
    } catch (pasteError) {
      setError('读取剪贴板失败，请手动粘贴');
    }
  }, [busy]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType={modalAnimationType('slide')}
      onRequestClose={() => {
        if (!busy) {
          onClose?.();
        }
      }}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.modalContainer}>
          <TouchableOpacity
            style={styles.backdrop}
            activeOpacity={1}
            onPress={() => {
              if (!busy) {
                onClose?.();
              }
            }}
            accessibilityRole="button"
            accessibilityLabel="关闭速记"
            testID="action.quickCapture.closeBackdrop"
          />
          <View style={[styles.panel, { backgroundColor: theme.colors.card }]} testID="modal.quickCapture">
            <View style={styles.headerRow}>
              <View style={styles.titleGroup}>
                <Icon name="bolt" size={20} color={theme.colors.primary} />
                <Text style={styles.title}>闪念速记</Text>
              </View>
              <TouchableOpacity
                onPress={() => !busy && onClose?.()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="关闭速记弹窗"
                testID="action.quickCapture.close"
              >
                <Icon name="close" size={22} color={theme.colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.targetHint} testID="text.quickCapture.target">
              将追加到今日笔记「{dateLabel}」的「今日速记」小节
            </Text>

            <TextInput
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.background,
                },
              ]}
              value={text}
              onChangeText={value => {
                setText(value);
                if (error) {
                  setError('');
                }
              }}
              placeholder="记下一个想法、待办或灵感..."
              placeholderTextColor={theme.colors.textSecondary}
              multiline
              autoFocus
              maxLength={4000}
              editable={!busy}
              textAlignVertical="top"
              accessibilityLabel="速记内容"
              testID="input.quickCapture.text"
            />

            <View style={styles.metaRow}>
              <TouchableOpacity
                style={[styles.pasteButton, { borderColor: theme.colors.border }]}
                onPress={handlePasteFromClipboard}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="粘贴剪贴板内容"
                testID="action.quickCapture.paste"
              >
                <Icon name="content-paste" size={14} color={theme.colors.primary} />
                <Text style={[styles.pasteButtonText, { color: theme.colors.primary }]}>
                  粘贴剪贴板
                </Text>
              </TouchableOpacity>
              <Text style={styles.charCount}>{charCount}/4000</Text>
              {error ? (
                <Text style={[styles.errorText, { color: theme.colors.error || '#DC2626' }]} testID="state.quickCapture.error">
                  {error}
                </Text>
              ) : (
                <Text style={styles.shortcutHint}>可换行 · 内容会保留在本地与同步队列</Text>
              )}
            </View>

            <View style={styles.actionRow}>
              <TouchableOpacity
                style={[styles.secondaryButton, { borderColor: theme.colors.border }]}
                onPress={() => !busy && onClose?.()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="取消速记"
                testID="action.quickCapture.cancel"
              >
                <Text style={styles.secondaryButtonText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  { backgroundColor: theme.colors.primary },
                  (!text.trim() || busy) && styles.disabledButton,
                ]}
                onPress={handleSubmit}
                disabled={busy || !text.trim()}
                accessibilityRole="button"
                accessibilityLabel="保存速记"
                accessibilityState={{ disabled: busy || !text.trim(), busy }}
                testID="action.quickCapture.save"
              >
                {busy ? (
                  <ActivityIndicator
                    size="small"
                    color={theme.colors.onPrimary || '#FFFFFF'}
                  />
                ) : (
                  <Icon
                    name="send"
                    size={16}
                    color={theme.colors.onPrimary || '#FFFFFF'}
                  />
                )}
                <Text style={styles.primaryButtonText}>{busy ? '记录中...' : '记录'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = theme =>
  StyleSheet.create({
    flex: {
      flex: 1,
    },
    modalContainer: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.5)',
    },
    backdrop: {
      ...StyleSheet.absoluteFillObject,
    },
    panel: {
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 24,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    titleGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    title: {
      fontSize: 17,
      fontWeight: '600',
      color: theme.colors.text,
    },
    targetHint: {
      fontSize: 12,
      color: theme.colors.textSecondary,
      marginBottom: 12,
    },
    input: {
      minHeight: 120,
      maxHeight: 220,
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      fontSize: 15,
      lineHeight: 22,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 8,
      gap: 8,
    },
    pasteButton: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      borderWidth: 1,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 5,
    },
    pasteButtonText: {
      fontSize: 12,
      fontWeight: '600',
    },
    charCount: {
      fontSize: 11,
      color: theme.colors.textSecondary,
    },
    shortcutHint: {
      flex: 1,
      fontSize: 11,
      color: theme.colors.textSecondary,
      textAlign: 'right',
    },
    errorText: {
      flex: 1,
      fontSize: 12,
      textAlign: 'right',
    },
    actionRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 16,
    },
    secondaryButton: {
      minHeight: 44,
      paddingHorizontal: 18,
      borderRadius: 10,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryButtonText: {
      fontSize: 15,
      color: theme.colors.text,
    },
    primaryButton: {
      minHeight: 44,
      minWidth: 104,
      paddingHorizontal: 18,
      borderRadius: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    disabledButton: {
      opacity: 0.5,
    },
    primaryButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.colors.onPrimary || '#FFFFFF',
    },
  });

export default QuickCaptureModal;
