/**
 * 应用锁解锁界面（NA-EXT-07）。
 *
 * 覆盖在应用最上层：输入本地 PIN 解锁；启用生物识别时额外提供系统验证按钮，
 * 并在首次显示时自动调起一次系统验证。PIN 始终保留为兜底，生物识别失败
 * 不会把用户锁死。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import {
  authenticateBiometric,
  normalizePin,
  verifyPin,
} from '../../services/security/securityService';

const FALLBACK_COLORS = {
  background: '#F3F8FF',
  card: '#FFFFFF',
  text: '#111827',
  textSecondary: '#6B7280',
  primary: '#2563EB',
  border: '#D1D5DB',
  error: '#DC2626',
};

const AppLockScreen = ({
  biometricEnabled = false,
  onUnlocked,
  autoPromptBiometric = true,
}) => {
  const { theme } = useTheme();
  const colors = theme?.colors || FALLBACK_COLORS;
  const insets = useSafeAreaInsets();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const autoPromptedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const unlock = useCallback(() => {
    if (mountedRef.current) {
      setBusy(false);
      setPin('');
      onUnlocked?.();
    }
  }, [onUnlocked]);

  const handlePinUnlock = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    const ok = await verifyPin(pin);
    if (!mountedRef.current) {
      return;
    }
    if (ok) {
      unlock();
      return;
    }
    setBusy(false);
    setError('PIN 不正确，请重试');
  }, [busy, pin, unlock]);

  const handleBiometricUnlock = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError('');
    const ok = await authenticateBiometric();
    if (!mountedRef.current) {
      return;
    }
    if (ok) {
      unlock();
      return;
    }
    setBusy(false);
    setError('生物识别未通过，请使用 PIN 解锁');
  }, [busy, unlock]);

  useEffect(() => {
    if (!biometricEnabled || !autoPromptBiometric || autoPromptedRef.current) {
      return;
    }
    autoPromptedRef.current = true;
    handleBiometricUnlock();
  }, [autoPromptBiometric, biometricEnabled, handleBiometricUnlock]);

  return (
    <KeyboardAvoidingView
      style={[styles.page, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      testID="screen.appLock"
    >
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            paddingTop: Math.max(insets.top, 24),
          },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: colors.primary + '18' }]}>
          <Icon name="lock" size={34} color={colors.primary} />
        </View>
        <Text style={[styles.title, { color: colors.text }]}>笔记已锁定</Text>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
          输入 PIN 继续使用零屿笔记
        </Text>

        <TextInput
          style={[
            styles.input,
            {
              color: colors.text,
              borderColor: error ? colors.error : colors.border,
              backgroundColor: colors.background,
            },
          ]}
          value={pin}
          onChangeText={value => {
            setPin(normalizePin(value));
            if (error) {
              setError('');
            }
          }}
          placeholder="4-6 位数字 PIN"
          placeholderTextColor={colors.textSecondary}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          editable={!busy}
          autoFocus
          testID="input.appLock.pin"
        />

        {error ? (
          <Text style={[styles.error, { color: colors.error }]} testID="state.appLock.error">
            {error}
          </Text>
        ) : null}

        <TouchableOpacity
          style={[
            styles.primaryButton,
            { backgroundColor: colors.primary, opacity: busy || !pin ? 0.6 : 1 },
          ]}
          onPress={handlePinUnlock}
          disabled={busy || !pin}
          accessibilityRole="button"
          accessibilityLabel="使用 PIN 解锁"
          testID="action.appLock.unlock"
        >
          {busy ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryButtonText}>解锁</Text>
          )}
        </TouchableOpacity>

        {biometricEnabled ? (
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={handleBiometricUnlock}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="使用生物识别解锁"
            testID="action.appLock.biometric"
          >
            <Icon name="fingerprint" size={22} color={colors.primary} />
            <Text style={[styles.secondaryButtonText, { color: colors.primary }]}>
              使用指纹 / 面容解锁
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
};

export default AppLockScreen;

const styles = StyleSheet.create({
  page: {
    flex: 1,
  },
  card: {
    flex: 1,
    borderWidth: 1,
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  iconWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 40,
    marginBottom: 16,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 8,
  },
  hint: {
    fontSize: 14,
    marginBottom: 24,
    textAlign: 'center',
  },
  input: {
    width: '100%',
    maxWidth: 320,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 20,
    letterSpacing: 8,
    textAlign: 'center',
  },
  error: {
    fontSize: 13,
    marginTop: 10,
    textAlign: 'center',
  },
  primaryButton: {
    width: '100%',
    maxWidth: 320,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 10,
    marginTop: 6,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 6,
  },
});
