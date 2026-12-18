/**
 * 内容保护全局层（NA-EXT-07）。
 *
 * 三项设置都在这里真正生效，且不提供“开了但没效果”的假开关：
 * - 截屏保护：启动/切换时调用原生模块。Android 用 FLAG_SECURE 阻止截屏与录屏；
 *   iOS 只能检测截屏/录屏并提示，同时在应用切到后台时盖一层隐私遮罩，避免任务
 *   切换器截图泄露内容。两端的差异由设置页按平台文案说明。
 * - 剪贴板保护：应用进入后台时清空系统剪贴板（只清空，不读取）。
 * - 内容水印：在应用内容上方平铺半透明水印，`pointerEvents="none"` 不拦截操作。
 *
 * 原生模块缺失时保持静默降级，不阻断应用启动；设置页会在用户开启时给出失败提示。
 */
import React, {useEffect, useRef, useState} from 'react';
import {
  AppState,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {useSelector} from 'react-redux';
import Icon from 'react-native-vector-icons/MaterialIcons';
import {useTheme} from '../../context/ThemeContext';
import {showToast} from '../common/ToastHelper';
import contentProtectionService, {
  DEFAULT_CONTENT_PROTECTION_SETTINGS,
  normalizeWatermarkText,
} from '../../services/security/contentProtectionService';

const WATERMARK_ROW_GAP = 112;
const WATERMARK_COLUMNS = 3;

const WatermarkOverlay = ({text, color = '#111827', opacity = 0.08}) => {
  const {height} = useWindowDimensions();
  const label = normalizeWatermarkText(text);
  if (!label) {
    return null;
  }
  const rows = Math.max(4, Math.ceil((height || 800) / WATERMARK_ROW_GAP) + 2);
  return (
    <View
      style={styles.watermarkLayer}
      pointerEvents="none"
      testID="overlay.contentWatermark"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {Array.from({length: rows}).map((_, rowIndex) => (
        <View
          key={`watermark-row-${rowIndex}`}
          style={[styles.watermarkRow, {top: rowIndex * WATERMARK_ROW_GAP - 48}]}
        >
          {Array.from({length: WATERMARK_COLUMNS}).map((__, columnIndex) => (
            <Text
              key={`watermark-${rowIndex}-${columnIndex}`}
              numberOfLines={1}
              style={[styles.watermarkText, {color, opacity}]}
            >
              {label}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
};

const ContentProtectionLayer = ({
  children,
  service = contentProtectionService,
  platform = Platform.OS,
}) => {
  const settings = useSelector(state => state.settings || {});
  const security = {
    ...DEFAULT_CONTENT_PROTECTION_SETTINGS,
    ...(settings.security || {}),
  };
  const [privacyCovered, setPrivacyCovered] = useState(false);
  const appStateRef = useRef(AppState.currentState);

  const themeContext = useTheme();
  const watermarkColor = themeContext?.theme?.colors?.text || '#111827';
  const coverColor = themeContext?.theme?.colors?.background || '#FFFFFF';

  useEffect(() => {
    let cancelled = false;
    Promise.resolve(
      service.applyScreenshotProtection(Boolean(security.screenshotProtection)),
    )
      .then(result => {
        if (
          !cancelled &&
          security.screenshotProtection &&
          result &&
          result.supported === false
        ) {
          console.warn(
            '[ContentProtectionLayer] 截屏保护不可用:',
            result.reason || '原生模块缺失',
          );
        }
      })
      .catch(error => {
        if (!cancelled) {
          console.warn('[ContentProtectionLayer] 应用截屏保护失败:', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [security.screenshotProtection, service]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', nextState => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (nextState === 'active') {
        setPrivacyCovered(false);
        return;
      }

      if (
        (nextState === 'inactive' || nextState === 'background') &&
        security.screenshotProtection &&
        platform === 'ios'
      ) {
        setPrivacyCovered(true);
      }

      if (
        nextState === 'background' &&
        previousState !== 'background' &&
        security.clipboardProtection
      ) {
        Promise.resolve(service.clearClipboard()).catch(error => {
          console.warn('[ContentProtectionLayer] 清空剪贴板失败:', error);
        });
      }
    });
    return () => {
      if (subscription && typeof subscription.remove === 'function') {
        subscription.remove();
      }
    };
  }, [
    platform,
    security.clipboardProtection,
    security.screenshotProtection,
    service,
  ]);

  useEffect(() => {
    if (!security.screenshotProtection) {
      return undefined;
    }
    return service.subscribeScreenSecurityEvents(
      {
        onScreenshot: () => {
          showToast.warning('检测到截屏，请注意保护敏感内容');
        },
        onCaptureChange: event => {
          if (event?.captured) {
            showToast.warning('屏幕正在被录制，请注意内容安全');
          } else {
            showToast.info('屏幕录制已结束');
          }
        },
      },
      {platform},
    );
  }, [platform, security.screenshotProtection, service]);

  return (
    <View style={styles.root}>
      {children}
      {security.watermarkEnabled ? (
        <WatermarkOverlay
          text={security.watermarkText}
          color={watermarkColor}
        />
      ) : null}
      {privacyCovered ? (
        <View
          style={[styles.privacyCover, {backgroundColor: coverColor}]}
          testID="overlay.privacyCover"
        >
          <Icon name="lock" size={34} color={watermarkColor} />
          <Text style={[styles.privacyCoverText, {color: watermarkColor}]}>
            零屿笔记
          </Text>
          <Text style={[styles.privacyCoverHint, {color: watermarkColor}]}>
            内容已隐藏
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  watermarkLayer: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  watermarkRow: {
    position: 'absolute',
    left: -80,
    right: -80,
    flexDirection: 'row',
    justifyContent: 'space-around',
    transform: [{rotate: '-20deg'}],
  },
  watermarkText: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 2,
  },
  privacyCover: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  privacyCoverText: {
    fontSize: 18,
    fontWeight: '600',
  },
  privacyCoverHint: {
    fontSize: 13,
    opacity: 0.6,
  },
});

export default ContentProtectionLayer;
export {WatermarkOverlay};
