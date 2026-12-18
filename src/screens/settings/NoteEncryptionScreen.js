/**
 * 笔记加密与恢复码设置（NA-EXT-06，恢复设计 2026-12-18）。
 *
 * 恢复码只在生成时显示一次；服务端只保存被恢复 KEK 包裹的主密钥密文，
 * 恢复码与主密钥绝不进入日志、Redux 或 Realm。本页提供：
 * - 查看本机密钥/服务端恢复记录状态与 key_id 比对；
 * - 首次生成恢复码（展示→确认已保存→上传）与重新生成（版本 +1）；
 * - 用恢复码在新设备/重装后恢复本机主密钥。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import Clipboard from '@react-native-clipboard/clipboard';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';
import { resolveLocalOwnerId } from '../../services/offline/getNotes';
import {
  commitRecovery,
  getRecoveryStatus,
  prepareRecovery,
  restoreMasterKey,
} from '../../services/security/noteRecoveryService';
import { isRecoveryCryptoAvailable } from '../../services/security/noteCryptoService';

const FALLBACK_COLORS = {
  background: '#F3F8FF',
  card: '#FFFFFF',
  text: '#111827',
  textSecondary: '#6B7280',
  primary: '#2563EB',
  border: '#E5E7EB',
  error: '#DC2626',
  warning: '#B45309',
  warningBackground: '#FEF3C7',
  success: '#047857',
};

const ERROR_MESSAGES = {
  RECOVERY_CODE_INVALID: '恢复码格式不正确，请检查前缀、长度和字符',
  RECOVERY_CODE_CHECKSUM_MISMATCH: '恢复码校验失败，请检查是否抄错',
  RECOVERY_CODE_REJECTED: '恢复码不正确或恢复记录已损坏',
  RECOVERY_KEY_CONFLICT: '本设备已有另一把笔记密钥，拒绝覆盖；请确认后再处理',
  RECOVERY_NOT_REGISTERED: '该账号尚未设置恢复码',
  NOTE_CRYPTO_UNAVAILABLE: '当前平台没有可用的加密模块，无法处理恢复码',
  NOTE_KEY_UNAVAILABLE: '本机 Keychain/Keystore 不可用，无法读取或保存笔记密钥',
  RECOVERY_BLOB_INVALID: '恢复记录格式无效，请刷新后重试',
};

export const describeRecoveryError = (error, fallback) => {
  const code = error && error.code;
  if (code && ERROR_MESSAGES[code]) {
    return ERROR_MESSAGES[code];
  }
  if (error && typeof error.message === 'string' && error.message) {
    return error.message;
  }
  return fallback;
};

const NoteEncryptionScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || FALLBACK_COLORS;
  const insets = useSafeAreaInsets();
  const mountedRef = useRef(true);

  const [userId, setUserId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState(null);
  const [cryptoAvailable, setCryptoAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState(null);
  const [codeInput, setCodeInput] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [restoreSuccess, setRestoreSuccess] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError('');
      const resolvedUserId = await resolveLocalOwnerId();
      if (!resolvedUserId) {
        throw new Error('未获取到当前登录用户，请先登录后重试');
      }
      if (mountedRef.current) {
        setUserId(String(resolvedUserId));
      }
      const nextStatus = await getRecoveryStatus({
        userId: String(resolvedUserId),
        scope: String(resolvedUserId),
      });
      if (mountedRef.current) {
        setStatus(nextStatus);
      }
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(
          describeRecoveryError(error, '读取密钥与恢复记录失败，请稍后重试'),
        );
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setCryptoAvailable(isRecoveryCryptoAvailable());
    loadStatus();
  }, [loadStatus]);

  const handleGenerate = useCallback(async () => {
    if (busy || !userId) {
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      const expectedVersion = status && status.remotePresent ? status.remoteVersion : 0;
      const prepared = await prepareRecovery({
        userId,
        scope: userId,
        expectedVersion,
      });
      if (mountedRef.current) {
        setPending({
          ...prepared,
          mode: expectedVersion === 0 ? 'create' : 'regenerate',
          previousVersion: expectedVersion,
        });
      }
    } catch (error) {
      if (mountedRef.current) {
        setActionError(describeRecoveryError(error, '生成恢复码失败，请稍后重试'));
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [busy, status, userId]);

  const handleConfirmSaved = useCallback(async () => {
    if (busy || !pending) {
      return;
    }
    setBusy(true);
    setActionError('');
    try {
      await commitRecovery({
        recovery: pending.recovery,
        expectedVersion: pending.expectedVersion,
      });
      if (mountedRef.current) {
        setPending(null);
      }
      showToast.success('恢复码已生效，请妥善保管');
      await loadStatus();
    } catch (error) {
      if (mountedRef.current) {
        setActionError(
          describeRecoveryError(
            error,
            '上传恢复码失败，恢复码仍有效，请检查网络后重试',
          ),
        );
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }, [busy, loadStatus, pending]);

  const handleCopyCode = useCallback(() => {
    if (!pending || !pending.recoveryCode) {
      return;
    }
    Clipboard.setString(pending.recoveryCode);
    showToast.info('恢复码已复制，使用后请记得清理剪贴板');
  }, [pending]);

  const handleCancelPending = useCallback(() => {
    if (busy || !pending) {
      return;
    }
    Alert.alert(
      '丢弃这组恢复码？',
      pending.mode === 'regenerate'
        ? '尚未上传，原有恢复码继续有效；丢弃后本次生成的新恢复码不会生效。'
        : '丢弃后不会上传恢复记录，设备丢失时将无法恢复加密笔记。',
      [
        { text: '继续保存', style: 'cancel' },
        {
          text: '丢弃',
          style: 'destructive',
          onPress: () => {
            setPending(null);
            setActionError('');
          },
        },
      ],
    );
  }, [busy, pending]);

  const handleRestore = useCallback(async () => {
    if (restoreBusy || !userId) {
      return;
    }
    if (!codeInput.trim()) {
      setRestoreError('请输入恢复码');
      return;
    }
    setRestoreBusy(true);
    setRestoreError('');
    setRestoreSuccess('');
    try {
      const result = await restoreMasterKey({
        code: codeInput,
        userId,
        scope: userId,
      });
      if (mountedRef.current) {
        setCodeInput('');
        setRestoreSuccess(
          result.alreadyPresent
            ? '本设备已持有该密钥，无需重复恢复'
            : '密钥已恢复，本机现在可以解密加密笔记',
        );
      }
      showToast.success(result.alreadyPresent ? '本设备已持有该密钥' : '笔记密钥已恢复');
      await loadStatus();
    } catch (error) {
      if (mountedRef.current) {
        setRestoreError(describeRecoveryError(error, '恢复密钥失败，请稍后重试'));
      }
    } finally {
      if (mountedRef.current) {
        setRestoreBusy(false);
      }
    }
  }, [codeInput, loadStatus, restoreBusy, userId]);

  const localKeyPresent = Boolean(status && status.localKeyPresent);
  const remotePresent = Boolean(status && status.remotePresent);
  const keyMatchesRemote = Boolean(status && status.keyMatchesRemote);
  const showMismatch = localKeyPresent && remotePresent && !keyMatchesRemote;
  const generateLabel = remotePresent ? '重新生成恢复码' : '生成恢复码';

  const rowStyle = [
    styles.card,
    { backgroundColor: colors.card, borderColor: colors.border },
  ];

  return (
    <SafeAreaView
      style={[styles.page, { backgroundColor: colors.background }]}
      testID="screen.noteEncryption"
    >
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top, 8), backgroundColor: colors.card },
        ]}
      >
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.noteEncryption.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>笔记加密</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={[rowStyle, styles.noticeCard]}>
          <Icon name="enhanced-encryption" size={22} color={colors.primary} />
          <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
            零屿服务器无法解密你的加密笔记，也无法帮你找回恢复码。请把恢复码保存在离线安全位置；
            丢失恢复码且设备损坏时，加密笔记将永久无法恢复。
          </Text>
        </View>

        {!cryptoAvailable ? (
          <View
            style={[
              styles.warningCard,
              { backgroundColor: colors.warningBackground, borderColor: colors.warning },
            ]}
            testID="text.noteEncryption.cryptoUnavailable"
          >
            <Text style={[styles.warningText, { color: colors.warning }]}>
              当前平台缺少恢复所需的原生加密模块，无法生成或使用恢复码。
            </Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              正在读取密钥与恢复记录…
            </Text>
          </View>
        ) : loadError ? (
          <View style={[rowStyle, styles.errorCard]} testID="text.noteEncryption.loadError">
            <Text style={[styles.errorText, { color: colors.error }]}>{loadError}</Text>
            <TouchableOpacity
              style={[styles.secondaryButton, { borderColor: colors.border }]}
              onPress={loadStatus}
              accessibilityRole="button"
              testID="action.noteEncryption.retryLoad"
            >
              <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>
                重试
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
              当前状态
            </Text>
            <View style={rowStyle}>
              <View style={styles.statusRow}>
                <Icon
                  name={localKeyPresent ? 'vpn-key' : 'key-off'}
                  size={22}
                  color={localKeyPresent ? colors.success : colors.warning}
                />
                <View style={styles.statusInfo}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>
                    {localKeyPresent ? '本机已持有笔记密钥' : '本机尚未持有笔记密钥'}
                  </Text>
                  <Text
                    style={[styles.rowHint, { color: colors.textSecondary }]}
                    testID="text.noteEncryption.localKeyStatus"
                  >
                    {localKeyPresent
                      ? '密钥保存在本机系统 Keychain/Keystore，不会上传到服务器'
                      : '新设备或重装后需要输入恢复码恢复密钥'}
                  </Text>
                  {localKeyPresent && status.localKeyId ? (
                    <Text style={[styles.monoSmall, { color: colors.textSecondary }]}>
                      密钥指纹：{status.localKeyId}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>

            <View style={[rowStyle, styles.sectionGap]}>
              <View style={styles.statusRow}>
                <Icon
                  name={remotePresent ? 'verified-user' : 'warning-amber'}
                  size={22}
                  color={remotePresent ? colors.success : colors.warning}
                />
                <View style={styles.statusInfo}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>
                    {remotePresent
                      ? `已设置恢复码（第 ${status.remoteVersion} 版）`
                      : '尚未设置恢复码'}
                  </Text>
                  <Text
                    style={[styles.rowHint, { color: colors.textSecondary }]}
                    testID="text.noteEncryption.remoteStatus"
                  >
                    {remotePresent
                      ? keyMatchesRemote
                        ? '本机密钥与服务端恢复记录一致'
                        : showMismatch
                          ? '本机密钥与服务端恢复记录不一致'
                          : '服务端只保存加密后的密钥记录，无法查看恢复码'
                      : '没有恢复码时，设备丢失将无法解密已加密笔记'}
                  </Text>
                </View>
              </View>
            </View>

            {showMismatch ? (
              <View
                style={[
                  styles.warningCard,
                  { backgroundColor: colors.warningBackground, borderColor: colors.warning },
                ]}
                testID="text.noteEncryption.keyMismatch"
              >
                <Text style={[styles.warningText, { color: colors.warning }]}>
                  本机密钥与服务端恢复记录不是同一把。请不要贸然覆盖：先确认哪台设备持有当前账号的正确密钥。
                </Text>
              </View>
            ) : null}

            {remotePresent && !localKeyPresent ? (
              <View
                style={[
                  styles.warningCard,
                  { backgroundColor: colors.warningBackground, borderColor: colors.warning },
                ]}
                testID="text.noteEncryption.restoreHint"
              >
                <Text style={[styles.warningText, { color: colors.warning }]}>
                  本设备还没有笔记密钥，请在下方输入恢复码以解密笔记。
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[
                styles.primaryButton,
                {
                  backgroundColor: colors.primary,
                  opacity:
                    busy ||
                    !cryptoAvailable ||
                    (remotePresent && !localKeyPresent) ||
                    showMismatch
                      ? 0.45
                      : 1,
                },
              ]}
              onPress={handleGenerate}
              disabled={
                busy ||
                !cryptoAvailable ||
                !userId ||
                Boolean(pending) ||
                (remotePresent && !localKeyPresent) ||
                showMismatch
              }
              accessibilityRole="button"
              testID="action.noteEncryption.generate"
            >
              {busy && !pending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Icon name="key" size={20} color="#FFFFFF" />
              )}
              <Text style={styles.primaryButtonText}>{generateLabel}</Text>
            </TouchableOpacity>
            {remotePresent && !localKeyPresent ? (
              <Text style={[styles.hint, { color: colors.textSecondary }]}>
                重新生成恢复码需要本机先持有笔记密钥。
              </Text>
            ) : null}

            {actionError ? (
              <Text
                style={[styles.errorText, styles.sectionGap, { color: colors.error }]}
                testID="text.noteEncryption.actionError"
              >
                {actionError}
              </Text>
            ) : null}

            {pending ? (
              <View
                style={[rowStyle, styles.codeCard, { borderColor: colors.primary }]}
                testID="card.noteEncryption.pendingCode"
              >
                <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                  {pending.mode === 'regenerate'
                    ? '新的恢复码（上传后旧恢复码失效）'
                    : '你的恢复码'}
                </Text>
                <Text style={[styles.warningText, { color: colors.warning }]}>
                  只显示这一次。请抄写或存入可信的密码管理器，不要截图或发给他人。
                </Text>
                <Text
                  style={[styles.codeText, { color: colors.text, borderColor: colors.border }]}
                  selectable
                  testID="text.noteEncryption.code"
                >
                  {pending.recoveryCode}
                </Text>
                <TouchableOpacity
                  style={[styles.secondaryButton, { borderColor: colors.border }]}
                  onPress={handleCopyCode}
                  accessibilityRole="button"
                  testID="action.noteEncryption.copy"
                >
                  <Icon name="content-copy" size={18} color={colors.primary} />
                  <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>
                    复制恢复码
                  </Text>
                </TouchableOpacity>
                <Text style={[styles.hint, { color: colors.textSecondary }]}>
                  复制后请在使用完毕时清理系统剪贴板。
                </Text>
                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    { backgroundColor: colors.primary, opacity: busy ? 0.45 : 1 },
                  ]}
                  onPress={handleConfirmSaved}
                  disabled={busy}
                  accessibilityRole="button"
                  testID="action.noteEncryption.confirmSaved"
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Icon name="check" size={20} color="#FFFFFF" />
                  )}
                  <Text style={styles.primaryButtonText}>我已安全保存</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.linkButton]}
                  onPress={handleCancelPending}
                  disabled={busy}
                  accessibilityRole="button"
                  testID="action.noteEncryption.cancelCode"
                >
                  <Text style={[styles.linkButtonText, { color: colors.textSecondary }]}>
                    取消并丢弃
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
              输入恢复码恢复密钥
            </Text>
            <View style={rowStyle}>
              <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
                恢复码格式：ZR1-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-CC。
                输入时大小写、空格和连字符均可忽略。
              </Text>
              <TextInput
                style={[
                  styles.codeInput,
                  {
                    color: colors.text,
                    borderColor: restoreError ? colors.error : colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
                value={codeInput}
                onChangeText={value => {
                  setCodeInput(value);
                  if (restoreError) {
                    setRestoreError('');
                  }
                  if (restoreSuccess) {
                    setRestoreSuccess('');
                  }
                }}
                placeholder="ZR1-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-XXXXXX-CC"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="characters"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                editable={!restoreBusy}
                testID="input.noteEncryption.recoveryCode"
              />
              {restoreError ? (
                <Text
                  style={[styles.errorText, { color: colors.error }]}
                  testID="text.noteEncryption.restoreError"
                >
                  {restoreError}
                </Text>
              ) : null}
              {restoreSuccess ? (
                <Text
                  style={[styles.successText, { color: colors.success }]}
                  testID="text.noteEncryption.restoreSuccess"
                >
                  {restoreSuccess}
                </Text>
              ) : null}
              <TouchableOpacity
                style={[
                  styles.primaryButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: restoreBusy || !cryptoAvailable || !userId ? 0.45 : 1,
                  },
                ]}
                onPress={handleRestore}
                disabled={restoreBusy || !cryptoAvailable || !userId}
                accessibilityRole="button"
                testID="action.noteEncryption.restore"
              >
                {restoreBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Icon name="lock-open" size={20} color="#FFFFFF" />
                )}
                <Text style={styles.primaryButtonText}>恢复密钥</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
  },
  headerTitle: { fontSize: 18, fontWeight: '600', marginLeft: 8 },
  content: { padding: 16, paddingBottom: 40 },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
  },
  noticeText: { flex: 1, marginLeft: 10, fontSize: 13, lineHeight: 19 },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 8,
    marginBottom: 8,
  },
  card: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  sectionGap: { marginTop: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'flex-start' },
  statusInfo: { flex: 1, marginLeft: 10 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowHint: { fontSize: 12, lineHeight: 18, marginTop: 4 },
  monoSmall: { fontSize: 11, marginTop: 6, fontFamily: 'Menlo' },
  warningCard: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 12,
  },
  warningText: { fontSize: 12, lineHeight: 18 },
  errorCard: { alignItems: 'stretch' },
  errorText: { fontSize: 13, lineHeight: 19 },
  successText: { fontSize: 13, lineHeight: 19 },
  hint: { fontSize: 12, lineHeight: 18, marginTop: 6 },
  centerBox: { alignItems: 'center', paddingVertical: 32 },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginTop: 12,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600', marginLeft: 8 },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 12,
  },
  secondaryButtonText: { fontSize: 14, fontWeight: '500', marginLeft: 6 },
  linkButton: { alignItems: 'center', paddingVertical: 10, marginTop: 4 },
  linkButtonText: { fontSize: 13 },
  codeCard: { marginTop: 12, padding: 16 },
  codeText: {
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 1,
    fontFamily: 'Menlo',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 10,
  },
  codeInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    fontSize: 14,
    marginTop: 10,
  },
});

export default NoteEncryptionScreen;
