import { modalAnimationType } from '../../utils/motion';
import React, { useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../context/ThemeContext';
import { useDispatch, useSelector } from 'react-redux';
import { Text } from '../../components/common/Typography';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { userApi } from '../../services/api';
import { setUserInfo } from '../../redux/slices/authSlice';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { showToast } from '../../components/common/ToastHelper';

const BindWechat = ({ navigation }) => {
  const { theme } = useTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const user = useSelector((state) => state.auth.user);
  const [loading, setLoading] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [confirmMode, setConfirmMode] = useState('bind');
  // AUD-G-006：绑定状态以 /auth/third-party/my_accounts/ 为准，并取得绑定记录 id。
  const [binding, setBinding] = useState(null);
  const isBound = Boolean(binding) || Boolean(user?.wechat_openid);
  const pageState = loading ? 'busy' : 'ready';

  useEffect(() => {
    let active = true;
    const loadBinding = async () => {
      try {
        const response = await userApi.getThirdPartyAccounts();
        const accounts = Array.isArray(response?.data) ? response.data : [];
        const found = accounts.find(item => item && item.provider === 'wechat') || null;
        if (active) {
          setBinding(found);
        }
      } catch (error) {
        // 查询失败不阻断页面；解绑时仍可按 provider 调用
      }
    };
    loadBinding();
    return () => {
      active = false;
    };
  }, []);

  const closeConfirm = () => {
    if (!loading) {
      setConfirmVisible(false);
    }
  };

  const runBindWechat = async () => {
    setConfirmVisible(false);
    // 当前包未集成 Wechat SDK，无法拿到真实授权 code；不再拿 mock code 调后端伪装绑定成功。
    showToast.error('当前版本未集成微信 SDK，暂不支持绑定');
  };

  const runUnbindWechat = async () => {
    setLoading(true);
    setConfirmVisible(false);
    try {
      const response = await userApi.unbindWechat(binding?.id);
      if (response.success) {
        // 解绑接口只返回状态，不回 user；本地清掉绑定标记即可。
        setBinding(null);
        dispatch(setUserInfo({ ...(user || {}), wechat_openid: null }));
        showToast.success('微信解绑成功');
      } else {
        showToast.error(response.message || '解绑失败');
      }
    } catch (error) {
      showToast.error(error.message || '解绑失败');
    } finally {
      setLoading(false);
    }
  };

  const handleBindWechat = async () => {
    setConfirmMode('bind');
    setConfirmVisible(true);
  };

  const handleUnbindWechat = async () => {
    setConfirmMode('unbind');
    setConfirmVisible(true);
  };

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: '#F3F8FF' }]} testID={`state.settings.bindWechat.state.${pageState}`}>
      <View testID="state.settings.bindWechat.visibility.visible" />
      <View testID={`state.settings.bindWechat.loading.visibility.${loading ? 'visible' : 'hidden'}`} />
      <View testID={`state.settings.bindWechat.bound.${isBound ? 'yes' : 'no'}`} />

      <View style={[styles.pageHeader, { paddingTop: Math.max(insets.top, 12) }, styles.glassCard]}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.settings.bindWechat.back"
          style={styles.backButton}
        />
        <Text variant="heading" level="h5" style={styles.pageTitle}>微信账号绑定</Text>
      </View>

      <View style={[styles.card, styles.glassCard]}>
        <View style={styles.cardHeader}>
          <Icon name="wechat" size={36} color="#09BB07" />
          <View style={styles.cardHeaderTextWrap}>
            <Text variant="heading" level="h5">微信账号绑定</Text>
            <Text variant="body" color="hint" style={styles.cardSubTitle}>绑定后可用于快捷登录</Text>
          </View>
        </View>

        <Text variant="body" style={styles.description} testID="state.settings.bindWechat.description">
          {isBound
            ? '你已绑定微信账号，可使用微信快捷登录。'
            : '绑定微信账号后，可使用微信快捷登录。'}
        </Text>

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={styles.loader} />
        ) : (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: isBound ? '#FEE2E2' : colors.primary }]}
            onPress={isBound ? handleUnbindWechat : handleBindWechat}
            testID={isBound ? 'action.settings.bindWechat.unbind' : 'action.settings.bindWechat.bind'}
          >
            <Text variant="button" color={isBound ? 'error' : 'card'}>
              {isBound ? '解除绑定' : '绑定微信'}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={confirmVisible}
        transparent
        animationType={modalAnimationType('fade')}
        onRequestClose={closeConfirm}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.confirmCard, styles.glassCard]}>
            <Text variant="heading" level="h5" style={styles.confirmTitle}>
              {confirmMode === 'bind' ? '微信绑定确认' : '确认解绑微信'}
            </Text>
            <Text variant="body" color="hint" style={styles.confirmMessage}>
              {confirmMode === 'bind'
                ? '微信绑定功能需要微信 SDK 支持，当前版本未集成 SDK，绑定暂不可用。'
                : '确定要解除微信绑定吗？解除后将无法使用微信快捷登录。'}
            </Text>
            <View style={styles.confirmButtonRow}>
              <TouchableOpacity
                style={[styles.confirmButton, styles.confirmCancelButton]}
                onPress={closeConfirm}
                disabled={loading}
              >
                <Text style={styles.confirmCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.confirmButton, confirmMode === 'bind' ? styles.confirmPrimaryButton : styles.confirmDangerButton]}
                onPress={confirmMode === 'bind' ? runBindWechat : runUnbindWechat}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.confirmPrimaryText}>
                    {confirmMode === 'bind' ? '继续' : '解绑'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  page: {
    flex: 1,
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    width: 40,
    height: 40,
    marginRight: 12,
  },
  pageTitle: {
    flex: 1,
  },
  glassCard: {
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(76,141,255,0.18)',
    borderRadius: 16,
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 3,
  },
  card: {
    padding: 24,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  cardHeaderTextWrap: {
    flex: 1,
    marginLeft: 14,
  },
  cardSubTitle: {
    marginTop: 4,
  },
  description: {
    marginBottom: 24,
    lineHeight: 22,
  },
  button: {
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loader: {
    marginVertical: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(8,28,56,0.34)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 420,
    padding: 24,
  },
  confirmTitle: {
    textAlign: 'center',
    marginBottom: 12,
  },
  confirmMessage: {
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
  confirmButtonRow: {
    flexDirection: 'row',
    gap: 12,
  },
  confirmButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelButton: {
    backgroundColor: 'rgba(255,255,255,0.94)',
    borderWidth: 1,
    borderColor: 'rgba(76,141,255,0.22)',
  },
  confirmPrimaryButton: {
    backgroundColor: '#1D4ED8',
  },
  confirmDangerButton: {
    backgroundColor: '#DC2626',
  },
  confirmCancelText: {
    color: '#1F5FBF',
    fontWeight: '600',
  },
  confirmPrimaryText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
});

export default BindWechat;
