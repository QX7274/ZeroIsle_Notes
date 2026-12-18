/**
 * 群组邀请列表屏幕
 */
import React, { useEffect, useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigation } from '@react-navigation/native';
import { Button, Text } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  fetchGroupInvitations,
  acceptGroupInvitation,
  rejectGroupInvitation,
  selectGroupInvitations,
  selectGroupInvitationsError,
  selectGroupInvitationsStatus,
} from '../../redux/slices/groupsSlice';
import { COLORS } from '../../utils/constants/colors';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';
import { ScreenState, resolveStateMessage } from '../../components/common';
import { withHorizontalSafeArea } from '../../utils/safeArea';

const InvitationsScreen = () => {
  const dispatch = useDispatch();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const invitations = useSelector(selectGroupInvitations) || [];
  const status = useSelector(selectGroupInvitationsStatus);
  const invitationsError = useSelector(selectGroupInvitationsError);
  const [pendingInvitationId, setPendingInvitationId] = useState(null);
  const [pendingActionType, setPendingActionType] = useState(null);
  const [actionError, setActionError] = useState(null);

  const isFetching = status === 'loading';
  const isLoading = status === 'idle' || isFetching;
  const isNetworkFallback = useMemo(() => {
    const message = String(invitationsError || '');
    return (
      message.toLowerCase().includes('network error') ||
      message.includes('网络') ||
      message.includes('离线') ||
      message.includes('无缓存') ||
      message.includes('offline')
    );
  }, [invitationsError]);

  const hasInvitations = invitations.length > 0;
  const topInset = Math.max(insets.top, 8);
  const bottomInset = Math.max(insets.bottom, 12);
  const pageState = isLoading
    ? 'loading'
    : invitationsError && !hasInvitations
      ? 'error'
      : hasInvitations
        ? 'ready'
        : 'empty';
  const busyVisible = Boolean(pendingInvitationId);
  const errorVisible = Boolean(invitationsError);
  const showInlineError = Boolean(invitationsError) && hasInvitations;
  const networkFallbackVisible = Boolean(isNetworkFallback) && !hasInvitations;
  const retryMessage = isNetworkFallback
    ? '当前网络不可用，无法加载群组邀请，请检查网络后重试。'
    : resolveStateMessage(invitationsError, '请稍后重试');

  const loadInvitations = useCallback(() => {
    dispatch(fetchGroupInvitations());
  }, [dispatch]);

  useEffect(() => {
    loadInvitations();
  }, [loadInvitations]);

  const handleAccept = async (invitationId) => {
    if (!invitationId) {
      return;
    }
    setPendingInvitationId(invitationId);
    setPendingActionType('accept');
    setActionError(null);
    try {
      await dispatch(acceptGroupInvitation(invitationId)).unwrap();
      loadInvitations();
    } catch (error) {
      setActionError(resolveStateMessage(error, '接受邀请失败，请稍后重试'));
    } finally {
      setPendingInvitationId(null);
      setPendingActionType(null);
    }
  };

  const handleReject = async (invitationId) => {
    if (!invitationId) {
      return;
    }
    setPendingInvitationId(invitationId);
    setPendingActionType('reject');
    setActionError(null);
    try {
      await dispatch(rejectGroupInvitation(invitationId)).unwrap();
      loadInvitations();
    } catch (error) {
      setActionError(resolveStateMessage(error, '拒绝邀请失败，请稍后重试'));
    } finally {
      setPendingInvitationId(null);
      setPendingActionType(null);
    }
  };

  const renderItem = ({ item }) => (
    <View style={styles.card} testID={`state.group.invitations.item.${item.id}`}>
      <View style={styles.row}>
        <Icon name="account-group" size={20} color={COLORS.PRIMARY} />
        <Text style={styles.title} numberOfLines={1}>
          {item.group?.name || '未命名群组'}
        </Text>
      </View>
      <Text style={styles.message} numberOfLines={2}>
        {item.inviter?.username
          ? `${item.inviter.username} 邀请你加入群组`
          : '你收到一条新的群组邀请'}
      </Text>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.btn, styles.accept, busyVisible && styles.btnDisabled]}
          onPress={() => handleAccept(item.id)}
          disabled={busyVisible}
          testID={`action.group.invitations.accept.${item.id}`}
        >
          <Icon name="check" size={18} color="#fff" />
          <Text style={styles.btnText}>接受</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btn, styles.reject, busyVisible && styles.btnDisabled]}
          onPress={() => handleReject(item.id)}
          disabled={busyVisible}
          testID={`action.group.invitations.reject.${item.id}`}
        >
          <Icon name="close" size={18} color="#fff" />
          <Text style={styles.btnText}>拒绝</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderEmpty = () => {
    if (isLoading) {
      return (
        <ScreenState
          status="loading"
          scope="groups.invitations"
          loadingText="正在加载群组邀请..."
          skeleton
        />
      );
    }

    if (invitationsError) {
      return (
        <ScreenState
          status="error"
          scope="groups.invitations"
          title="群组邀请加载失败"
          message={retryMessage}
          onRetry={loadInvitations}
        />
      );
    }

    return (
      <ScreenState
        status="empty"
        scope="groups.invitations"
        icon="inbox"
        title="当前没有待处理邀请"
        message="收到新的群组邀请后会显示在这里。"
        actionLabel="刷新"
        onAction={loadInvitations}
      />
    );
  };

  return (
    <View style={[styles.container, { paddingTop: topInset, paddingBottom: bottomInset }]} testID={`state.group.invitations.state.${pageState}`}>
      <View style={styles.headerBar}>
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.group.invitations.back"
          style={styles.backButton}
        />
        <Text style={styles.headerBarTitle}>群组邀请</Text>
        <View style={styles.headerRight} />
      </View>

      <View style={styles.headerCard} testID="panel.group.invitations.header">
        <View style={styles.headerTitleRow}>
          <Text style={styles.headerTitle}>群组邀请</Text>
          <Text style={styles.headerMeta}>待处理：{invitations.length}</Text>
        </View>
        <Button
          compact
          mode="outlined"
          onPress={loadInvitations}
          loading={isFetching}
          disabled={isFetching || busyVisible}
          testID="action.group.invitations.refresh"
        >
          刷新
        </Button>
      </View>

      <View style={styles.stateAnchor} testID={`state.group.invitations.loading.visibility.${isLoading ? 'visible' : 'hidden'}`} />
      <View style={styles.stateAnchor} testID={`state.group.invitations.busy.visibility.${busyVisible ? 'visible' : 'hidden'}`} />
      <View style={styles.stateAnchor} testID={`state.group.invitations.busyAction.${pendingActionType || 'idle'}`} />
      <View style={styles.stateAnchor} testID={`state.group.invitations.error.visibility.${errorVisible ? 'visible' : 'hidden'}`} />
      <View style={styles.stateAnchor} testID={`state.group.invitations.networkFallback.visibility.${networkFallbackVisible ? 'visible' : 'hidden'}`} />

      {actionError ? (
        <View style={styles.errorCard} testID="state.group.invitations.actionError">
          <Icon name="alert-circle-outline" size={18} color={COLORS.ERROR} />
          <Text style={styles.errorText}>{actionError}</Text>
        </View>
      ) : null}

      {showInlineError ? (
        <View style={styles.errorCard} testID="state.group.invitations.error">
          <Icon name="alert-circle-outline" size={18} color={COLORS.ERROR} />
          <Text style={styles.errorText}>{retryMessage}</Text>
        </View>
      ) : null}

      <FlatList
        data={invitations}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderItem}
        contentContainerStyle={invitations.length === 0 ? styles.emptyContainer : styles.listContent}
        ListEmptyComponent={renderEmpty}
        refreshing={isFetching}
        onRefresh={loadInvitations}
        testID="list.group.invitations"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F6FAFF',
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    paddingTop: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#CFE1FF',
    backgroundColor: 'rgba(255,255,255,0.90)',
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.11,
    shadowRadius: 14,
    elevation: 3,
  },
  backButton: {
    marginLeft: -4,
  },
  headerBarTitle: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '600',
    fontSize: 18,
    color: COLORS.TEXT,
  },
  headerRight: {
    width: 40,
  },
  headerCard: {
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CFE1FF',
    backgroundColor: 'rgba(255,255,255,0.86)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.11,
    shadowRadius: 16,
    elevation: 3,
  },
  headerTitleRow: {
    flex: 1,
    paddingRight: 10,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.TEXT,
  },
  headerMeta: {
    marginTop: 2,
    fontSize: 12,
    color: COLORS.TEXT_SECONDARY,
  },
  stateAnchor: {
    width: 0,
    height: 0,
    opacity: 0,
  },
  errorCard: {
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: 'rgba(254,242,242,0.92)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    color: COLORS.ERROR,
    flex: 1,
    lineHeight: 19,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 40,
    paddingBottom: 32,
  },
  listContent: {
    paddingTop: 6,
    paddingBottom: 18,
  },
  card: {
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#CFE1FF',
    backgroundColor: 'rgba(255,255,255,0.88)',
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 3,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  title: {
    marginLeft: 8,
    fontWeight: '600',
    fontSize: 16,
    color: COLORS.TEXT,
  },
  message: {
    marginTop: 8,
    color: COLORS.TEXT_SECONDARY,
    lineHeight: 20,
  },
  actions: {
    marginTop: 12,
    flexDirection: 'row',
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    marginRight: 10,
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 10,
    elevation: 2,
  },
  btnDisabled: {
    opacity: 0.65,
  },
  accept: {
    backgroundColor: '#2563EB',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  reject: {
    backgroundColor: '#DC2626',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  btnText: {
    color: '#fff',
    marginLeft: 6,
    fontWeight: '600',
  },
});

export default withHorizontalSafeArea(InvitationsScreen);
