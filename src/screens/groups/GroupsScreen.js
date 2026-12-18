/**
 * 群组屏幕
 */
import React, { useCallback, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from 'react-native-paper';
import { useSelector, useDispatch } from 'react-redux';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import MIIcon from 'react-native-vector-icons/MaterialIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ScreenHeaderBackButton from '../../components/common/ScreenHeaderBackButton';

import {
  selectGroupInvitations,
  fetchGroupInvitations,
  selectGroupInvitationsError,
  selectGroupInvitationsStatus,
} from '../../redux/slices/groupsSlice';
import GroupList from '../../components/groups/GroupList';
import { resolveStateMessage } from '../../components/common';
import { COLORS } from '../../utils/constants/colors';
import { withHorizontalSafeArea } from '../../utils/safeArea';

const GroupsScreen = () => {
  const navigation = useNavigation();
  const dispatch = useDispatch();
  const insets = useSafeAreaInsets();
  const invitations = useSelector(selectGroupInvitations) || [];
  const invitationsStatus = useSelector(selectGroupInvitationsStatus);
  const invitationsError = useSelector(selectGroupInvitationsError);

  const invitationCount = invitations.length;
  const invitationBadgeVisible = invitationCount > 0;
  const invitationLabel = invitationsStatus === 'idle' || invitationsStatus === 'loading'
    ? '邀请…'
    : `邀请${invitationCount ? `(${invitationCount})` : ''}`;
  const topInset = Math.max(insets.top, 16);
  const bottomInset = Math.max(insets.bottom, 12);
  const invitationsLoading = invitationsStatus === 'idle' || invitationsStatus === 'loading';
  const invitationError = invitationsStatus === 'failed' ? invitationsError : null;
  const showErrorCard = Boolean(invitationError);
  const pageState = invitationsLoading
    ? 'loading'
    : showErrorCard
      ? 'error'
      : invitationCount > 0
        ? 'readyWithInvitations'
        : 'ready';

  const refreshInvitations = useCallback(() => {
    dispatch(fetchGroupInvitations());
  }, [dispatch]);

  useEffect(() => {
    refreshInvitations();
  }, [refreshInvitations]);

  return (
    <View style={[styles.container, { paddingTop: topInset, paddingBottom: bottomInset }]} testID={`state.groups.screen.state.${pageState}`}>
      <View testID="state.groups.screen.visibility.visible" />
      <View testID={`state.groups.screen.loading.visibility.${invitationsLoading ? 'visible' : 'hidden'}`} />
      <View testID={`state.groups.screen.error.visibility.${showErrorCard ? 'visible' : 'hidden'}`} />
      <View testID={`state.groups.invitations.count.${invitationCount}`} />
      <View testID={`state.groups.invitations.badge.visibility.${invitationBadgeVisible ? 'visible' : 'hidden'}`} />
      <View testID={`state.groups.invitations.label.visibility.${invitationLabel ? 'visible' : 'hidden'}`} />

      <View style={styles.headerBar}>
        <View testID="state.groups.header.visibility.visible" />
        <ScreenHeaderBackButton
          onPress={() => navigation.goBack()}
          testID="action.group.screen.back"
          style={styles.backButton}
        />

        <Text style={styles.headerTitle}>群组</Text>

        <View style={styles.headerButtons}>
          <TouchableOpacity
            style={[styles.headerButton, styles.glassButtonWarning]}
            onPress={() => navigation.navigate('Invitations')}
            testID="action.group.openInvitations"
          >
            <Icon name="email" size={20} color="#FFFFFF" />
            <Text style={styles.buttonText}>{invitationLabel}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.headerButton, styles.glassButtonPrimary]}
            onPress={() => navigation.navigate('JoinGroup')}
            testID="action.group.openJoin"
          >
            <Icon name="account-plus" size={20} color="#FFFFFF" />
            <Text style={styles.buttonText}>加入</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.headerButton, styles.glassButtonPrimary]}
            onPress={() => navigation.navigate('CreateGroup')}
            testID="action.group.openCreate"
          >
            <Icon name="plus" size={20} color="#FFFFFF" />
            <Text style={styles.buttonText}>创建</Text>
          </TouchableOpacity>
        </View>
      </View>

      {showErrorCard ? (
        <View style={styles.errorCard} testID="state.groups.screen.errorCard">
          <MIIcon name="error-outline" size={16} color="#B91C1C" />
          <Text style={styles.errorText}>
            {resolveStateMessage(invitationError, '群组邀请加载失败，请稍后重试')}
          </Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={refreshInvitations}
            testID="action.groups.screen.retryInvitations"
          >
            <Text style={styles.retryText}>重试</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <GroupList />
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
    paddingTop: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#CFE1FF',
    backgroundColor: 'rgba(255,255,255,0.90)',
    shadowColor: '#4C8DFF',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 14,
    elevation: 3,
  },
  backButton: {
    marginLeft: -4,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontWeight: '700',
    fontSize: 18,
    color: COLORS.TEXT,
    letterSpacing: 0.2,
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.72)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#D9E8FF',
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  headerButton: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginLeft: 8,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.34)',
    shadowColor: '#1E3A8A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 6,
    elevation: 3,
  },
  glassButtonPrimary: {
    backgroundColor: 'rgba(37,99,235,0.9)',
  },
  glassButtonWarning: {
    backgroundColor: 'rgba(59,130,246,0.72)',
  },
  buttonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
    marginLeft: 4,
  },
  errorCard: {
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: 'rgba(254,242,242,0.92)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    color: '#B91C1C',
    flex: 1,
    lineHeight: 18,
    fontSize: 13,
  },
  retryButton: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: 'rgba(255,255,255,0.85)',
  },
  retryText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
  },
});

export default withHorizontalSafeArea(GroupsScreen);
