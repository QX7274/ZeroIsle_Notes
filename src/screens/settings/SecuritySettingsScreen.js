/**
 * 应用锁、生物识别与内容保护设置（NA-EXT-07）。
 *
 * 只放真实生效的开关：应用锁 PIN、自动锁屏、生物识别、截屏保护、剪贴板保护、
 * 内容水印与 Realm 数据库加密。截屏保护在 Android 上是系统级阻止，在 iOS 上只能
 * 检测与隐藏后台预览，页面按平台给出准确说明，不把检测写成阻止。
 *
 * Realm 数据库加密不在当前进程换库：开关只写“下次启动生效”的请求，冷启动时
 * 由 realmEncryptionService 复制到新库；原明文库保留，失败会回退并显示原因。
 *
 * PIN 以 bcrypt 哈希存 Keychain，Redux 仅保存开关与超时；忘记 PIN 无法找回，
 * 这是当前版本的明确边界（没有账号密码校验/服务端重置通道）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  TouchableOpacity,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from '../../context/ThemeContext';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';
import { updateSettings } from '../../redux/slices/settingsSlice';
import securityService, {
  DEFAULT_SECURITY_SETTINGS,
  isValidPin,
  normalizePin,
} from '../../services/security/securityService';
import contentProtectionService, {
  DEFAULT_CONTENT_PROTECTION_SETTINGS,
  MAX_WATERMARK_LENGTH,
  normalizeWatermarkText,
} from '../../services/security/contentProtectionService';
import realmEncryptionService from '../../services/security/realmEncryptionService';
import { modalAnimationType } from '../../utils/motion';

const TIMEOUT_OPTIONS = [
  { value: 60000, label: '1 分钟' },
  { value: 300000, label: '5 分钟' },
  { value: 900000, label: '15 分钟' },
  { value: 1800000, label: '30 分钟' },
];

const FALLBACK_COLORS = {
  background: '#F3F8FF',
  card: '#FFFFFF',
  text: '#111827',
  textSecondary: '#6B7280',
  primary: '#2563EB',
  border: '#E5E7EB',
  error: '#DC2626',
};

const SecuritySettingsScreen = ({ navigation }) => {
  const { theme } = useTheme();
  const colors = theme?.colors || FALLBACK_COLORS;
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const settings = useSelector(state => state.settings || {});
  const security = useMemo(
    () => ({
      ...DEFAULT_SECURITY_SETTINGS,
      ...DEFAULT_CONTENT_PROTECTION_SETTINGS,
      ...(settings.security || {}),
    }),
    [settings.security],
  );

  const [pinConfigured, setPinConfigured] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [pinDialog, setPinDialog] = useState({ visible: false, mode: 'setup' });
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [realmEncryption, setRealmEncryption] = useState({
    state: 'loading',
    available: true,
    enabled: false,
    pending: false,
    lastError: '',
  });
  const [realmEncryptionBusy, setRealmEncryptionBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    securityService.hasPin().then(hasPin => {
      if (!cancelled) {
        setPinConfigured(Boolean(hasPin));
      }
    });
    securityService.isBiometricAvailable().then(available => {
      if (!cancelled) {
        setBiometricAvailable(Boolean(available));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    realmEncryptionService
      .getRealmEncryptionStatus()
      .then(status => {
        if (!cancelled) {
          setRealmEncryption(status);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setRealmEncryption({
            state: 'unavailable',
            available: false,
            enabled: false,
            pending: false,
            error: error?.message || '读取数据库加密状态失败',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSecurity = useCallback(
    patch => {
      dispatch(
        updateSettings({
          ...settings,
          security: { ...security, ...patch },
        }),
      );
    },
    [dispatch, security, settings],
  );

  const closePinDialog = useCallback(() => {
    setPinDialog(current => ({ ...current, visible: false }));
    setPin('');
    setPinConfirm('');
    setPinError('');
    setPinBusy(false);
  }, []);

  const openPinDialog = useCallback(mode => {
    setPin('');
    setPinConfirm('');
    setPinError('');
    setPinDialog({ visible: true, mode });
  }, []);

  const handlePinSubmit = useCallback(async () => {
    if (pinBusy) {
      return;
    }
    setPinError('');

    if (pinDialog.mode === 'disable') {
      setPinBusy(true);
      const ok = await securityService.verifyPin(pin);
      setPinBusy(false);
      if (!ok) {
        setPinError('PIN 不正确，无法关闭应用锁');
        return;
      }
      await securityService.clearPin();
      await securityService.disableBiometric();
      setPinConfigured(false);
      updateSecurity({
        appLockEnabled: false,
        biometricEnabled: false,
        autoLockEnabled: false,
      });
      closePinDialog();
      showToast.success('应用锁已关闭');
      return;
    }

    if (!isValidPin(pin)) {
      setPinError('PIN 需为 4-6 位数字');
      return;
    }
    if (pin !== pinConfirm) {
      setPinError('两次输入的 PIN 不一致');
      return;
    }

    setPinBusy(true);
    try {
      await securityService.setPin(pin);
    } catch (error) {
      setPinBusy(false);
      setPinError(error?.message || '保存 PIN 失败，请重试');
      return;
    }
    setPinBusy(false);
    setPinConfigured(true);
    if (pinDialog.mode === 'setup') {
      updateSecurity({ appLockEnabled: true });
    }
    closePinDialog();
    showToast.success(
      pinDialog.mode === 'change' ? 'PIN 已更新' : '应用锁已开启',
    );
  }, [
    closePinDialog,
    pin,
    pinBusy,
    pinConfirm,
    pinDialog.mode,
    updateSecurity,
  ]);

  const handleAppLockToggle = useCallback(
    async value => {
      if (value) {
        const hasPin = await securityService.hasPin();
        if (hasPin) {
          updateSecurity({ appLockEnabled: true });
          showToast.success('应用锁已开启');
          return;
        }
        openPinDialog('setup');
        return;
      }
      openPinDialog('disable');
    },
    [openPinDialog, updateSecurity],
  );

  const handleBiometricToggle = useCallback(
    async value => {
      if (!security.appLockEnabled) {
        showToast.warning('请先开启应用锁');
        return;
      }
      if (value) {
        if (!biometricAvailable) {
          showToast.error('当前设备未录入可用的指纹或面容');
          return;
        }
        try {
          await securityService.enableBiometric();
          updateSecurity({ biometricEnabled: true });
          showToast.success('生物识别解锁已开启');
        } catch (error) {
          showToast.error(
            error?.message
              ? `启用生物识别失败：${error.message}`
              : '启用生物识别失败，请稍后重试',
          );
        }
        return;
      }
      await securityService.disableBiometric();
      updateSecurity({ biometricEnabled: false });
      showToast.info('生物识别解锁已关闭');
    },
    [biometricAvailable, security.appLockEnabled, updateSecurity],
  );

  const handleScreenshotToggle = useCallback(
    async value => {
      if (!value) {
        updateSecurity({ screenshotProtection: false });
        try {
          await contentProtectionService.applyScreenshotProtection(false);
        } catch (error) {
          console.warn('[SecuritySettings] 关闭截屏保护失败:', error);
        }
        showToast.info('截屏保护已关闭');
        return;
      }
      try {
        const result = await contentProtectionService.applyScreenshotProtection(
          true,
        );
        if (!result.supported) {
          showToast.error(result.reason || '当前安装包不支持截屏保护');
          return;
        }
        updateSecurity({ screenshotProtection: true });
        if (result.mode === 'detect') {
          showToast.info(
            result.reason ||
              'iOS 无法阻止系统截屏，已开启截屏检测与后台内容隐藏',
          );
        } else if (result.mode === 'prevent') {
          showToast.success('截屏保护已开启，将阻止截屏与录屏');
        } else {
          showToast.warning('截屏保护未能生效，请稍后重试');
        }
      } catch (error) {
        showToast.error(
          error?.message
            ? `开启截屏保护失败：${error.message}`
            : '开启截屏保护失败，请稍后重试',
        );
      }
    },
    [updateSecurity],
  );

  const handleClipboardToggle = useCallback(
    value => {
      updateSecurity({ clipboardProtection: value });
      showToast.success(value ? '剪贴板保护已开启' : '剪贴板保护已关闭');
    },
    [updateSecurity],
  );

  const handleWatermarkToggle = useCallback(
    value => {
      const patch = { watermarkEnabled: value };
      if (value && !normalizeWatermarkText(security.watermarkText)) {
        patch.watermarkText = DEFAULT_CONTENT_PROTECTION_SETTINGS.watermarkText;
      }
      updateSecurity(patch);
      showToast.success(value ? '内容水印已开启' : '内容水印已关闭');
    },
    [security.watermarkText, updateSecurity],
  );

  const handleWatermarkTextChange = useCallback(
    value => {
      updateSecurity({
        watermarkText: String(value == null ? '' : value).slice(
          0,
          MAX_WATERMARK_LENGTH,
        ),
      });
    },
    [updateSecurity],
  );

  const handleRealmEncryptionToggle = useCallback(
    async nextValue => {
      if (realmEncryptionBusy) {
        return;
      }
      setRealmEncryptionBusy(true);
      try {
        if (!nextValue) {
          if (realmEncryption.state === 'pending-enable') {
            const status =
              await realmEncryptionService.cancelRealmEncryptionRequest();
            setRealmEncryption(status);
            showToast.info('已取消数据库加密，重启后仍使用明文库');
            return;
          }
          if (realmEncryption.state === 'pending-disable') {
            const status =
              await realmEncryptionService.cancelRealmEncryptionRequest();
            setRealmEncryption(status);
            showToast.info('已取消解密，数据库保持加密');
            return;
          }
          const status =
            await realmEncryptionService.requestRealmDecryption();
          setRealmEncryption(status);
          Alert.alert(
            '解密将在下次启动生效',
            '下次启动会把加密数据复制到新的明文库并移除密钥，加密文件保留。请完全退出后重新打开应用。',
            [{ text: '知道了' }],
          );
          return;
        }

        if (realmEncryption.state === 'pending-disable') {
          const status =
            await realmEncryptionService.cancelRealmEncryptionRequest();
          setRealmEncryption(status);
          showToast.info('已取消解密，数据库保持加密');
          return;
        }
        if (
          realmEncryption.state === 'encrypted' ||
          realmEncryption.state === 'pending-enable'
        ) {
          return;
        }

        const status = await realmEncryptionService.requestRealmEncryption();
        setRealmEncryption(status);
        Alert.alert(
          '加密将在下次启动生效',
          '现有数据会复制到新的加密库，原明文库保留作为备份。请完全退出后重新打开应用。密钥存于系统 Keychain，丢失后本地数据库将无法解密。',
          [{ text: '知道了' }],
        );
      } catch (error) {
        showToast.error(
          error?.message
            ? `数据库加密操作失败：${error.message}`
            : '数据库加密操作失败，请稍后重试',
        );
      } finally {
        setRealmEncryptionBusy(false);
      }
    },
    [realmEncryption.state, realmEncryptionBusy],
  );

  const realmEncryptionSwitchValue =
    realmEncryption.state === 'encrypted' ||
    realmEncryption.state === 'pending-enable' ||
    realmEncryption.state === 'pending-disable';

  const realmEncryptionHint = (() => {
    switch (realmEncryption.state) {
      case 'loading':
        return '正在读取数据库加密状态…';
      case 'unavailable':
        return '系统 Keychain 不可用，无法安全保存加密密钥';
      case 'pending-enable':
        return '已安排加密，重启应用后生效；重启前数据仍为明文';
      case 'pending-disable':
        return '已安排解密，重启应用后生效';
      case 'encrypted':
        return '本地 Realm 已加密，密钥存于系统 Keychain';
      default:
        return '开启后下次启动生效；原明文库保留作为备份';
    }
  })();

  const rowStyle = [
    styles.row,
    { backgroundColor: colors.card, borderColor: colors.border },
  ];
  const disabledOpacity = { opacity: 0.45 };

  return (
    <SafeAreaView
      style={[styles.page, { backgroundColor: colors.background }]}
      testID="screen.security"
    >
      <View
        style={[
          styles.header,
          { paddingTop: Math.max(insets.top, 8), backgroundColor: colors.card },
        ]}
      >
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.security.back"
        />
        <Text style={[styles.headerTitle, { color: colors.text }]}>
          安全与隐私
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          笔记加密
        </Text>
        <TouchableOpacity
          style={rowStyle}
          onPress={() => navigation.navigate('NoteEncryption')}
          accessibilityRole="button"
          accessibilityLabel="笔记加密与恢复码"
          testID="action.security.noteEncryption"
        >
          <View style={styles.rowIcon}>
            <Icon name="enhanced-encryption" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              笔记加密与恢复码
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              管理本机笔记密钥，生成或输入恢复码
            </Text>
          </View>
          <Icon name="chevron-right" size={22} color={colors.textSecondary} />
        </TouchableOpacity>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          应用锁
        </Text>
        <View style={rowStyle}>
          <View style={styles.rowIcon}>
            <Icon name="lock" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>应用锁</Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              {pinConfigured ? '已设置 PIN，启动时需解锁' : '开启后启动应用需输入 PIN'}
            </Text>
          </View>
          <Switch
            value={security.appLockEnabled === true}
            onValueChange={handleAppLockToggle}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={security.appLockEnabled ? colors.primary : colors.card}
            testID="switch.security.appLock"
          />
        </View>

        {pinConfigured ? (
          <TouchableOpacity
            style={[styles.inlineAction, { borderColor: colors.border }]}
            onPress={() => openPinDialog('change')}
            accessibilityRole="button"
            testID="action.security.changePin"
          >
            <Icon name="password" size={20} color={colors.primary} />
            <Text style={[styles.inlineActionText, { color: colors.primary }]}>
              修改 PIN
            </Text>
          </TouchableOpacity>
        ) : null}
        <Text style={[styles.footnote, { color: colors.textSecondary }]}>
          PIN 只保存加密哈希，忘记后无法找回；请牢记或定期更换。
        </Text>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          自动锁屏
        </Text>
        <View style={[rowStyle, !security.appLockEnabled && disabledOpacity]}>
          <View style={styles.rowIcon}>
            <Icon name="timer" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>离开后自动锁定</Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              从后台回到前台超过所选时长时重新验证
            </Text>
          </View>
          <Switch
            value={security.autoLockEnabled === true}
            onValueChange={value => updateSecurity({ autoLockEnabled: value })}
            disabled={!security.appLockEnabled}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={security.autoLockEnabled ? colors.primary : colors.card}
            testID="switch.security.autoLock"
          />
        </View>

        <View style={styles.timeoutRow}>
          {TIMEOUT_OPTIONS.map(option => {
            const selected = Number(security.autoLockTimeout) === option.value;
            const disabled = !security.appLockEnabled || !security.autoLockEnabled;
            return (
              <TouchableOpacity
                key={option.value}
                style={[
                  styles.timeoutChip,
                  {
                    borderColor: selected ? colors.primary : colors.border,
                    backgroundColor: selected
                      ? colors.primary + '18'
                      : colors.card,
                    opacity: disabled ? 0.45 : 1,
                  },
                ]}
                onPress={() => updateSecurity({ autoLockTimeout: option.value })}
                disabled={disabled}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled }}
                testID={`action.security.timeout.${option.value / 60000}`}
              >
                <Text
                  style={{
                    color: selected ? colors.primary : colors.text,
                    fontSize: 13,
                  }}
                >
                  {option.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          生物识别
        </Text>
        <View style={[rowStyle, !security.appLockEnabled && disabledOpacity]}>
          <View style={styles.rowIcon}>
            <Icon name="fingerprint" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              指纹 / 面容解锁
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              {biometricAvailable
                ? '系统验证通过后直接进入应用，PIN 仍可兜底'
                : '当前设备未检测到已录入的生物识别'}
            </Text>
          </View>
          <Switch
            value={security.biometricEnabled === true}
            onValueChange={handleBiometricToggle}
            disabled={!security.appLockEnabled || !biometricAvailable}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={security.biometricEnabled ? colors.primary : colors.card}
            testID="switch.security.biometric"
          />
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          内容保护
        </Text>
        <View style={rowStyle}>
          <View style={styles.rowIcon}>
            <Icon name="screenshot" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              截屏保护
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              {Platform.OS === 'ios'
                ? 'iOS 无法阻止系统截屏；开启后检测并提醒，切换应用时隐藏内容'
                : '阻止截屏、录屏与任务切换器预览'}
            </Text>
          </View>
          <Switch
            value={security.screenshotProtection === true}
            onValueChange={handleScreenshotToggle}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={
              security.screenshotProtection ? colors.primary : colors.card
            }
            testID="switch.security.screenshotProtection"
          />
        </View>

        <View style={rowStyle}>
          <View style={styles.rowIcon}>
            <Icon name="content-paste" size={22} color={colors.primary} />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              剪贴板保护
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              应用进入后台时清空系统剪贴板，不读取已复制内容
            </Text>
          </View>
          <Switch
            value={security.clipboardProtection === true}
            onValueChange={handleClipboardToggle}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={
              security.clipboardProtection ? colors.primary : colors.card
            }
            testID="switch.security.clipboardProtection"
          />
        </View>

        <View style={rowStyle}>
          <View style={styles.rowIcon}>
            <Icon
              name="branding-watermark"
              size={22}
              color={colors.primary}
            />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              内容水印
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              在页面平铺半透明水印，便于追溯截图来源
            </Text>
          </View>
          <Switch
            value={security.watermarkEnabled === true}
            onValueChange={handleWatermarkToggle}
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={security.watermarkEnabled ? colors.primary : colors.card}
            testID="switch.security.watermark"
          />
        </View>

        {security.watermarkEnabled ? (
          <TextInput
            style={[
              styles.watermarkInput,
              {
                color: colors.text,
                borderColor: colors.border,
                backgroundColor: colors.background,
              },
            ]}
            value={security.watermarkText || ''}
            onChangeText={handleWatermarkTextChange}
            placeholder="水印文字，最多 30 字"
            placeholderTextColor={colors.textSecondary}
            maxLength={MAX_WATERMARK_LENGTH}
            returnKeyType="done"
            testID="input.security.watermarkText"
          />
        ) : null}

        <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
          数据库加密
        </Text>
        <View style={rowStyle}>
          <View style={styles.rowIcon}>
            <Icon
              name="enhanced-encryption"
              size={22}
              color={colors.primary}
            />
          </View>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: colors.text }]}>
              本地数据库加密
            </Text>
            <Text style={[styles.rowHint, { color: colors.textSecondary }]}>
              {realmEncryptionHint}
            </Text>
          </View>
          <Switch
            value={realmEncryptionSwitchValue}
            onValueChange={handleRealmEncryptionToggle}
            disabled={
              realmEncryptionBusy ||
              realmEncryption.state === 'loading' ||
              realmEncryption.state === 'unavailable'
            }
            trackColor={{ false: colors.border, true: colors.primary + '80' }}
            thumbColor={
              realmEncryptionSwitchValue ? colors.primary : colors.card
            }
            testID="switch.security.realmEncryption"
          />
        </View>

        {realmEncryption.lastError || realmEncryption.error ? (
          <Text
            style={[styles.realmEncryptionError, { color: colors.error }]}
            testID="state.security.realmEncryptionError"
          >
            {realmEncryption.lastError || realmEncryption.error}
          </Text>
        ) : null}

        <View style={[styles.notice, { borderColor: colors.border }]}>
          <Icon name="info-outline" size={18} color={colors.textSecondary} />
          <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
            加密使用 Realm 原生 AES-256，密钥只存系统 Keychain，丢失后本地数据库
            无法解密。开启或关闭都需要完全退出并重新启动应用；原数据库文件会保留，
            不会在迁移时覆盖。
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={pinDialog.visible}
        transparent
        animationType={modalAnimationType('fade')}
        onRequestClose={closePinDialog}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>
              {pinDialog.mode === 'disable'
                ? '关闭应用锁'
                : pinDialog.mode === 'change'
                  ? '修改 PIN'
                  : '设置 PIN'}
            </Text>
            <Text style={[styles.modalHint, { color: colors.textSecondary }]}>
              {pinDialog.mode === 'disable'
                ? '输入当前 PIN 以确认关闭'
                : 'PIN 为 4-6 位数字，仅保存在本机 Keychain'}
            </Text>

            <TextInput
              style={[
                styles.modalInput,
                {
                  color: colors.text,
                  borderColor: pinError ? colors.error : colors.border,
                  backgroundColor: colors.background,
                },
              ]}
              value={pin}
              onChangeText={value => {
                setPin(normalizePin(value));
                if (pinError) {
                  setPinError('');
                }
              }}
              placeholder={pinDialog.mode === 'disable' ? '当前 PIN' : '输入 PIN'}
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
              editable={!pinBusy}
              autoFocus
              testID="input.security.pin"
            />

            {pinDialog.mode !== 'disable' ? (
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    color: colors.text,
                    borderColor: pinError ? colors.error : colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
                value={pinConfirm}
                onChangeText={value => {
                  setPinConfirm(normalizePin(value));
                  if (pinError) {
                    setPinError('');
                  }
                }}
                placeholder="再次输入 PIN"
                placeholderTextColor={colors.textSecondary}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                editable={!pinBusy}
                testID="input.security.pinConfirm"
              />
            ) : null}

            {pinError ? (
              <Text style={[styles.modalError, { color: colors.error }]} testID="state.security.pinError">
                {pinError}
              </Text>
            ) : null}

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={[styles.modalButton, { borderColor: colors.border }]}
                onPress={closePinDialog}
                disabled={pinBusy}
                testID="action.security.pin.cancel"
              >
                <Text style={{ color: colors.text }}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalButton,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                    opacity: pinBusy ? 0.6 : 1,
                  },
                ]}
                onPress={handlePinSubmit}
                disabled={pinBusy}
                testID="action.security.pin.save"
              >
                {pinBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={{ color: '#FFFFFF', fontWeight: '600' }}>
                    {pinDialog.mode === 'disable' ? '确认关闭' : '保存'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  page: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginLeft: 4,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 16,
    marginBottom: 8,
    marginLeft: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  rowIcon: {
    width: 34,
    alignItems: 'flex-start',
  },
  rowInfo: {
    flex: 1,
    paddingRight: 10,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowHint: {
    fontSize: 12,
    marginTop: 3,
    lineHeight: 17,
  },
  inlineAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 11,
    marginTop: 10,
  },
  inlineActionText: {
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 6,
  },
  footnote: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    marginHorizontal: 4,
  },
  timeoutRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 10,
    marginBottom: 4,
  },
  timeoutChip: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 7,
    marginRight: 8,
    marginBottom: 8,
  },
  notice: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 22,
    alignItems: 'flex-start',
  },
  watermarkInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    marginTop: 10,
  },
  realmEncryptionError: {
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
    marginHorizontal: 4,
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    marginLeft: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalHint: {
    fontSize: 13,
    marginTop: 6,
    marginBottom: 14,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 16,
    letterSpacing: 4,
    marginBottom: 10,
  },
  modalError: {
    fontSize: 12,
    marginBottom: 8,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 8,
  },
  modalButton: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    marginLeft: 10,
    minWidth: 88,
    alignItems: 'center',
  },
});

export default SecuritySettingsScreen;
