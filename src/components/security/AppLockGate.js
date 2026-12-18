/**
 * 应用锁门禁（NA-EXT-07）。
 *
 * 子页面始终挂载（避免锁屏时丢失导航/编辑状态），锁定时用绝对定位遮罩
 * 覆盖并拦截触摸。锁定时机：
 * - 冷启动且 `appLockEnabled`；
 * - 从后台回到前台且开启自动锁屏、离开时长达到 `autoLockTimeout`。
 *
 * `AppLockGateView` 不依赖 Redux，便于单测；`AppLockGate` 负责读设置。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useSelector } from 'react-redux';
import AppLockScreen from './AppLockScreen';
import securityService, {
  DEFAULT_SECURITY_SETTINGS,
} from '../../services/security/securityService';

export const AppLockGateView = ({
  enabled = false,
  biometricEnabled = false,
  autoLockEnabled = false,
  autoLockTimeout = DEFAULT_SECURITY_SETTINGS.autoLockTimeout,
  service = securityService,
  children,
}) => {
  const [locked, setLocked] = useState(Boolean(enabled));
  const appStateRef = useRef(AppState.currentState);
  const backgroundAtRef = useRef(null);

  // 设置开关变化时立即生效：开启即锁定，关闭即解锁。
  useEffect(() => {
    setLocked(Boolean(enabled));
    if (!enabled) {
      backgroundAtRef.current = null;
    }
  }, [enabled]);

  // 开关已开但 Keychain 里没有 PIN（例如用户清空钥匙串）时不能把用户锁死，
  // 校验失败按未启用处理。
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let cancelled = false;
    Promise.resolve(service.hasPin())
      .then(hasPin => {
        if (!cancelled && hasPin === false) {
          setLocked(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLocked(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, service]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (nextState === 'background' || nextState === 'inactive') {
        backgroundAtRef.current = Date.now();
        return;
      }

      if (
        nextState === 'active' &&
        previousState !== 'active' &&
        enabled &&
        autoLockEnabled &&
        backgroundAtRef.current
      ) {
        const elapsed = Date.now() - backgroundAtRef.current;
        backgroundAtRef.current = null;
        if (elapsed >= Number(autoLockTimeout || 0)) {
          setLocked(true);
        }
      }
    });

    return () => {
      subscription?.remove?.();
    };
  }, [autoLockEnabled, autoLockTimeout, enabled]);

  const handleUnlocked = useCallback(() => setLocked(false), []);

  return (
    <View style={styles.container}>
      {children}
      {enabled && locked ? (
        <View
          style={[StyleSheet.absoluteFill, styles.overlay]}
          accessibilityViewIsModal
          importantForAccessibility="yes"
          testID="overlay.appLock"
        >
          <AppLockScreen
            biometricEnabled={biometricEnabled}
            onUnlocked={handleUnlocked}
          />
        </View>
      ) : null}
    </View>
  );
};

const AppLockGate = ({ children }) => {
  const stored = useSelector(state => state.settings?.security);
  const security = { ...DEFAULT_SECURITY_SETTINGS, ...(stored || {}) };
  return (
    <AppLockGateView
      enabled={security.appLockEnabled === true}
      biometricEnabled={security.biometricEnabled === true}
      autoLockEnabled={security.autoLockEnabled === true}
      autoLockTimeout={security.autoLockTimeout}
    >
      {children}
    </AppLockGateView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  overlay: {
    zIndex: 9999,
    elevation: 9999,
  },
});

export default AppLockGate;
