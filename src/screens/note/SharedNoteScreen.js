/**
 * 公开分享只读查看页（NA-SHARE-05/06）。
 *
 * 入口：分享对话框「预览」→ SharedNote。页面匿名调用
 * `GET /notes/shares/by_code/?code=`，密码分享再调 `verify_password`；
 * 只展示服务端在通过校验后返回的 `note_detail`，不读本地 Realm。
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import * as noteShareApi from '../../services/api/noteShareApi';
import { withHorizontalSafeArea } from '../../utils/safeArea';

const UNSUPPORTED_TYPES = new Set(['pdf', 'canvas', 'paged_note', 'file']);

const errorMessageOf = error =>
  error?.response?.data?.error ||
  error?.response?.data?.detail ||
  error?.message ||
  '加载分享失败，请稍后重试';

const normalizePayload = payload => {
  if (!payload) {
    return { kind: 'error', message: '分享内容为空' };
  }
  if (payload.requires_password) {
    if (!payload.share) {
      return { kind: 'error', message: '分享信息不完整' };
    }
    return { kind: 'password', share: payload.share };
  }

  let detail = payload.note_detail;
  if (!detail && payload.note_content != null) {
    detail = {
      title: payload.note_title,
      content: payload.note_content,
      note_type: payload.note_type,
      updated_at: payload.note_updated_at,
    };
  }
  if (!detail) {
    return { kind: 'error', message: '分享内容不可用' };
  }
  return { kind: 'content', share: payload, note: detail };
};

const SharedNoteScreen = ({ route, navigation }) => {
  const code = route?.params?.code;
  const { theme } = useTheme();
  const colors = theme?.colors || {};
  const insets = useSafeAreaInsets();
  const styles = getStyles(colors, insets);

  const [status, setStatus] = useState('loading');
  const [share, setShare] = useState(null);
  const [note, setNote] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const applyPayload = useCallback(payload => {
    const normalized = normalizePayload(payload);
    if (normalized.kind === 'error') {
      setError(normalized.message);
      setStatus('error');
      return;
    }
    if (normalized.kind === 'password') {
      setShare(normalized.share);
      setNote(null);
      setError('');
      setStatus('password');
      return;
    }
    setShare(normalized.share);
    setNote(normalized.note);
    setError('');
    setStatus('content');
  }, []);

  const load = useCallback(async () => {
    if (!code) {
      setError('缺少分享码');
      setStatus('error');
      return;
    }
    setStatus('loading');
    setError('');
    try {
      applyPayload(await noteShareApi.getShareByCode(code));
    } catch (loadError) {
      setError(errorMessageOf(loadError));
      setStatus('error');
    }
  }, [applyPayload, code]);

  useEffect(() => {
    load();
  }, [load]);

  const handleVerify = async () => {
    const trimmed = password.trim();
    if (!trimmed) {
      setError('请输入访问密码');
      return;
    }
    if (!share?.id) {
      setError('分享信息不完整');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      applyPayload(await noteShareApi.verifySharePassword(share.id, trimmed));
    } catch (verifyError) {
      // 密码错误时留在密码页，保留输入让用户重试。
      setError(errorMessageOf(verifyError));
    } finally {
      setSubmitting(false);
    }
  };

  const goBack = () => {
    if (navigation && typeof navigation.goBack === 'function') {
      navigation.goBack();
    }
  };

  const renderHeader = () => (
    <View style={styles.header}>
      <TouchableOpacity
        style={styles.backButton}
        testID="action.sharedNote.back"
        accessibilityRole="button"
        accessibilityLabel="返回"
        onPress={goBack}
      >
        <Icon name="arrow-back" size={24} color={colors.text} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>分享笔记</Text>
      <View style={styles.backButton} />
    </View>
  );

  if (status === 'loading') {
    return (
      <View style={styles.container} testID="state.sharedNote.loading">
        {renderHeader()}
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.hint}>正在加载分享…</Text>
        </View>
      </View>
    );
  }

  if (status === 'error') {
    return (
      <View style={styles.container} testID="state.sharedNote.error">
        {renderHeader()}
        <View style={styles.center}>
          <Icon name="error-outline" size={48} color={colors.danger || '#d32f2f'} />
          <Text style={styles.errorText} testID="text.sharedNote.error">
            {error || '分享不可用'}
          </Text>
          <TouchableOpacity
            style={styles.primaryButton}
            testID="action.sharedNote.retry"
            accessibilityRole="button"
            accessibilityLabel="重试"
            onPress={load}
          >
            <Text style={styles.primaryButtonText}>重试</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (status === 'password') {
    return (
      <KeyboardAvoidingView
        style={styles.container}
        testID="state.sharedNote.password"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {renderHeader()}
        <View style={styles.center}>
          <Icon name="lock-outline" size={48} color={colors.primary} />
          <Text style={styles.title}>该分享受密码保护</Text>
          <Text style={styles.hint}>输入分享者提供的密码后查看笔记</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="访问密码"
            placeholderTextColor={colors.textLight}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            testID="input.sharedNote.password"
            accessibilityLabel="访问密码"
          />
          {error ? (
            <Text style={styles.inlineError} testID="text.sharedNote.passwordError">
              {error}
            </Text>
          ) : null}
          <TouchableOpacity
            style={[styles.primaryButton, submitting && styles.buttonDisabled]}
            testID="action.sharedNote.verify"
            accessibilityRole="button"
            accessibilityLabel="查看笔记"
            disabled={submitting}
            onPress={handleVerify}
          >
            {submitting ? (
              <ActivityIndicator
                color={colors.onPrimary || colors.white || '#fff'}
              />
            ) : (
              <Text style={styles.primaryButtonText}>查看笔记</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    );
  }

  const noteType = note?.note_type || 'text';
  const unsupported = UNSUPPORTED_TYPES.has(noteType) && !note?.content;

  return (
    <View style={styles.container} testID="state.sharedNote.content">
      {renderHeader()}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.noteTitle} testID="text.sharedNote.title">
          {note?.title || share?.note_title || '未命名笔记'}
        </Text>
        <Text style={styles.meta}>
          分享自零屿笔记{noteType === 'markdown' ? ' · Markdown' : ''}
          {note?.updated_at ? ` · 更新于 ${new Date(note.updated_at).toLocaleString()}` : ''}
        </Text>
        {unsupported ? (
          <Text style={styles.hint} testID="text.sharedNote.unsupported">
            该类型笔记暂不支持只读预览，请在应用内打开原始笔记。
          </Text>
        ) : (
          <Text style={styles.noteBody} selectable testID="text.sharedNote.content">
            {note?.content || '（无内容）'}
          </Text>
        )}
      </ScrollView>
    </View>
  );
};

const getStyles = (colors, insets) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background || '#fff',
      paddingTop: insets?.top || 0,
    },
    header: {
      height: 52,
      paddingHorizontal: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      borderBottomWidth: 1,
      borderBottomColor: colors.border || '#e0e0e0',
    },
    backButton: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: colors.text || '#222',
    },
    center: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
      paddingBottom: insets?.bottom || 0,
    },
    title: {
      marginTop: 16,
      fontSize: 20,
      fontWeight: '600',
      color: colors.text || '#222',
      textAlign: 'center',
    },
    hint: {
      marginTop: 10,
      fontSize: 14,
      color: colors.textLight || '#777',
      textAlign: 'center',
      lineHeight: 20,
    },
    errorText: {
      marginTop: 16,
      fontSize: 15,
      color: colors.danger || '#d32f2f',
      textAlign: 'center',
      lineHeight: 22,
    },
    inlineError: {
      marginTop: 10,
      fontSize: 13,
      color: colors.danger || '#d32f2f',
      textAlign: 'center',
    },
    input: {
      marginTop: 20,
      width: '100%',
      borderWidth: 1,
      borderColor: colors.border || '#e0e0e0',
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: colors.text || '#222',
    },
    primaryButton: {
      marginTop: 20,
      minWidth: 140,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 8,
      backgroundColor: colors.primary || '#1976d2',
      alignItems: 'center',
      justifyContent: 'center',
    },
    buttonDisabled: {
      opacity: 0.6,
    },
    primaryButtonText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.onPrimary || colors.white || '#fff',
    },
    content: {
      padding: 20,
      paddingBottom: 40,
    },
    noteTitle: {
      fontSize: 24,
      fontWeight: '700',
      color: colors.text || '#222',
      lineHeight: 32,
    },
    meta: {
      marginTop: 8,
      fontSize: 12,
      color: colors.textLight || '#777',
    },
    noteBody: {
      marginTop: 20,
      fontSize: 16,
      lineHeight: 26,
      color: colors.text || '#222',
    },
  });

export default withHorizontalSafeArea(SharedNoteScreen);
